/**
 * The app's "API", running entirely on this device. Each handler answers the same paths and
 * returns the same shapes the screens expect, reading and writing only the business named in
 * the path. Only myDATA goes over the network (through a stateless relay, see /api/mydata/fetch).
 */
import { z } from "zod";
import { overview } from "@/lib/finance/engine";
import { addDays, addMonths, iso, lastDayOfMonth, parts, todayIso } from "@/lib/finance/dates";
import { vatPeriodFor } from "@/lib/finance/periods";
import { presetFor } from "@/lib/finance/presets";
import { LEGAL_FORMS, profileAt, taxProfileSettingsSchema } from "@/lib/finance/tax-profile";
import { overviewPayload } from "@/lib/data/views";
import { documentInput, documentPatch } from "@/lib/data/schemas";
import { findRule, matchDocument } from "@/lib/rules";
import { ApiError, badRequest, notFound } from "@/lib/client/errors";
import { AiError, DEFAULT_MODELS, extractJsonFromFile, runToolChat, type Provider } from "@/lib/ai/client";
import { OCR_PROMPT, validateOcr } from "@/lib/ai/ocr";
import { ASSISTANT_TOOLS, createToolExecutor, systemPrompt, trimHistory } from "@/lib/ai/assistant";
import type { MyDataInvoice } from "@/lib/mydata/parse";
import { ledgerOf } from "./ledger";
import { createDemoBusiness } from "./demo";
import {
  createBusiness,
  deleteBusiness,
  getSettings,
  listBusinesses,
  loadBusiness,
  loadFile,
  mutateBusiness,
  newId,
  nowIso,
  saveFile,
  saveSettings,
  type BusinessData,
  type DocumentRecord,
} from "./store";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
interface Ctx {
  method: Method;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
}
type Handler = (ctx: Ctx) => Promise<unknown>;

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const r = schema.safeParse(value);
  if (!r.success) throw new ApiError(400, r.error.issues[0]?.message ?? "Μη έγκυρα στοιχεία", "validation");
  return r.data;
};

async function business(id: string): Promise<BusinessData> {
  const data = await loadBusiness(id);
  if (!data) throw notFound("Η επιχείρηση δεν βρέθηκε");
  return data;
}

function mutate<T>(id: string, fn: (d: BusinessData) => T | Promise<T>): Promise<T> {
  return mutateBusiness(id, fn).catch((e) => {
    if (e instanceof Error && e.message === "not_found") throw notFound("Η επιχείρηση δεν βρέθηκε");
    throw e;
  });
}

const summary = (d: BusinessData) => ({ ...d.business, role: "owner" as const });

async function aiProvider(): Promise<Provider> {
  const s = await getSettings();
  if (!s.ai?.apiKey) throw new ApiError(412, "Βάλε πρώτα δωρεάν κλειδί Gemini στις Ρυθμίσεις (ενότητα «Κλειδί AI»).", "ai_not_configured");
  return { kind: s.ai.provider, apiKey: s.ai.apiKey, model: s.ai.model || DEFAULT_MODELS[s.ai.provider] };
}

const aiErrors = async <T>(p: Promise<T>): Promise<T> => {
  try {
    return await p;
  } catch (e) {
    if (e instanceof AiError) throw new ApiError(502, e.message, "ai");
    throw e;
  }
};

// ------------------------------------------------------------------ myDATA relay

async function myDataFetch(creds: { userId: string; subscriptionKey: string; environment: string }, side: "received" | "transmitted", from: string, to: string) {
  let res: Response;
  try {
    res = await fetch("/api/mydata/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...creds, side, from, to }),
      cache: "no-store",
    });
  } catch {
    throw new ApiError(503, "Χρειάζεται σύνδεση στο internet για το myDATA.", "offline");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? "Αποτυχία επικοινωνίας με την ΑΑΔΕ.", "mydata");
  return body as { invoices: MyDataInvoice[]; cancelledMarks: string[] };
}

