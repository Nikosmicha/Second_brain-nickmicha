/**
 * Deterministic financial calculations. Pure functions over integer cents; no I/O, no LLM.
 * Every rate and period comes from the business's TaxProfileSettings.
 */
import { applyRate, sumCents, type Cents } from "./money";
import {
  addDays,
  addMonths,
  fiscalYearRange,
  inRange,
  iso,
  lastDayOfMonth,
  monthLabel,
  monthRange,
  monthsElapsedInclusive,
  parts,
  type DateRange,
  type IsoDate,
} from "./dates";
import { vatPeriodFor, vatPeriodsBetween, type VatPeriod } from "./periods";
import type { TaxProfileSettings } from "./tax-profile";

export type Direction = "income" | "expense";

export interface LedgerDoc {
  id: string;
  direction: Direction;
  issueDate: IsoDate;
  /** Net amount, negative for credit notes. */
  netCents: Cents;
  vatCents: Cents;
  /** For expenses: may the input VAT be offset against output VAT? */
  vatDeductible: boolean;
  /** For expenses: does it reduce taxable profit? */
  taxDeductible: boolean;
  status: "confirmed" | "needs_review";
  paid: boolean;
  dueDate: IsoDate | null;
}

export interface CashAccount {
  id: string;
  openingBalanceCents: Cents;
  openingDate: IsoDate;
}

export interface BankMovement {
  accountId: string;
  bookedOn: IsoDate;
  amountCents: Cents;
}

export interface TaxPayment {
  kind: "vat" | "income_tax" | "social_security";
  /** VAT period key (e.g. 2026-Q1), fiscal year key (FY2026) or month key (2026-M03). */
  periodKey: string;
  amountCents: Cents;
  paidOn: IsoDate;
}

// ---------------------------------------------------------------- VAT

export interface VatSummary {
  period: VatPeriod;
  exempt: boolean;
  outputVatCents: Cents;
  inputVatCents: Cents;
  /** VAT paid on expenses that cannot be offset; it is a cost. */
  nonDeductibleVatCents: Cents;
  /** output − input for this period alone; negative means a credit. */
  balanceCents: Cents;
}

export function vatSummary(docs: readonly LedgerDoc[], settings: TaxProfileSettings, period: VatPeriod): VatSummary {
  const exempt = settings.vat.regime === "exempt";
  const inPeriod = docs.filter((d) => inRange(d.issueDate, period));
  const output = exempt ? 0 : sumCents(inPeriod.filter((d) => d.direction === "income").map((d) => d.vatCents));
  const expenses = inPeriod.filter((d) => d.direction === "expense");
  const input = exempt ? 0 : sumCents(expenses.filter((d) => d.vatDeductible).map((d) => d.vatCents));
  const nonDeductible = sumCents(expenses.filter((d) => exempt || !d.vatDeductible).map((d) => d.vatCents));
  return {
    period,
    exempt,
    outputVatCents: output,
    inputVatCents: input,
    nonDeductibleVatCents: nonDeductible,
    balanceCents: output - input,
  };
}

export interface VatPosition {
  periods: Array<VatSummary & { carriedInCents: Cents; owedCents: Cents; paidCents: Cents; outstandingCents: Cents }>;
  /** VAT that is accrued or due and not yet past its due date, minus recorded payments. */
  openOwedCents: Cents;
  /** Credit carried into the next period (positive number). */
  creditCents: Cents;
  current: VatPeriod;
}

/**
 * Walks the VAT periods from the last period of the previous fiscal year up to `asOf`,
 * carrying credits forward. Periods whose due date has passed are assumed settled, so only
 * periods not yet past due count as owed (minus any payment recorded for that period).
 */
export function vatPosition(
  docs: readonly LedgerDoc[],
  settings: TaxProfileSettings,
  payments: readonly TaxPayment[],
  asOf: IsoDate,
): VatPosition {
  const fy = fiscalYearRange(asOf, settings.fiscalYearStartMonth);
  // Start one period before the fiscal year so last year's final return (due early this year) is included.
  const previous = vatPeriodFor(addDays(fy.from, -1), settings.vat);
  const periods = vatPeriodsBetween({ from: previous.from, to: asOf }, settings.vat);
  let carry = 0;
  const rows: VatPosition["periods"] = [];
  for (const p of periods) {
    const s = vatSummary(docs, settings, p);
    const net = s.balanceCents - carry;
    const owed = net > 0 ? net : 0;
    const carriedIn = carry;
    carry = net < 0 ? -net : 0;
    const paid = sumCents(payments.filter((x) => x.kind === "vat" && x.periodKey === p.key).map((x) => x.amountCents));
    rows.push({ ...s, carriedInCents: carriedIn, owedCents: owed, paidCents: paid, outstandingCents: Math.max(0, owed - paid) });
  }
  const openOwed = sumCents(rows.filter((r) => r.period.dueDate >= asOf).map((r) => r.outstandingCents));
  return { periods: rows, openOwedCents: openOwed, creditCents: carry, current: vatPeriodFor(asOf, settings.vat) };
}

