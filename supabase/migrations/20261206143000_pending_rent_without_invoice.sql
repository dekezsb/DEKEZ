-- Let a tenant upload a monthly rent slip before an invoice exists, or when
-- every open invoice already has a slip waiting. The row stays pending with
-- no rent_bill_id until management links it. Verified monthly rent must still
-- be attached to an invoice.
alter table public.payment_submissions
  drop constraint if exists payment_submissions_check;

alter table public.payment_submissions
  add constraint payment_submissions_monthly_rent_invoice
  check (
    bill_type <> 'monthly_rent'
    or rent_bill_id is not null
    or verification_status = 'pending_verification'
  );