async function syncMyData(id: string) {
  const data = await business(id);
  if (!data.mydata) throw badRequest("Δεν έχει συνδεθεί το myDATA για αυτή την επιχείρηση.");
  const to = todayIso();
  const from = data.mydata.last_sync_at ? addDays(data.mydata.last_sync_at.slice(0, 10), -45) : iso(parts(to).y - 1, 1, 1);
  const creds = { userId: data.mydata.userId, subscriptionKey: data.mydata.subscriptionKey, environment: data.mydata.environment };
  try {
    const [received, transmitted] = await Promise.all([myDataFetch(creds, "received", from, to), myDataFetch(creds, "transmitted", from, to)]);
    return await mutate(id, (d) => {
      const known = new Set(d.documents.map((x) => x.mark).filter(Boolean));
      const now = nowIso();
      let imported = 0;
      for (const inv of [...received.invoices, ...transmitted.invoices]) {
        if (known.has(inv.mark)) continue;
        known.add(inv.mark);
        const rule = findRule(d.rules, { direction: inv.direction, afm: inv.counterpartyAfm, text: inv.counterpartyName });
        d.documents.push({
          id: newId(),
          business_id: id,
          direction: inv.direction,
          doc_type: inv.docType.slice(0, 20) || "invoice",
          series: inv.series?.slice(0, 50) ?? null,
          number: inv.number?.slice(0, 50) ?? null,
          issue_date: inv.issueDate,
          counterparty_afm: inv.counterpartyAfm,
          counterparty_name: inv.counterpartyName?.slice(0, 200) ?? null,
          description: null,
          net_cents: inv.netCents,
          vat_cents: inv.vatCents,
          total_cents: inv.netCents + inv.vatCents,
          vat_breakdown: inv.vatBreakdown,
          category_id: rule?.category_id ?? null,
          status: rule ? "confirmed" : "needs_review",
          source: "mydata",
          mark: inv.mark,
          paid: false,
          due_date: null,
          file_path: null,
          created_at: now,
          updated_at: now,
        });
        imported++;
      }
      const cancelled = new Set([...received.cancelledMarks, ...transmitted.cancelledMarks]);
      let cancelledCount = 0;
      for (const doc of d.documents) {
        if (doc.mark && cancelled.has(doc.mark) && doc.status !== "ignored") {
          doc.status = "ignored";
          cancelledCount++;
        }
      }
      d.mydata = { ...d.mydata!, status: "connected", last_error: null, last_sync_at: now };
      return { imported, cancelled: cancelledCount, from, to };
    });
  } catch (e) {
    const message = e instanceof ApiError ? e.message : "Αποτυχία συγχρονισμού με την ΑΑΔΕ.";
    await mutate(id, (d) => {
      if (d.mydata) d.mydata = { ...d.mydata, status: "error", last_error: message };
    });
    throw e;
  }
}

// ------------------------------------------------------------------ handlers

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  afm: z.string().trim().regex(/^\d{9}$/, "Ο ΑΦΜ έχει 9 ψηφία").or(z.literal("")).nullable().optional(),
  legalForm: z.enum(LEGAL_FORMS),
  vatRegime: z.enum(["normal", "exempt"]),
  vatPeriod: z.enum(["monthly", "quarterly"]),
  socialSecurityMonthlyCents: z.number().int().min(0).max(10_000_000).default(0),
  mydata: z.object({ userId: z.string().trim().min(1).max(100), subscriptionKey: z.string().trim().min(10).max(200) }).optional(),
});

const credsSchema = z.object({ userId: z.string().trim().min(1).max(100), subscriptionKey: z.string().trim().min(10).max(200) });

async function testMyData(creds: { userId: string; subscriptionKey: string }) {
  const today = todayIso();
  try {
    await myDataFetch({ ...creds, environment: "production" }, "received", addDays(today, -7), today);
  } catch (e) {
    if (e instanceof ApiError && e.code === "offline") throw e;
    throw badRequest("Η ΑΑΔΕ δεν δέχτηκε τα στοιχεία. Έλεγξε το όνομα χρήστη και το κλειδί (subscription key) του myDATA REST API.");
  }
}

function guessTaxKind(text: string): "vat" | "social_security" | "income_tax" | null {
  const t = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  if (/ΕΦΚΑ|EFKA|ΟΑΕΕ|ΤΣΜΕΔΕ/.test(t)) return "social_security";
  if (/ΦΠΑ|Φ\.Π\.Α|VAT/.test(t)) return "vat";
  if (/ΦΟΡΟΣ ΕΙΣΟΔΗΜΑΤΟΣ|ΕΚΚΑΘΑΡΙΣΤΙΚΟ/.test(t)) return "income_tax";
  return null;
}