// ---------------------------------------------------------------- Profit

export interface ProfitSummary {
  range: DateRange;
  revenueCents: Cents;
  /** Cash cost of expenses: net plus VAT that cannot be offset. */
  expensesCents: Cents;
  taxDeductibleExpensesCents: Cents;
  operatingProfitCents: Cents;
  taxableProfitBeforeSocialCents: Cents;
  documentCount: number;
  needsReviewCount: number;
}

export function profitSummary(docs: readonly LedgerDoc[], settings: TaxProfileSettings, range: DateRange): ProfitSummary {
  const exempt = settings.vat.regime === "exempt";
  const inR = docs.filter((d) => inRange(d.issueDate, range));
  const income = inR.filter((d) => d.direction === "income");
  const expenses = inR.filter((d) => d.direction === "expense");
  // An exempt business does not charge VAT, so any VAT on its income documents is not its revenue.
  const revenue = sumCents(income.map((d) => d.netCents));
  const expenseCost = (d: LedgerDoc) => d.netCents + (exempt || !d.vatDeductible ? d.vatCents : 0);
  const expensesTotal = sumCents(expenses.map(expenseCost));
  const deductible = sumCents(expenses.filter((d) => d.taxDeductible).map(expenseCost));
  return {
    range,
    revenueCents: revenue,
    expensesCents: expensesTotal,
    taxDeductibleExpensesCents: deductible,
    operatingProfitCents: revenue - expensesTotal,
    taxableProfitBeforeSocialCents: revenue - deductible,
    documentCount: inR.length,
    needsReviewCount: inR.filter((d) => d.status === "needs_review").length,
  };
}

// ---------------------------------------------------------------- Income tax

export interface IncomeTaxEstimate {
  taxableProfitCents: Cents;
  incomeTaxCents: Cents;
  distributionTaxCents: Cents;
  totalCents: Cents;
  brackets: Array<{ fromCents: Cents; toCents: Cents | null; rateBp: number; taxedCents: Cents; taxCents: Cents }>;
}

export function incomeTaxEstimate(taxableProfitCents: Cents, settings: TaxProfileSettings): IncomeTaxEstimate {
  const base = Math.max(0, taxableProfitCents);
  const rows: IncomeTaxEstimate["brackets"] = [];
  let incomeTax = 0;
  if (settings.incomeTax.method === "flat") {
    incomeTax = applyRate(base, settings.incomeTax.rateBp);
    rows.push({ fromCents: 0, toCents: null, rateBp: settings.incomeTax.rateBp, taxedCents: base, taxCents: incomeTax });
  } else {
    let lower = 0;
    for (const b of settings.incomeTax.brackets) {
      const upper = b.upToCents;
      const taxed = Math.max(0, Math.min(base, upper ?? base) - lower);
      const tax = applyRate(taxed, b.rateBp);
      rows.push({ fromCents: lower, toCents: upper, rateBp: b.rateBp, taxedCents: taxed, taxCents: tax });
      incomeTax += tax;
      if (upper === null || base <= upper) break;
      lower = upper;
    }
  }
  let distributionTax = 0;
  if (settings.distributionTax) {
    const distributable = applyRate(base - incomeTax, settings.distributionTax.shareBp);
    distributionTax = applyRate(distributable, settings.distributionTax.rateBp);
  }
  return {
    taxableProfitCents: base,
    incomeTaxCents: incomeTax,
    distributionTaxCents: distributionTax,
    totalCents: incomeTax + distributionTax,
    brackets: rows,
  };
}

// ---------------------------------------------------------------- Cash

export function bankBalance(accounts: readonly CashAccount[], movements: readonly BankMovement[], asOf: IsoDate): Cents {
  let total = 0;
  for (const a of accounts) {
    if (a.openingDate > asOf) continue;
    total += a.openingBalanceCents;
    total += sumCents(
      movements.filter((m) => m.accountId === a.id && m.bookedOn > a.openingDate && m.bookedOn <= asOf).map((m) => m.amountCents),
    );
  }
  return total;
}

