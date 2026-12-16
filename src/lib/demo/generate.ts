/**
 * Realistic, deterministic mock data for the one-click demo business (a Greek freelance design
 * studio). Pure: dates are relative to `today`, randomness comes from a fixed seed.
 */
import { addDays, addMonths, iso, lastDayOfMonth, parts, type IsoDate } from "@/lib/finance/dates";
import { applyRate } from "@/lib/finance/money";
import { vatPeriodFor } from "@/lib/finance/periods";
import { presetFor } from "@/lib/finance/presets";

export const DEMO_SETTINGS = presetFor("individual", { vatPeriod: "quarterly", socialSecurityMonthlyCents: 25_000 });

export interface DemoDocument {
  direction: "income" | "expense";
  issue_date: IsoDate;
  series: string;
  number: string;
  counterparty_afm: string;
  counterparty_name: string;
  description: string;
  net_cents: number;
  vat_cents: number;
  vat_breakdown: Array<{ rateBp: number; netCents: number; vatCents: number }>;
  category: string | null;
  status: "confirmed" | "needs_review";
  paid: boolean;
  due_date: IsoDate;
  mark: string;
}

export interface DemoTransaction {
  booked_on: IsoDate;
  amount_cents: number;
  description: string;
  counterparty: string | null;
  category: string | null;
  status: "confirmed" | "needs_review";
  tax_kind: "vat" | "social_security" | null;
  /** index into documents, for matching */
  documentIndex: number | null;
}

