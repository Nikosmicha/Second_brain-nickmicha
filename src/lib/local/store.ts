/**
 * The app's data on this device. One record per business, so a business is always read and
 * written as a whole and nothing of one business can end up in another.
 */
import { z } from "zod";
import { taxProfileSettingsSchema, type TaxProfile, type TaxProfileSettings, type LegalForm } from "@/lib/finance/tax-profile";
import type { Rule } from "@/lib/rules";
import { kvDelete, kvGet, kvKeys, kvSet } from "./db";

export interface BusinessRecord {
  id: string;
  name: string;
  afm: string | null;
  legal_form: LegalForm;
  is_demo: boolean;
  created_at: string;
}

export interface CategoryRecord {
  id: string;
  direction: "income" | "expense";
  name: string;
  vat_deductible: boolean;
  tax_deductible: boolean;
  sort: number;
}

export interface DocumentRecord {
  id: string;
  business_id: string;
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
  vat_breakdown: Array<{ rateBp: number; netCents: number; vatCents: number }>;
  category_id: string | null;
  status: "confirmed" | "needs_review" | "ignored";
  source: "manual" | "mydata" | "ocr" | "csv" | "demo";
  mark: string | null;
  paid: boolean;
  due_date: string | null;
  file_path: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccountRecord {
  id: string;
  name: string;
  iban_last4: string | null;
  opening_balance_cents: number;
  opening_date: string;
  created_at: string;
}

export interface TransactionRecord {
  id: string;
  account_id: string;
  booked_on: string;
  amount_cents: number;
  description: string;
  counterparty: string | null;
  category_id: string | null;
  status: "confirmed" | "needs_review" | "ignored";
  matched_document_id: string | null;
  tax_kind: "vat" | "income_tax" | "social_security" | null;
  import_hash: string;
  source: "csv" | "demo";
  created_at: string;
}

export interface PaymentRecord {
  id: string;
  kind: "vat" | "income_tax" | "social_security";
  period_key: string;
  amount_cents: number;
  paid_on: string;
  bank_transaction_id: string | null;
}

export interface MessageRecord {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Array<{ ref: string; documentId: string; label: string }>;
  created_at: string;
}

export interface MyDataConnection {
  userId: string;
  subscriptionKey: string;
  environment: "production" | "sandbox";
  status: "connected" | "error";
  last_sync_at: string | null;
  last_error: string | null;
}

export interface BusinessData {
  version: 1;
  business: BusinessRecord;
  profiles: TaxProfile[];
  categories: CategoryRecord[];
  documents: DocumentRecord[];
  accounts: AccountRecord[];
  transactions: TransactionRecord[];
  rules: Rule[];
  payments: PaymentRecord[];
  messages: MessageRecord[];
  mydata: MyDataConnection | null;
}

export interface AppSettings {
  ai: { provider: "gemini" | "anthropic"; apiKey: string; model?: string } | null;
  lastBackupAt: string | null;
}

const INDEX = "businesses";
const SETTINGS = "settings";
const bizKey = (id: string) => `biz:${id}`;
export const fileKey = (id: string) => `file:${id}`;

export const newId = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();

// Writes to the same business run one after another, so two quick actions never overwrite each other.
const queues = new Map<string, Promise<unknown>>();

export async function listBusinessIds(): Promise<string[]> {
  return (await kvGet<string[]>(INDEX)) ?? [];
}

export async function loadBusiness(id: string): Promise<BusinessData | null> {
  return (await kvGet<BusinessData>(bizKey(id))) ?? null;
}

export async function listBusinesses(): Promise<BusinessData[]> {
  const ids = await listBusinessIds();
  const all = await Promise.all(ids.map(loadBusiness));
  return all.filter((b): b is BusinessData => !!b);
}

export function mutateBusiness<T>(id: string, fn: (data: BusinessData) => T | Promise<T>): Promise<T> {
  const run = async () => {
    const data = await loadBusiness(id);
    if (!data) throw new Error("not_found");
    const result = await fn(data);
    await kvSet(bizKey(id), data);
    return result;
  };
  const prev = queues.get(id) ?? Promise.resolve();
  const next = prev.then(run, run);
  queues.set(id, next.catch(() => undefined));
  return next;
}

const DEFAULT_CATEGORIES: Array<[CategoryRecord["direction"], string, boolean, boolean, number]> = [
  ["income", "Πωλήσεις αγαθών", true, true, 10],
  ["income", "Παροχή υπηρεσιών", true, true, 20],
  ["income", "Λοιπά έσοδα", true, true, 90],
  ["expense", "Αγορές εμπορευμάτων & υλικών", true, true, 10],
  ["expense", "Ενοίκιο", true, true, 20],
  ["expense", "Μισθοδοσία & αμοιβές τρίτων", true, true, 30],
  ["expense", "Λογιστικά & νομικά", true, true, 40],
  ["expense", "Ενέργεια & νερό", true, true, 50],
  ["expense", "Τηλεπικοινωνίες", true, true, 60],
  ["expense", "Λογισμικό & συνδρομές", true, true, 70],
  ["expense", "Διαφήμιση & marketing", true, true, 80],
  ["expense", "Μετακινήσεις & καύσιμα", true, true, 90],
  ["expense", "Εξοπλισμός", true, true, 100],
  ["expense", "Τραπεζικά έξοδα", true, true, 110],
  ["expense", "Εστίαση & φιλοξενία", false, true, 120],
  ["expense", "Λοιπά έξοδα", true, true, 190],
  ["expense", "Μη εκπιπτόμενα", false, false, 200],
];

export async function createBusiness(input: {
  name: string;
  afm: string | null;
  legalForm: LegalForm;
  settings: TaxProfileSettings;
  isDemo?: boolean;
}): Promise<BusinessData> {
  const ids = await listBusinessIds();
  if (ids.length >= 50) throw new Error("too_many");
  const id = newId();
  const data: BusinessData = {
    version: 1,
    business: { id, name: input.name.trim(), afm: input.afm || null, legal_form: input.legalForm, is_demo: !!input.isDemo, created_at: nowIso() },
    profiles: [{ id: newId(), businessId: id, validFrom: "2000-01-01", settings: taxProfileSettingsSchema.parse(input.settings) }],
    categories: DEFAULT_CATEGORIES.map(([direction, name, vat_deductible, tax_deductible, sort]) => ({ id: newId(), direction, name, vat_deductible, tax_deductible, sort })),
    documents: [],
    accounts: [],
    transactions: [],
    rules: [],
    payments: [],
    messages: [],
    mydata: null,
  };
  await kvSet(bizKey(id), data);
  await kvSet(INDEX, [...ids, id]);
  return data;
}

export async function deleteBusiness(id: string): Promise<void> {
  const data = await loadBusiness(id);
  if (data) {
    for (const d of data.documents) if (d.file_path) await kvDelete(fileKey(d.file_path));
  }
  await kvDelete(bizKey(id));
  await kvSet(INDEX, (await listBusinessIds()).filter((x) => x !== id));
}

export async function getSettings(): Promise<AppSettings> {
  return (await kvGet<AppSettings>(SETTINGS)) ?? { ai: null, lastBackupAt: null };
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const next = { ...(await getSettings()), ...patch };
  await kvSet(SETTINGS, next);
  return next;
}

export async function saveFile(blob: Blob): Promise<string> {
  const id = newId();
  await kvSet(fileKey(id), blob);
  return id;
}

export async function loadFile(id: string): Promise<Blob | null> {
  return (await kvGet<Blob>(fileKey(id))) ?? null;
}

// ------------------------------------------------------------------ backup

const backupSchema = z.object({
  app: z.literal("tameio"),
  format: z.literal(1),
  exportedAt: z.string(),
  businesses: z.array(z.custom<BusinessData>((v) => !!v && typeof v === "object" && "business" in (v as object))),
  settings: z.object({ ai: z.any().nullable() }).partial().optional(),
});

/** Everything on this device as one JSON document (files of scanned documents are not included). */
export async function exportBackup(opts: { includeKeys: boolean }): Promise<string> {
  const businesses = await listBusinesses();
  const settings = await getSettings();
  const payload = {
    app: "tameio" as const,
    format: 1 as const,
    exportedAt: nowIso(),
    businesses: opts.includeKeys ? businesses : businesses.map((b) => ({ ...b, mydata: null })),
    settings: opts.includeKeys ? { ai: settings.ai } : {},
  };
  await saveSettings({ lastBackupAt: payload.exportedAt });
  return JSON.stringify(payload);
}

/** Restores a backup. Businesses with the same id are replaced; others on this device stay. */
export async function importBackup(json: string): Promise<{ businesses: number }> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("Το αρχείο δεν είναι αντίγραφο ασφαλείας του Ταμείου.");
  }
  const parsed = backupSchema.safeParse(raw);
  if (!parsed.success) throw new Error("Το αρχείο δεν είναι αντίγραφο ασφαλείας του Ταμείου.");
  const ids = new Set(await listBusinessIds());
  for (const b of parsed.data.businesses) {
    for (const p of b.profiles) taxProfileSettingsSchema.parse(p.settings);
    await kvSet(bizKey(b.business.id), b);
    ids.add(b.business.id);
  }
  await kvSet(INDEX, [...ids]);
  if (parsed.data.settings?.ai) await saveSettings({ ai: parsed.data.settings.ai });
  return { businesses: parsed.data.businesses.length };
}

export async function wipeEverything(): Promise<void> {
  for (const k of await kvKeys()) await kvDelete(k);
}
