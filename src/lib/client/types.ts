export interface BusinessSummary {
  id: string;
  name: string;
  afm: string | null;
  legal_form: "individual" | "oe" | "ee" | "ike" | "ae";
  is_demo: boolean;
  role: "owner" | "editor" | "viewer";
}

export interface Deduction {
  key: "vat" | "income_tax" | "social_security";
  label: string;
  amountCents: number;
  explanation: string;
}

export interface OverviewData {
  businessId: string;
  vatRegime: "normal" | "exempt";
  sourceNote: string;
  asOf: string;
  fiscalYear: { from: string; to: string };
  revenueCents: number;
  expensesCents: number;
  operatingProfitCents: number;
  socialSecurityAccruedCents: number;
  taxableProfitCents: number;
  estimatedTaxCents: number;
  incomeTaxCents: number;
  distributionTaxCents: number;
  netProfitCents: number;
  bankBalanceCents: number;
  hasBankData: boolean;
  deductions: Deduction[];
  availableCashCents: number;
  vatCurrent: { label: string; dueDate: string; owedCents: number; creditCents: number };
  needsReviewCount: number;
  series: Array<{ key: string; label: string; revenueCents: number; expensesCents: number; profitCents: number }>;
  forecast: {
    startBalanceCents: number;
    horizons: Array<{ days: number; balanceCents: number; lowestCents: number; lowestOn: string }>;
    assumptions: string[];
    upcoming: Array<{ date: string; label: string; amountCents: number; kind: string }>;
  };
}

export interface DocumentRow {
  id: string;
  direction: "income" | "expense";
  doc_type: string;
  series: string | null;
  number: string | null;
  issue_date: string;
  counterparty_afm: string | null;
  counterparty_name: string | null;
  description: string | null;
  net_cents: number;
  vat_cents: number;
  total_cents: number;
  category_id: string | null;
  status: "confirmed" | "needs_review" | "ignored";
  source: string;
  mark: string | null;
  paid: boolean;
  due_date: string | null;
  file_path: string | null;
}

export interface Category {
  id: string;
  direction: "income" | "expense";
  name: string;
  vat_deductible: boolean;
  tax_deductible: boolean;
}

export interface Me {
  user: { id: string; email: string | null; isAdmin: boolean };
  access: boolean;
  ai: { ownKeyProvider: "gemini" | "anthropic" | null; sharedAvailable: boolean; sharedProvider: string | null; dailyLimit: number };
  lastBackupAt?: string | null;
}