// ---------------------------------------------------------------- Overview

export interface OverviewInput {
  docs: readonly LedgerDoc[];
  settings: TaxProfileSettings;
  accounts: readonly CashAccount[];
  movements: readonly BankMovement[];
  payments: readonly TaxPayment[];
  asOf: IsoDate;
}

export interface Deduction {
  key: "vat" | "income_tax" | "social_security";
  label: string;
  amountCents: Cents;
  explanation: string;
}

export interface Overview {
  asOf: IsoDate;
  fiscalYear: DateRange;
  revenueCents: Cents;
  expensesCents: Cents;
  operatingProfitCents: Cents;
  socialSecurityAccruedCents: Cents;
  taxableProfitCents: Cents;
  tax: IncomeTaxEstimate;
  /** Operating profit minus social security and estimated taxes. */
  netProfitCents: Cents;
  bankBalanceCents: Cents;
  hasBankData: boolean;
  deductions: Deduction[];
  /** Bank balance minus what is set aside for VAT and taxes. */
  availableCashCents: Cents;
  vat: VatPosition;
  needsReviewCount: number;
}

export function overview(input: OverviewInput): Overview {
  const { docs, settings, accounts, movements, payments, asOf } = input;
  const fy = fiscalYearRange(asOf, settings.fiscalYearStartMonth);
  const ytd: DateRange = { from: fy.from, to: asOf };
  const profit = profitSummary(docs, settings, ytd);
  const months = monthsElapsedInclusive(fy, asOf);
  const socialAccrued = settings.socialSecurityMonthlyCents * months;
  const taxable = profit.taxableProfitBeforeSocialCents - (settings.socialSecurityDeductible ? socialAccrued : 0);
  const tax = incomeTaxEstimate(taxable, settings);
  const net = profit.operatingProfitCents - socialAccrued - tax.totalCents;
  const vat = vatPosition(docs, settings, payments, asOf);
  const balance = bankBalance(accounts, movements, asOf);

  const fyKey = `FY${parts(fy.from).y}`;
  const incomeTaxPaid = sumCents(payments.filter((p) => p.kind === "income_tax" && p.periodKey === fyKey).map((p) => p.amountCents));
  const { y, m } = parts(asOf);
  const monthKey = `${y}-M${String(m).padStart(2, "0")}`;
  const socialPaidThisMonth = sumCents(
    payments.filter((p) => p.kind === "social_security" && p.periodKey === monthKey).map((p) => p.amountCents),
  );

  const deductions: Deduction[] = [
    {
      key: "vat",
      label: "ΦΠΑ προς απόδοση",
      amountCents: vat.openOwedCents,
      explanation:
        settings.vat.regime === "exempt"
          ? "Η επιχείρηση είναι σε απαλλαγή ΦΠΑ."
          : `ΦΠΑ περιόδων που δεν έχουν λήξει ακόμα (τρέχουσα: ${vat.current.label}, προθεσμία ${vat.current.dueDate}).`,
    },
    {
      key: "income_tax",
      label: "Εκτιμώμενος φόρος χρήσης",
      amountCents: Math.max(0, tax.totalCents - incomeTaxPaid),
      explanation: "Φόρος που αντιστοιχεί στο φορολογητέο κέρδος από την αρχή της χρήσης ως σήμερα, μείον ό,τι έχει ήδη πληρωθεί για τη χρήση.",
    },
    {
      key: "social_security",
      label: "Εισφορές τρέχοντος μήνα",
      amountCents: Math.max(0, settings.socialSecurityMonthlyCents - socialPaidThisMonth),
      explanation: "Η μηνιαία εισφορά που δηλώσατε στο φορολογικό προφίλ, αν δεν έχει ήδη καταγραφεί πληρωμή για τον μήνα.",
    },
  ];

  return {
    asOf,
    fiscalYear: fy,
    revenueCents: profit.revenueCents,
    expensesCents: profit.expensesCents,
    operatingProfitCents: profit.operatingProfitCents,
    socialSecurityAccruedCents: socialAccrued,
    taxableProfitCents: Math.max(0, taxable),
    tax,
    netProfitCents: net,
    bankBalanceCents: balance,
    hasBankData: accounts.length > 0,
    deductions,
    availableCashCents: balance - sumCents(deductions.map((d) => d.amountCents)),
    vat,
    needsReviewCount: docs.filter((d) => d.status === "needs_review").length,
  };
}