const resolveSchema = z.discriminatedUnion("action", [
  z.object({ kind: z.literal("document"), action: z.literal("categorize"), id: z.string(), categoryId: z.string(), remember: z.boolean().default(false) }),
  z.object({ kind: z.literal("document"), action: z.literal("ignore"), id: z.string() }),
  z.object({ kind: z.literal("transaction"), action: z.literal("categorize_tx"), id: z.string(), categoryId: z.string(), rememberText: z.string().trim().min(2).max(100).optional() }),
  z.object({ kind: z.literal("transaction"), action: z.literal("match"), id: z.string(), documentId: z.string() }),
  z.object({
    kind: z.literal("transaction"),
    action: z.literal("tax"),
    id: z.string(),
    taxKind: z.enum(["vat", "income_tax", "social_security"]),
    periodKey: z.string().regex(/^(\d{4}-(M\d{2}|Q[1-4])|FY\d{4})$/),
  }),
  z.object({ kind: z.literal("transaction"), action: z.literal("ignore_tx"), id: z.string() }),
]);

const importSchema = z.object({
  account: z.union([
    z.object({ id: z.string() }),
    z.object({
      name: z.string().trim().min(1).max(80),
      ibanLast4: z.string().trim().regex(/^[0-9A-Z]{4}$/i).optional().or(z.literal("")),
      openingBalanceCents: z.number().int(),
      openingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
  ]),
  rows: z.array(z.object({ bookedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), description: z.string().max(500), amountCents: z.number().int().refine((v) => v !== 0) })).min(1).max(5000),
});

const ROUTES: Array<[Method, RegExp, Handler]> = [];
const on = (method: Method, pattern: string, handler: Handler) => {
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`);
  ROUTES.push([method, re, handler]);
};

on("GET", "/api/me", async () => {
  const s = await getSettings();
  return {
    user: { id: "local", email: null, isAdmin: false },
    access: true,
    ai: { ownKeyProvider: s.ai?.provider ?? null, sharedAvailable: false, sharedProvider: null, dailyLimit: 0 },
    lastBackupAt: s.lastBackupAt,
  };
});

on("PUT", "/api/me/ai-key", async ({ body }) => {
  const b = parse(z.object({ provider: z.enum(["gemini", "anthropic"]), apiKey: z.string().trim().min(20).max(300), model: z.string().trim().max(80).optional() }), body);
  await saveSettings({ ai: { provider: b.provider, apiKey: b.apiKey, model: b.model || undefined } });
  return { ok: true };
});

on("DELETE", "/api/me/ai-key", async () => {
  await saveSettings({ ai: null });
  return { ok: true };
});

on("GET", "/api/businesses", async () => ({
  businesses: (await listBusinesses()).map(summary).sort((a, b) => a.created_at.localeCompare(b.created_at)),
}));

on("POST", "/api/businesses", async ({ body }) => {
  const b = parse(createSchema, body);
  if (b.mydata) await testMyData(b.mydata);
  const settings = presetFor(b.legalForm, { vatRegime: b.vatRegime, vatPeriod: b.vatPeriod, socialSecurityMonthlyCents: b.socialSecurityMonthlyCents });
  const created = await createBusiness({ name: b.name, afm: b.afm || null, legalForm: b.legalForm, settings });
  if (b.mydata) {
    await mutate(created.business.id, (d) => {
      d.mydata = { ...b.mydata!, environment: "production", status: "connected", last_sync_at: null, last_error: null };
    });
  }
  return { id: created.business.id };
});

on("POST", "/api/businesses/demo", async () => ({ id: await createDemoBusiness() }));

on("GET", "/api/businesses/:businessId", async ({ params }) => {
  const d = await business(params.businessId);
  return { business: d.business, role: "owner" };
});

on("PATCH", "/api/businesses/:businessId", async ({ params, body }) => {
  const b = parse(z.object({ name: z.string().trim().min(1).max(120).optional(), afm: z.string().trim().regex(/^\d{9}$/).or(z.literal("")).optional() }), body);
  await mutate(params.businessId, (d) => {
    if (b.name !== undefined) d.business.name = b.name;
    if (b.afm !== undefined) d.business.afm = b.afm || null;
  });
  return { ok: true };
});

on("DELETE", "/api/businesses/:businessId", async ({ params }) => {
  await business(params.businessId);
  await deleteBusiness(params.businessId);
  return { ok: true };
});

on("GET", "/api/businesses/:businessId/overview", async ({ params }) => {
  const d = await business(params.businessId);
  const { input, profile } = ledgerOf(d, todayIso());
  return { businessId: d.business.id, vatRegime: profile.settings.vat.regime, sourceNote: profile.settings.sourceNote, ...overviewPayload(input) };
});

on("GET", "/api/businesses/:businessId/taxes", async ({ params }) => {
  const d = await business(params.businessId);
  const today = todayIso();
  const { input, profile } = ledgerOf(d, today);
  const o = overview(input);
  const s = profile.settings;
  const deadlines: Array<{ date: string; label: string; amountCents: number | null; kind: string }> = [];
  for (const p of o.vat.periods) if (p.period.dueDate >= today) deadlines.push({ date: p.period.dueDate, label: `Δήλωση ΦΠΑ ${p.period.label}`, amountCents: p.outstandingCents, kind: "vat" });
  if (s.socialSecurityMonthlyCents > 0) {
    const { y, m } = parts(today);
    for (let i = 0; i < 3; i++) {
      const t = addMonths(y, m, i);
      deadlines.push({ date: iso(t.y, t.m, lastDayOfMonth(t.y, t.m)), label: "Εισφορές ΕΦΚΑ", amountCents: s.socialSecurityMonthlyCents, kind: "social_security" });
    }
  }
  deadlines.sort((a, b) => a.date.localeCompare(b.date));
  return {
    asOf: today,
    profile: { validFrom: profile.validFrom, settings: s },
    vat: {
      exempt: s.vat.regime === "exempt",
      period: s.vat.period,
      current: o.vat.current,
      openOwedCents: o.vat.openOwedCents,
      creditCents: o.vat.creditCents,
      periods: o.vat.periods.map((p) => ({
        key: p.period.key,
        label: p.period.label,
        from: p.period.from,
        to: p.period.to,
        dueDate: p.period.dueDate,
        outputVatCents: p.outputVatCents,
        inputVatCents: p.inputVatCents,
        nonDeductibleVatCents: p.nonDeductibleVatCents,
        carriedInCents: p.carriedInCents,
        owedCents: p.owedCents,
        paidCents: p.paidCents,
        outstandingCents: p.outstandingCents,
      })),
    },
    incomeTax: { ...o.tax, fiscalYear: o.fiscalYear, operatingProfitCents: o.operatingProfitCents, socialSecurityAccruedCents: o.socialSecurityAccruedCents, prepaymentRateBp: s.prepaymentRateBp },
    piggyBank: { totalCents: o.deductions.reduce((sum, x) => sum + x.amountCents, 0), deductions: o.deductions },
    deadlines,
  };
});

on("GET", "/api/businesses/:businessId/categories", async ({ params }) => ({
  categories: [...(await business(params.businessId)).categories].sort((a, b) => a.sort - b.sort),
}));

on("GET", "/api/businesses/:businessId/tax-profile", async ({ params }) => ({
  versions: [...(await business(params.businessId)).profiles].sort((a, b) => a.validFrom.localeCompare(b.validFrom)),
}));

on("POST", "/api/businesses/:businessId/tax-profile", async ({ params, body }) => {
  const b = parse(z.object({ validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), settings: taxProfileSettingsSchema }), body);
  await mutate(params.businessId, (d) => {
    if (b.settings.legalForm !== d.business.legal_form) throw badRequest("Η νομική μορφή του προφίλ πρέπει να ταιριάζει με της επιχείρησης.");
    const existing = d.profiles.find((p) => p.validFrom === b.validFrom);
    if (existing) existing.settings = b.settings;
    else d.profiles.push({ id: newId(), businessId: d.business.id, validFrom: b.validFrom, settings: b.settings });
  });
  return { ok: true };
});

on("GET", "/api/businesses/:businessId/documents", async ({ params, query }) => {
  const d = await business(params.businessId);
  const direction = query.get("direction");
  const status = query.get("status");
  const q = query.get("q")?.trim().toLowerCase();
  const limit = Math.min(200, Math.max(1, Number(query.get("limit")) || 50));
  const offset = Math.max(0, Number(query.get("offset")) || 0);
  const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  let rows = d.documents.filter((x) => (status === "needs_review" || status === "confirmed" || status === "ignored" ? x.status === status : x.status !== "ignored"));
  if (direction === "income" || direction === "expense") rows = rows.filter((x) => x.direction === direction);
  if (q) rows = rows.filter((x) => fold(`${x.counterparty_name ?? ""} ${x.description ?? ""} ${x.number ?? ""}`).includes(fold(q)));
  rows.sort((a, b) => b.issue_date.localeCompare(a.issue_date) || b.created_at.localeCompare(a.created_at));
  return { documents: rows.slice(offset, offset + limit), total: rows.length };
});

on("POST", "/api/businesses/:businessId/documents", async ({ params, body }) => {
  const b = parse(documentInput, body);
  return mutate(params.businessId, (d) => {
    let categoryId = b.category_id ?? null;
    if (categoryId && !d.categories.some((c) => c.id === categoryId)) throw badRequest("Μη έγκυρη κατηγορία.");
    if (!categoryId) categoryId = findRule(d.rules, { direction: b.direction, afm: b.counterparty_afm || null, text: b.counterparty_name })?.category_id ?? null;
    if (b.mark && d.documents.some((x) => x.mark === b.mark)) throw new ApiError(409, "Υπάρχει ήδη παραστατικό με αυτό το ΜΑΡΚ.", "duplicate");
    const now = nowIso();
    const doc: DocumentRecord = {
      id: newId(),
      business_id: d.business.id,
      direction: b.direction,
      doc_type: b.doc_type,
      series: b.series ?? null,
      number: b.number ?? null,
      issue_date: b.issue_date,
      counterparty_afm: b.counterparty_afm ? b.counterparty_afm.toUpperCase() : null,
      counterparty_name: b.counterparty_name ?? null,
      description: b.description ?? null,
      net_cents: b.net_cents,
      vat_cents: b.vat_cents,
      total_cents: b.net_cents + b.vat_cents,
      vat_breakdown: b.vat_breakdown,
      category_id: categoryId,
      status: b.confirmed && categoryId ? "confirmed" : "needs_review",
      source: b.source,
      mark: b.mark ?? null,
      paid: b.paid,
      due_date: b.due_date ?? null,
      file_path: b.file_path ?? null,
      created_at: now,
      updated_at: now,
    };
    d.documents.push(doc);
    return { id: doc.id };
  });
});

on("GET", "/api/businesses/:businessId/documents/:documentId", async ({ params }) => {
  const d = await business(params.businessId);
  const doc = d.documents.find((x) => x.id === params.documentId);
  if (!doc) throw notFound("Το παραστατικό δεν βρέθηκε");
  let fileUrl: string | null = null;
  if (doc.file_path && typeof URL.createObjectURL === "function") {
    const blob = await loadFile(doc.file_path);
    if (blob) fileUrl = URL.createObjectURL(blob);
  }
  return { document: doc, fileUrl };
});

on("PATCH", "/api/businesses/:businessId/documents/:documentId", async ({ params, body }) => {
  const b = parse(documentPatch, body);
  await mutate(params.businessId, (d) => {
    const doc = d.documents.find((x) => x.id === params.documentId);
    if (!doc) throw notFound("Το παραστατικό δεν βρέθηκε");
    if (b.category_id && !d.categories.some((c) => c.id === b.category_id)) throw badRequest("Μη έγκυρη κατηγορία.");
    const { confirmed, ...rest } = b;
    Object.assign(doc, rest);
    if (confirmed !== undefined) doc.status = confirmed ? "confirmed" : "needs_review";
    doc.total_cents = doc.net_cents + doc.vat_cents;
    doc.updated_at = nowIso();
  });
  return { ok: true };
});

on("DELETE", "/api/businesses/:businessId/documents/:documentId", async ({ params }) => {
  await mutate(params.businessId, (d) => {
    const before = d.documents.length;
    d.documents = d.documents.filter((x) => x.id !== params.documentId);
    if (d.documents.length === before) throw notFound("Το παραστατικό δεν βρέθηκε");
    for (const t of d.transactions) if (t.matched_document_id === params.documentId) t.matched_document_id = null;
  });
  return { ok: true };
});

on("GET", "/api/businesses/:businessId/review", async ({ params }) => {
  const d = await business(params.businessId);
  const votes = new Map<string, Map<string, number>>();
  for (const r of d.documents) {
    if (r.status !== "confirmed" || !r.counterparty_afm || !r.category_id) continue;
    const m = votes.get(r.counterparty_afm) ?? new Map();
    m.set(r.category_id, (m.get(r.category_id) ?? 0) + 1);
    votes.set(r.counterparty_afm, m);
  }
  const suggestFor = (afm: string | null) => (afm && votes.has(afm) ? [...votes.get(afm)!.entries()].sort((a, b) => b[1] - a[1])[0][0] : null);
  const unpaid = d.documents.filter((x) => !x.paid && x.status !== "ignored");
  const taken = new Set<string>();
  const transactions = d.transactions
    .filter((t) => t.status === "needs_review")
    .sort((a, b) => b.booked_on.localeCompare(a.booked_on))
    .slice(0, 100)
    .map((t) => {
      const matchId = matchDocument({ bookedOn: t.booked_on, amountCents: t.amount_cents }, unpaid, taken);
      if (matchId) taken.add(matchId);
      const match = matchId ? unpaid.find((x) => x.id === matchId) : null;
      const taxKind = guessTaxKind(`${t.description} ${t.counterparty ?? ""}`);
      let periodKey: string | null = null;
      if (taxKind) {
        const settings = profileAt(d.profiles, t.booked_on).settings;
        const { y, m } = parts(t.booked_on);
        const prev = addMonths(y, m, -1);
        periodKey =
          taxKind === "vat"
            ? vatPeriodFor(`${prev.y}-${String(prev.m).padStart(2, "0")}-15`, settings.vat).key
            : taxKind === "social_security"
              ? `${prev.y}-M${String(prev.m).padStart(2, "0")}`
              : `FY${y - 1}`;
      }
      return {
        id: t.id,
        booked_on: t.booked_on,
        amount_cents: t.amount_cents,
        description: t.description,
        counterparty: t.counterparty,
        account_id: t.account_id,
        suggestion: { documentId: matchId, documentLabel: match ? `${match.counterparty_name ?? "Παραστατικό"}, ${match.issue_date}` : null, taxKind, periodKey },
      };
    });
  return {
    documents: d.documents
      .filter((x) => x.status === "needs_review")
      .sort((a, b) => b.issue_date.localeCompare(a.issue_date))
      .slice(0, 100)
      .map((x) => ({ ...x, suggestedCategoryId: suggestFor(x.counterparty_afm) })),
    transactions,
    categories: [...d.categories].sort((a, b) => a.sort - b.sort),
  };
});

on("POST", "/api/businesses/:businessId/review", async ({ params, body }) => {
  const b = parse(resolveSchema, body);
  return mutate(params.businessId, (d) => {
    const validCategory = (id: string) => {
      if (!d.categories.some((c) => c.id === id)) throw badRequest("Μη έγκυρη κατηγορία.");
    };
    if (b.kind === "document") {
      const doc = d.documents.find((x) => x.id === b.id);
      if (!doc) throw notFound();
      if (b.action === "ignore") {
        doc.status = "ignored";
        return { ok: true };
      }
      validCategory(b.categoryId);
      doc.category_id = b.categoryId;
      doc.status = "confirmed";
      let applied = 0;
      if (b.remember && doc.counterparty_afm) {
        const existing = d.rules.find((r) => r.direction === doc.direction && r.match_type === "afm" && r.pattern === doc.counterparty_afm);
        if (existing) existing.category_id = b.categoryId;
        else d.rules.push({ id: newId(), direction: doc.direction, match_type: "afm", pattern: doc.counterparty_afm, category_id: b.categoryId });
        for (const other of d.documents) {
          if (other.status === "needs_review" && other.direction === doc.direction && other.counterparty_afm === doc.counterparty_afm) {
            other.category_id = b.categoryId;
            other.status = "confirmed";
            applied++;
          }
        }
      }
      return { ok: true, applied };
    }
    const tx = d.transactions.find((x) => x.id === b.id);
    if (!tx) throw notFound();
    switch (b.action) {
      case "categorize_tx": {
        validCategory(b.categoryId);
        tx.category_id = b.categoryId;
        tx.status = "confirmed";
        if (b.rememberText) {
          const direction = tx.amount_cents > 0 ? "income" : "expense";
          const existing = d.rules.find((r) => r.direction === direction && r.match_type === "text" && r.pattern === b.rememberText);
          if (existing) existing.category_id = b.categoryId;
          else d.rules.push({ id: newId(), direction, match_type: "text", pattern: b.rememberText, category_id: b.categoryId });
        }
        return { ok: true };
      }
      case "match": {
        const doc = d.documents.find((x) => x.id === b.documentId);
        if (!doc) throw notFound("Το παραστατικό δεν βρέθηκε");
        if (tx.amount_cents > 0 !== (doc.direction === "income")) throw badRequest("Η κίνηση και το παραστατικό έχουν αντίθετη κατεύθυνση.");
        tx.matched_document_id = doc.id;
        tx.status = "confirmed";
        doc.paid = true;
        return { ok: true };
      }
      case "tax": {
        if (tx.amount_cents >= 0) throw badRequest("Πληρωμή φόρου πρέπει να είναι χρέωση.");
        d.payments.push({ id: newId(), kind: b.taxKind, period_key: b.periodKey, amount_cents: Math.abs(tx.amount_cents), paid_on: tx.booked_on, bank_transaction_id: tx.id });
        tx.tax_kind = b.taxKind;
        tx.status = "confirmed";
        return { ok: true };
      }
      case "ignore_tx": {
        tx.status = "ignored";
        return { ok: true };
      }
    }
  });
});

on("GET", "/api/businesses/:businessId/bank", async ({ params }) => {
  const d = await business(params.businessId);
  return {
    accounts: d.accounts,
    transactions: d.transactions
      .filter((t) => t.status !== "ignored")
      .sort((a, b) => b.booked_on.localeCompare(a.booked_on))
      .slice(0, 200),
  };
});

on("POST", "/api/businesses/:businessId/bank", async ({ params, body }) => {
  const b = parse(importSchema, body);
  return mutate(params.businessId, (d) => {
    let accountId: string;
    if ("id" in b.account) {
      const acc = d.accounts.find((a) => a.id === (b.account as { id: string }).id);
      if (!acc) throw badRequest("Ο λογαριασμός δεν βρέθηκε.");
      accountId = acc.id;
    } else {
      accountId = newId();
      d.accounts.push({
        id: accountId,
        name: b.account.name,
        iban_last4: b.account.ibanLast4 ? b.account.ibanLast4.toUpperCase() : null,
        opening_balance_cents: b.account.openingBalanceCents,
        opening_date: b.account.openingDate,
        created_at: nowIso(),
      });
    }
    const existing = new Set(d.transactions.filter((t) => t.account_id === accountId).map((t) => t.import_hash));
    const unpaid = d.documents.filter((x) => !x.paid && x.status !== "ignored");
    const seen = new Map<string, number>();
    const taken = new Set<string>();
    let inserted = 0;
    let matched = 0;
    let needsReview = 0;
    for (const r of b.rows) {
      const base = `${r.bookedOn}|${r.amountCents}|${r.description.trim().toUpperCase()}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const hash = `${base}|${n}`;
      if (existing.has(hash)) continue;
      existing.add(hash);
      const direction = r.amountCents > 0 ? "income" : "expense";
      const rule = findRule(d.rules, { direction, text: r.description });
      const match = matchDocument(r, unpaid, taken);
      if (match) {
        taken.add(match);
        const doc = d.documents.find((x) => x.id === match);
        if (doc) doc.paid = true;
        matched++;
      }
      const status = rule || match ? "confirmed" : "needs_review";
      if (status === "needs_review") needsReview++;
      d.transactions.push({
        id: newId(),
        account_id: accountId,
        booked_on: r.bookedOn,
        amount_cents: r.amountCents,
        description: r.description.trim(),
        counterparty: null,
        category_id: rule?.category_id ?? null,
        status,
        matched_document_id: match,
        tax_kind: null,
        import_hash: hash,
        source: "csv",
        created_at: nowIso(),
      });
      inserted++;
    }
    return { accountId, received: b.rows.length, inserted, duplicates: b.rows.length - inserted, matched, needsReview };
  });
});

