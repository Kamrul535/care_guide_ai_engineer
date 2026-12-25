import { z } from 'zod';

export type DocumentStatus =
  | 'UPLOADED'
  | 'QUEUED'
  | 'EXTRACTING'
  | 'AI_PROCESSING'
  | 'VALIDATING'
  | 'INDEXING'
  | 'COMPLETED'
  | 'NEEDS_REVIEW'
  | 'FAILED';

export type FileCategory = 'pdf' | 'image' | 'spreadsheet';

export const LineItemSchema = z.object({
  description: z.string().nullable().default(null),
  quantity: z.number().nullable().default(null),
  unit_price: z.number().nullable().default(null),
  tax_rate: z.number().nullable().default(null),
  line_total: z.number().nullable().default(null),
  page_reference: z.number().int().nullable().default(null),
});

export const EvidenceItemSchema = z.object({
  field: z.string(),
  quote: z.string().nullable().default(null),
  page_reference: z.number().int().nullable().default(null),
});

export const ExtractedInvoicePayloadSchema = z.object({
  invoice_number: z.string().nullable().default(null),
  invoice_date: z.string().nullable().default(null),
  supplier_name: z.string().nullable().default(null),
  customer_name: z.string().nullable().default(null),
  subtotal: z.number().nullable().default(null),
  tax: z.number().nullable().default(null),
  discount: z.number().nullable().default(0),
  additional_charges: z.number().nullable().default(0),
  total: z.number().nullable().default(null),
  currency: z.string().nullable().default(null),
  line_items: z.array(LineItemSchema).default([]),
  missing_fields: z.array(z.string()).default([]),
  uncertain_fields: z.array(z.string()).default([]),
  evidence: z.array(EvidenceItemSchema).default([]),
  model_confidence: z.number().min(0).max(1).nullable().default(null),
});

export type ExtractedInvoicePayload = z.infer<typeof ExtractedInvoicePayloadSchema>;

export const ManualCorrectionRequestSchema = z.object({
  invoice_number: z.string().nullable().optional(),
  invoice_date: z.string().nullable().optional(),
  supplier_name: z.string().nullable().optional(),
  customer_name: z.string().nullable().optional(),
  subtotal: z.number().nullable().optional(),
  tax: z.number().nullable().optional(),
  discount: z.number().nullable().optional(),
  additional_charges: z.number().nullable().optional(),
  total: z.number().nullable().optional(),
  currency: z.string().nullable().optional(),
  reason: z.string().max(500).optional(),
  line_items: z
    .array(
      z.object({
        description: z.string().nullable(),
        quantity: z.number().nullable(),
        unit_price: z.number().nullable(),
        tax_rate: z.number().nullable().optional(),
        line_total: z.number().nullable(),
        page_reference: z.number().int().nullable().optional(),
      })
    )
    .optional(),
});

export type ManualCorrectionRequest = z.infer<typeof ManualCorrectionRequestSchema>;

/**
 * Fixed-precision integer-cent / scaled-decimal arithmetic helpers.
 * Never use IEEE-754 floating point directly for financial comparisons.
 */
export function toCents(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const str = typeof value === 'number' ? value.toFixed(6) : String(value).replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(str)) return null;
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const [whole, frac = ''] = unsigned.split('.');
  const padded = (frac + '000').slice(0, 3);
  let cents = parseInt(whole, 10) * 100 + parseInt(padded.slice(0, 2), 10);
  if (parseInt(padded[2], 10) >= 5) cents += 1;
  return negative ? -cents : cents;
}

export function fromCents(cents: number | null | undefined): number | null {
  if (cents === null || cents === undefined) return null;
  return Number((cents / 100).toFixed(2));
}

export function formatCentsStr(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return 'null';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${frac}`;
}

export function toScaledQty(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const str = typeof value === 'number' ? value.toFixed(6) : String(value).replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(str)) return null;
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const [whole, frac = ''] = unsigned.split('.');
  const padded = (frac + '0000').slice(0, 4);
  const scaled = parseInt(whole, 10) * 10000 + parseInt(padded, 10);
  return negative ? -scaled : scaled;
}

export function fromScaledQty(scaled: number | null | undefined): number | null {
  if (scaled === null || scaled === undefined) return null;
  return Number((scaled / 10000).toFixed(4));
}

/**
 * Computes line_total_cents = round((quantity_scaled * unit_price_cents) / 10000) using BigInt
 * so large quantities never overflow 32-bit integer precision.
 */
export function multiplyQtyPriceCents(qtyScaled: number, unitPriceCents: number): number {
  const prod = BigInt(qtyScaled) * BigInt(unitPriceCents);
  const absProd = prod < 0n ? -prod : prod;
  const quotient = (absProd + 5000n) / 10000n;
  return Number(prod < 0n ? -quotient : quotient);
}