export interface DemoData {
  business: { name: string; afm: string };
  openingBalanceCents: number;
  openingDate: IsoDate;
  documents: DemoDocument[];
  transactions: DemoTransaction[];
  taxPayments: Array<{ kind: "vat" | "social_security"; period_key: string; amount_cents: number; paid_on: IsoDate; transactionIndex: number }>;
  rules: Array<{ direction: "income" | "expense"; match_type: "afm"; pattern: string; category: string }>;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CLIENTS = [
  { afm: "800000011", name: "Αρτοποιία Μελισσάνθη Α.Ε.", work: "Σχεδιασμός συσκευασιών" },
  { afm: "800000022", name: "Κτήμα Λυρών Ο.Ε.", work: "Ετικέτες κρασιού" },
  { afm: "800000033", name: "Οπτικά Παπαδόπουλος", work: "Νέα εταιρική ταυτότητα" },
  { afm: "800000044", name: "Ξενοδοχείο Αλκυών Ι.Κ.Ε.", work: "Ιστοσελίδα & social media" },
  { afm: "800000055", name: "Fitness Lab Ι.Κ.Ε.", work: "Καμπάνια social media" },
  { afm: "800000066", name: "Βιβλιοπωλείο Πλειάδες", work: "Αφίσες εκδηλώσεων" },
];

interface Supplier {
  afm: string;
  name: string;
  description: string;
  category: string;
  netCents: number;
  rateBp: number;
  every: number; // months between invoices
  jitter: number; // ± share of net
}

const SUPPLIERS: Supplier[] = [
  { afm: "800000101", name: "Ιδιοκτήτρια γραφείου", description: "Μίσθωμα γραφείου", category: "Ενοίκιο", netCents: 65_000, rateBp: 0, every: 1, jitter: 0 },
  { afm: "800000102", name: "Cosmote Α.Ε.", description: "Σταθερή & internet", category: "Τηλεπικοινωνίες", netCents: 3_870, rateBp: 2400, every: 1, jitter: 0.05 },
  { afm: "800000103", name: "ΔΕΗ Α.Ε.", description: "Ρεύμα γραφείου", category: "Ενέργεια & νερό", netCents: 7_200, rateBp: 600, every: 1, jitter: 0.3 },
  { afm: "800000104", name: "Λογιστικό Γραφείο Νικολάου", description: "Λογιστική υποστήριξη", category: "Λογιστικά & νομικά", netCents: 15_000, rateBp: 2400, every: 1, jitter: 0 },
  { afm: "800000105", name: "Adobe Systems", description: "Creative Cloud", category: "Λογισμικό & συνδρομές", netCents: 6_049, rateBp: 2400, every: 1, jitter: 0 },
  { afm: "800000106", name: "Shell Hellas", description: "Καύσιμα", category: "Μετακινήσεις & καύσιμα", netCents: 4_800, rateBp: 2400, every: 1, jitter: 0.4 },
  { afm: "800000107", name: "Ταβέρνα Το Στέκι", description: "Γεύμα με πελάτη", category: "Εστίαση & φιλοξενία", netCents: 5_300, rateBp: 1300, every: 2, jitter: 0.4 },
  { afm: "800000108", name: "Χαρτοπωλείο Γραφή", description: "Αναλώσιμα εκτυπώσεων", category: "Αγορές εμπορευμάτων & υλικών", netCents: 9_000, rateBp: 2400, every: 2, jitter: 0.5 },
];

function vatLine(net: number, rateBp: number) {
  const vat = applyRate(net, rateBp);
  return { vat, breakdown: [{ rateBp, netCents: net, vatCents: vat }] };
}

export function generateDemo(today: IsoDate, seed = 20261216): DemoData {
  const rand = rng(seed);
  const { y, m } = parts(today);
  const start = addMonths(y, m, -11);
  const openingDate = iso(start.y, start.m, 1);
  const documents: DemoDocument[] = [];
  let invoiceNo = 101;
  let mark = 400001234500;

  for (let i = 0; i < 12; i++) {
    const t = addMonths(start.y, start.m, i);
    const last = lastDayOfMonth(t.y, t.m);
    const isCurrent = i === 11;
    const maxDay = isCurrent ? parts(today).day : last;

    // Income: 3–5 invoices, seasonal bump before summer and in December
    const count = 3 + Math.floor(rand() * 3) + (t.m === 5 || t.m === 12 ? 1 : 0);
    for (let k = 0; k < count; k++) {
      const c = CLIENTS[Math.floor(rand() * CLIENTS.length)];
      const day = Math.min(maxDay, 1 + Math.floor(rand() * last));
      const date = iso(t.y, t.m, day);
      const net = Math.round((350 + rand() * 2050) / 10) * 1000; // 350–2.400 €, round tens
      const { vat, breakdown } = vatLine(net, 2400);
      const ageDays = (Date.parse(today) - Date.parse(date)) / 86_400_000;
      documents.push({
        direction: "income",
        issue_date: date,
        series: "Α",
        number: String(invoiceNo++),
        counterparty_afm: c.afm,
        counterparty_name: c.name,
        description: c.work,
        net_cents: net,
        vat_cents: vat,
        vat_breakdown: breakdown,
        category: "Παροχή υπηρεσιών",
        status: "confirmed",
        paid: ageDays > 45 || (ageDays > 20 && rand() < 0.6),
        due_date: addDays(date, 30),
        mark: String(mark++),
      });
    }

    for (const s of SUPPLIERS) {
      if (i % s.every !== 0) continue;
      const day = Math.min(maxDay, s.every === 1 && s.category === "Ενοίκιο" ? 1 : 2 + Math.floor(rand() * (last - 2)));
      const date = iso(t.y, t.m, day);
      if (date > today) continue;
      const net = Math.round(s.netCents * (1 + (rand() * 2 - 1) * s.jitter));
      const { vat, breakdown } = vatLine(net, s.rateBp);
      const recent = i >= 10;
      // A few recent expenses arrive uncategorised so the review queue has work to show.
      const needsReview = recent && (s.category === "Μετακινήσεις & καύσιμα" || s.category === "Αγορές εμπορευμάτων & υλικών" || s.category === "Εστίαση & φιλοξενία");
      documents.push({
        direction: "expense",
        issue_date: date,
        series: "",
        number: String(1000 + Math.floor(rand() * 9000)),
        counterparty_afm: s.afm,
        counterparty_name: s.name,
        description: s.description,
        net_cents: net,
        vat_cents: vat,
        vat_breakdown: breakdown,
        category: needsReview ? null : s.category,
        status: needsReview ? "needs_review" : "confirmed",
        paid: !(isCurrent && s.category === "Λογιστικά & νομικά"),
        due_date: addDays(date, 10),
        mark: String(mark++),
      });
    }

    if (i === 4) {
      const net = 149_000;
      const { vat, breakdown } = vatLine(net, 2400);
      documents.push({
        direction: "expense",
        issue_date: iso(t.y, t.m, 12),
        series: "ΤΔΑ",
        number: "55821",
        counterparty_afm: "800000109",
        counterparty_name: "Πλαίσιο Computers",
        description: "Laptop εργασίας",
        net_cents: net,
        vat_cents: vat,
        vat_breakdown: breakdown,
        category: "Εξοπλισμός",
        status: "confirmed",
        paid: true,
        due_date: iso(t.y, t.m, 12),
        mark: String(mark++),
      });
    }
  }

  documents.sort((a, b) => a.issue_date.localeCompare(b.issue_date));

  // Bank: every paid document moves money; VAT and EFKA are paid on time.
  const transactions: DemoTransaction[] = [];
  documents.forEach((d, idx) => {
    if (!d.paid) return;
    const gross = d.net_cents + d.vat_cents;
    const lag = d.direction === "income" ? 5 + Math.floor(rand() * 25) : Math.floor(rand() * 5);
    let booked = addDays(d.issue_date, lag);
    if (booked > today) booked = today;
    transactions.push({
      booked_on: booked,
      amount_cents: d.direction === "income" ? gross : -gross,
      description: d.direction === "income" ? `ΕΙΣΕΡΧΟΜΕΝΟ ΕΜΒΑΣΜΑ ${d.counterparty_name.toUpperCase()}` : `ΠΛΗΡΩΜΗ ${d.counterparty_name.toUpperCase()}`,
      counterparty: d.counterparty_name,
      category: d.category,
      status: "confirmed",
      tax_kind: null,
      documentIndex: idx,
    });
  });

  const taxPayments: DemoData["taxPayments"] = [];
  // VAT per closed quarter whose due date has passed
  const seen = new Set<string>();
  for (const d of documents) {
    const p = vatPeriodFor(d.issue_date, DEMO_SETTINGS.vat);
    if (seen.has(p.key) || p.dueDate > today || p.from < openingDate) continue;
    seen.add(p.key);
    const inP = documents.filter((x) => x.issue_date >= p.from && x.issue_date <= p.to);
    const out = inP.filter((x) => x.direction === "income").reduce((s, x) => s + x.vat_cents, 0);
    const inp = inP.filter((x) => x.direction === "expense" && x.category !== "Εστίαση & φιλοξενία").reduce((s, x) => s + x.vat_cents, 0);
    const due = out - inp;
    if (due <= 0) continue;
    const paidOn = addDays(p.dueDate, -3);
    transactions.push({
      booked_on: paidOn,
      amount_cents: -due,
      description: `ΑΑΔΕ ΠΛΗΡΩΜΗ ΦΠΑ ${p.label.toUpperCase()}`,
      counterparty: "ΑΑΔΕ",
      category: null,
      status: "confirmed",
      tax_kind: "vat",
      documentIndex: null,
    });
    taxPayments.push({ kind: "vat", period_key: p.key, amount_cents: due, paid_on: paidOn, transactionIndex: transactions.length - 1 });
  }
  for (let i = 0; i < 12; i++) {
    const t = addMonths(start.y, start.m, i);
    const date = iso(t.y, t.m, lastDayOfMonth(t.y, t.m));
    if (date > today) continue;
    transactions.push({
      booked_on: date,
      amount_cents: -DEMO_SETTINGS.socialSecurityMonthlyCents,
      description: "e-ΕΦΚΑ ΕΙΣΦΟΡΕΣ ΜΗ ΜΙΣΘΩΤΩΝ",
      counterparty: "e-ΕΦΚΑ",
      category: null,
      status: "confirmed",
      tax_kind: "social_security",
      documentIndex: null,
    });
    taxPayments.push({
      kind: "social_security",
      period_key: `${t.y}-M${String(t.m).padStart(2, "0")}`,
      amount_cents: DEMO_SETTINGS.socialSecurityMonthlyCents,
      paid_on: date,
      transactionIndex: transactions.length - 1,
    });
  }
  // Unreviewed bank lines for the review queue
  for (const [offset, amount, text] of [
    [-3, -450, "ΠΡΟΜΗΘΕΙΑ ΤΗΡΗΣΗΣ ΛΟΓΑΡΙΑΣΜΟΥ"],
    [-9, -2_499, "CARD PURCHASE CANVA PTY LTD"],
  ] as const) {
    transactions.push({
      booked_on: addDays(today, offset),
      amount_cents: amount,
      description: text,
      counterparty: null,
      category: null,
      status: "needs_review",
      tax_kind: null,
      documentIndex: null,
    });
  }
  return {
    business: { name: "Γραφιστικό Στούντιο (demo)", afm: "800000999" },
    openingBalanceCents: 350_000,
    openingDate,
    documents,
    transactions,
    taxPayments,
    rules: [
      { direction: "expense", match_type: "afm", pattern: "800000102", category: "Τηλεπικοινωνίες" },
      { direction: "expense", match_type: "afm", pattern: "800000105", category: "Λογισμικό & συνδρομές" },
    ],
  };
}