const OCR_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

on("POST", "/api/businesses/:businessId/ocr", async ({ params, body }) => {
  const d = await business(params.businessId);
  const file = body instanceof FormData ? body.get("file") : null;
  if (!(file instanceof Blob)) throw badRequest("Δεν δόθηκε αρχείο.");
  if (!OCR_TYPES.has(file.type)) throw badRequest("Υποστηρίζονται φωτογραφίες JPG/PNG/WEBP και PDF.");
  if (file.size > 8 * 1024 * 1024) throw badRequest("Το αρχείο ξεπερνά τα 8 MB.");
  const provider = await aiProvider();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const raw = await aiErrors(extractJsonFromFile(provider, { prompt: OCR_PROMPT, mimeType: file.type, base64: btoa(binary) }));
  const filePath = await saveFile(file);
  return { draft: validateOcr(raw, d.business.afm), filePath };
});

on("GET", "/api/businesses/:businessId/assistant", async ({ params }) => ({ messages: (await business(params.businessId)).messages }));

on("DELETE", "/api/businesses/:businessId/assistant", async ({ params }) => {
  await mutate(params.businessId, (d) => {
    d.messages = [];
  });
  return { ok: true };
});

on("POST", "/api/businesses/:businessId/assistant", async ({ params, body }) => {
  const { message } = parse(z.object({ message: z.string().trim().min(1).max(2000) }), body);
  const d = await business(params.businessId);
  const provider = await aiProvider();
  const today = todayIso();
  const history = trimHistory([...d.messages.slice(-12).map((m) => ({ role: m.role, content: m.content })), { role: "user" as const, content: message }]);
  const tools = createToolExecutor(d, today);
  const answer = await aiErrors(runToolChat(provider, { system: systemPrompt(d.business, today), history, tools: ASSISTANT_TOOLS, execute: tools.execute }));
  const result = tools.finalize(answer);
  await mutate(params.businessId, (x) => {
    const now = nowIso();
    x.messages.push({ id: newId(), role: "user", content: message, citations: [], created_at: now });
    x.messages.push({ id: newId(), role: "assistant", content: result.content, citations: result.citations, created_at: now });
    x.messages = x.messages.slice(-200);
  });
  return { reply: { role: "assistant", content: result.content, citations: result.citations, ungrounded: result.ungrounded } };
});

