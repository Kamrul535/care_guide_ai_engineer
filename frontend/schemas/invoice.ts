import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email("Valid email required"),
  password: z.string().min(1, "Password required"),
});

export const registerSchema = z.object({
  email: z.string().email("Valid email required"),
  password: z.string().min(8, "Minimum 8 characters required"),
  full_name: z.string().min(2, "Full name required"),
  organization_name: z.string().min(2, "Organization name required"),
});

export const invoiceCorrectionSchema = z.object({
  invoice_number: z.string().nullable(),
  invoice_date: z.string().nullable(),
  supplier_name: z.string().nullable(),
  customer_name: z.string().nullable(),
  currency: z.string().nullable(),
  subtotal: z.union([z.string(), z.number()]).nullable(),
  tax: z.union([z.string(), z.number()]).nullable(),
  total: z.union([z.string(), z.number()]).nullable(),
  reason: z.string().min(2, "Correction reason required").max(500),
  line_items: z.array(
    z.object({
      description: z.string().nullable(),
      quantity: z.union([z.string(), z.number()]).nullable(),
      unit_price: z.union([z.string(), z.number()]).nullable(),
      line_total: z.union([z.string(), z.number()]).nullable(),
    })
  ),
});

export type InvoiceCorrectionValues = z.infer<typeof invoiceCorrectionSchema>;
export type LoginValues = z.infer<typeof loginSchema>;
export type RegisterValues = z.infer<typeof registerSchema>;
