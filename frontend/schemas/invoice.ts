import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email("Valid email required"),
  password: z.string().min(1, "Password required"),
});

export const invoiceCorrectionSchema = z.object({
  invoice_number: z.string().nullable(),
  invoice_date: z.string().nullable(),
  supplier_name: z.string().nullable(),
  customer_name: z.string().nullable(),
  currency: z.string().nullable(),
  subtotal: z.coerce.number().nullable(),
  tax: z.coerce.number().nullable(),
  total: z.coerce.number().nullable(),
  reason: z.string().min(2).max(500).default("Manual verification correction"),
  line_items: z.array(
    z.object({
      description: z.string().nullable(),
      quantity: z.coerce.number().nullable(),
      unit_price: z.coerce.number().nullable(),
      line_total: z.coerce.number().nullable(),
    })
  ),
});

export type InvoiceCorrectionValues = z.infer<typeof invoiceCorrectionSchema>;