on("GET", "/api/businesses/:businessId/mydata", async ({ params }) => {
  const m = (await business(params.businessId)).mydata;
  return { connected: !!m, status: m ? { provider: "mydata", environment: m.environment, status: m.status, last_sync_at: m.last_sync_at, last_error: m.last_error } : null };
});

on("PUT", "/api/businesses/:businessId/mydata", async ({ params, body }) => {
  const creds = parse(credsSchema, body);
  await business(params.businessId);
  await testMyData(creds);
  await mutate(params.businessId, (d) => {
    d.mydata = { ...creds, environment: "production", status: "connected", last_sync_at: null, last_error: null };
  });
  return { ok: true };
});

on("DELETE", "/api/businesses/:businessId/mydata", async ({ params }) => {
  await mutate(params.businessId, (d) => {
    d.mydata = null;
  });
  return { ok: true };
});

on("POST", "/api/businesses/:businessId/mydata/sync", async ({ params }) => syncMyData(params.businessId));

on("GET", "/api/consolidated", async () => {
  const today = todayIso();
  const items = (await listBusinesses()).map((d) => {
    const o = overview(ledgerOf(d, today).input);
    return {
      id: d.business.id,
      name: d.business.name,
      legalForm: d.business.legal_form,
      isDemo: d.business.is_demo,
      revenueCents: o.revenueCents,
      expensesCents: o.expensesCents,
      operatingProfitCents: o.operatingProfitCents,
      estimatedTaxCents: o.tax.totalCents,
      socialSecurityAccruedCents: o.socialSecurityAccruedCents,
      netProfitCents: o.netProfitCents,
      bankBalanceCents: o.bankBalanceCents,
      vatOwedCents: o.vat.openOwedCents,
      availableCashCents: o.availableCashCents,
      needsReviewCount: o.needsReviewCount,
    };
  });
  const sum = (k: keyof (typeof items)[number]) => items.reduce((s, i) => s + (i[k] as number), 0);
  return {
    asOf: today,
    businesses: items,
    totals: {
      revenueCents: sum("revenueCents"),
      expensesCents: sum("expensesCents"),
      operatingProfitCents: sum("operatingProfitCents"),
      netProfitCents: sum("netProfitCents"),
      bankBalanceCents: sum("bankBalanceCents"),
      availableCashCents: sum("availableCashCents"),
      needsReviewCount: sum("needsReviewCount"),
    },
  };
});

/** Returns the local handler for a path, or null when the request must go to the network. */
export function matchLocal(method: string, path: string): { handler: Handler; params: Record<string, string> } | null {
  for (const [m, re, handler] of ROUTES) {
    if (m !== method) continue;
    const hit = re.exec(path);
    if (hit) return { handler, params: { ...(hit.groups ?? {}) } };
  }
  return null;
}

export async function handleLocal(method: string, url: string, body: unknown): Promise<unknown> {
  const u = new URL(url, "http://local");
  const hit = matchLocal(method, u.pathname);
  if (!hit) throw new ApiError(404, "Δεν βρέθηκε", "not_found");
  return hit.handler({ method: method as Method, params: hit.params, query: u.searchParams, body });
}
