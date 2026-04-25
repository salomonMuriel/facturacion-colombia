import { z } from 'zod';

export const DocumentKindSchema = z.enum(['invoice', 'credit_note', 'debit_note']);
export type DocumentKind = z.infer<typeof DocumentKindSchema>;

const PartySchema = z.object({
  nit: z.string().min(1),
  razon_social: z.string().min(1),
});

const LineSchema = z.object({
  description: z.string().min(1),
  quantity: z.number().positive(),
  unit_price_cop: z.number().nonnegative(),
  iva_percent: z.number().min(0).max(100).default(0),
});

const TotalsSchema = z.object({
  subtotal_cop: z.number().nonnegative(),
  iva_cop: z.number().nonnegative(),
  total_cop: z.number().nonnegative(),
});

const ReferenceSchema = z
  .object({
    referenced_prefix: z.string(),
    referenced_number: z.number().int().nonnegative(),
    referenced_cufe: z.string(),
    referenced_issued_at: z.string().datetime(),
    reason: z.string().min(1),
  })
  .partial({ referenced_cufe: true });

export const CanonicalInvoiceSchema = z.object({
  kind: DocumentKindSchema,
  prefix: z.string().min(1),
  number: z.number().int().nonnegative(),
  issued_at: z.string().datetime(),
  issuer: PartySchema,
  customer: PartySchema,
  lines: z.array(LineSchema).min(1),
  totals: TotalsSchema,
  reference: ReferenceSchema.optional(),
  metadata: z.record(z.unknown()).optional(),
});
export type CanonicalInvoice = z.infer<typeof CanonicalInvoiceSchema>;
