import { z } from "zod";

export const documentInput = z.object({
  direction: z.enum(["income", "expense"]),
  doc_type: z.string().max(20).default("invoice"),
  series: z.string().trim().max(50).nullable().optional(),
  number: z.string().trim().max(50).nullable().optional(),
  issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  counterparty_afm: z.string().trim().regex(/^[A-Z0-9]{1,20}$/i).nullable().optional().or(z.literal("")),
  counterparty_name: z.string().trim().max(200).nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  net_cents: z.number().int().min(-1e11).max(1e11),
  vat_cents: z.number().int().min(-1e11).max(1e11),
  vat_breakdown: z.array(z.object({ rateBp: z.number().int().min(0).max(10000), netCents: z.number().int(), vatCents: z.number().int() })).max(20).default([]),
  category_id: z.string().uuid().nullable().optional(),
  paid: z.boolean().default(false),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  mark: z.string().regex(/^\d{1,20}$/).nullable().optional(),
  file_path: z.string().max(300).nullable().optional(),
  source: z.enum(["manual", "ocr"]).default("manual"),
  confirmed: z.boolean().default(true),
});

/** Explicit patch schema without defaults, so a partial update never resets other fields. */
export const documentPatch = z
  .object({
    direction: z.enum(["income", "expense"]),
    series: z.string().trim().max(50).nullable(),
    number: z.string().trim().max(50).nullable(),
    issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    counterparty_afm: z.string().trim().regex(/^[A-Z0-9]{1,20}$/i).nullable(),
    counterparty_name: z.string().trim().max(200).nullable(),
    description: z.string().trim().max(500).nullable(),
    net_cents: z.number().int().min(-1e11).max(1e11),
    vat_cents: z.number().int().min(-1e11).max(1e11),
    category_id: z.string().uuid().nullable(),
    paid: z.boolean(),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    confirmed: z.boolean(),
  })
  .partial()
  .strict();
