-- ============================================================================
-- Mano Mobile — a fifth canvas-template kind: the repair + products invoice
--
-- When one of our own customers pays for a repair and buys products on the
-- same bill, it prints as one invoice with two tables: the repairs and the
-- products (CombinedInvoicePrintable.tsx). This lets that invoice be designed
-- in Admin → Barcode like the others. Nothing new in `elements`: an invoice
-- table on this kind just says which list it prints (rowsFrom).
--
-- Only the allowed kinds change. No existing template or record is touched.
-- ============================================================================

alter table public.receipt_templates
  drop constraint if exists receipt_templates_kind_check;

alter table public.receipt_templates
  add constraint receipt_templates_kind_check
  check (kind in ('receipt', 'issue', 'dealerInvoice', 'accessoryInvoice', 'combinedInvoice'));

comment on column public.receipt_templates.kind is
  '''receipt'' = job-intake receipt (JobReceiptSlip). ''issue'' = job-handover sales invoice (JobIssuePrintable, one job). ''dealerInvoice'' = outside-dealer sales invoice (DealerInvoicePrintable, many jobs, paginated). ''accessoryInvoice'' = accessory counter-sale invoice (AccessoryInvoicePrintable, one row per product, paginated). ''combinedInvoice'' = repair + products bill for our own customers (CombinedInvoicePrintable, a repairs table and a products table).';

-- receipt_templates_one_default_per_kind is a plain (kind) partial unique
-- index — it already covers the new value.