// ---------------------------------------------------------------- Series

export interface MonthPoint {
  key: string;
  label: string;
  revenueCents: Cents;
  expensesCents: Cents;
  profitCents: Cents;
}

export function monthlySeries(docs: readonly LedgerDoc[], settings: TaxProfileSettings, asOf: IsoDate, months = 6): MonthPoint[] {
  const { y, m } = parts(asOf);
  const out: MonthPoint[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const t = addMonths(y, m, -i);
    const p = profitSummary(docs, settings, monthRange(t.y, t.m));
    out.push({
      key: `${t.y}-${String(t.m).padStart(2, "0")}`,
      label: monthLabel(t.y, t.m),
      revenueCents: p.revenueCents,
      expensesCents: p.expensesCents,
      profitCents: p.operatingProfitCents,
    });
  }
  return out;
}

// ---------------------------------------------------------------- Forecast

export interface ForecastEvent {
  date: IsoDate;
  label: string;
  amountCents: Cents;
  kind: "receivable" | "payable" | "vat" | "social_security";
  documentId?: string;
}

export interface CashForecast {
  startBalanceCents: Cents;
  events: ForecastEvent[];
  horizons: Array<{ days: number; balanceCents: Cents; lowestCents: Cents; lowestOn: IsoDate }>;
  assumptions: string[];
}

export function cashForecast(
  input: OverviewInput,
  opts: { horizons?: number[]; defaultTermsDays?: number } = {},
): CashForecast {
  const horizons = opts.horizons ?? [30, 60, 90];
  const terms = opts.defaultTermsDays ?? 30;
  const { docs, settings, asOf } = input;
  const maxH = Math.max(...horizons);
  const end = addDays(asOf, maxH);
  const start = bankBalance(input.accounts, input.movements, asOf);
  const events: ForecastEvent[] = [];

  for (const d of docs) {
    if (d.paid) continue;
    const gross = d.netCents + d.vatCents;
    let date = d.dueDate ?? addDays(d.issueDate, terms);
    if (date < asOf) date = asOf; // overdue: expected now
    if (date > end) continue;
    events.push({
      date,
      label: d.direction === "income" ? "Είσπραξη τιμολογίου" : "Πληρωμή προμηθευτή",
      amountCents: d.direction === "income" ? gross : -gross,
      kind: d.direction === "income" ? "receivable" : "payable",
      documentId: d.id,
    });
  }

  const vat = vatPosition(docs, settings, input.payments, asOf);
  for (const r of vat.periods) {
    if (r.outstandingCents > 0 && r.period.dueDate >= asOf && r.period.dueDate <= end) {
      events.push({ date: r.period.dueDate, label: `ΦΠΑ ${r.period.label}`, amountCents: -r.outstandingCents, kind: "vat" });
    }
  }

  if (settings.socialSecurityMonthlyCents > 0) {
    const { y, m } = parts(asOf);
    for (let i = 0; i < 4; i++) {
      const t = addMonths(y, m, i);
      const date = iso(t.y, t.m, lastDayOfMonth(t.y, t.m));
      if (date >= asOf && date <= end) {
        events.push({ date, label: "Εισφορές ΕΦΚΑ", amountCents: -settings.socialSecurityMonthlyCents, kind: "social_security" });
      }
    }
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || a.amountCents - b.amountCents);

  const result = horizons.map((days) => {
    const limit = addDays(asOf, days);
    let bal = start;
    let lowest = start;
    let lowestOn = asOf;
    for (const e of events) {
      if (e.date > limit) break;
      bal += e.amountCents;
      if (bal < lowest) {
        lowest = bal;
        lowestOn = e.date;
      }
    }
    return { days, balanceCents: bal, lowestCents: lowest, lowestOn };
  });

  return {
    startBalanceCents: start,
    events,
    horizons: result,
    assumptions: [
      `Ανεξόφλητα τιμολόγια χωρίς ημερομηνία λήξης θεωρείται ότι εξοφλούνται ${terms} ημέρες μετά την έκδοση.`,
      "Οι ληξιπρόθεσμες απαιτήσεις και υποχρεώσεις θεωρείται ότι κινούνται σήμερα.",
      "Ο ΦΠΑ πληρώνεται στην προθεσμία της περιόδου του και οι εισφορές στο τέλος κάθε μήνα.",
    ],
  };
}
