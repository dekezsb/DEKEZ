-- Allow the verification audit log to record "reassigned": management moved an
-- unverified Other payment slip onto a monthly rent invoice. Additive only;
-- existing rows and actions are unchanged.
alter table public.payment_verification_audit_logs
  drop constraint if exists payment_verification_audit_logs_action_check;
alter table public.payment_verification_audit_logs
  add constraint payment_verification_audit_logs_action_check
  check (action = any (array['verified'::text, 'rejected'::text, 'reversed'::text, 'reassigned'::text]));
