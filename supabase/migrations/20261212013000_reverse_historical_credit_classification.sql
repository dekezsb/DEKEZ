-- Reverse ONE historical bank-credit tag at a time (audited, append-only).
--
-- Background: on 21 Oct 2026 the corrected cleanup tagged 468 bank credits to
-- 1100 Rental Receivables in historical_bank_credit_classifications. Those rows,
-- their bank lines and any match on them are locked by triggers. A tag that was
-- wrong (for example forfeited booking income that is to be posted as Dr 1011 /
-- Cr 4910 through a voucher) could not be corrected, and posting the voucher
-- while the 1100 tag stays would count the money twice.
--
-- Design (nothing is ever deleted or updated in place):
--  * public.historical_bank_credit_classification_reversals  - one append-only row per reversed tag
--    (who, when, why, old account, amount, full snapshot). The original tag row is never touched.
--  * public.active_historical_bank_credit_classifications     - the tags that are still in force
--    (a tag with a reversal row is excluded). Every report reads this view.
--  * protect_historical_bank_classification() - the locks now apply to ACTIVE tags only, so every
--    other tag stays locked exactly as before; a reversed line becomes matchable again.
--  * reverse_historical_bank_credit_classification(...)       - SECURITY DEFINER, manager-only,
--    reason required, one bank line per call, writes accounting_audit_logs.
-- Installing this migration reverses nothing.

create table public.historical_bank_credit_classification_reversals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  classification_id uuid not null unique references public.historical_bank_credit_classifications(id),
  statement_line_id uuid not null unique references public.bank_statement_lines(id),
  bank_account_id uuid not null references public.bank_accounts(id),
  account_id uuid not null references public.accounting_accounts(id),   -- the account the tag had (old tag)
  amount numeric(14,2) not null check (amount > 0),
  original_bank_date date not null,
  classification_date date not null,
  reference_number text,
  description text not null,
  reason text not null check (length(btrim(reason)) between 5 and 500),
  reversed_by uuid not null,
  reversed_at timestamptz not null default now(),
  previous_line_status text not null,
  previous_statement_status text,
  statement_reopened boolean not null default false,
  source_snapshot jsonb not null
);
create index historical_credit_reversal_company on public.historical_bank_credit_classification_reversals(company_id, reversed_at);
alter table public.historical_bank_credit_classification_reversals enable row level security;
revoke all on public.historical_bank_credit_classification_reversals from public, anon, authenticated;
grant select, insert on public.historical_bank_credit_classification_reversals to service_role;

create function public.protect_historical_credit_reversal()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'historical_reversal_immutable';
end $$;
create trigger historical_credit_reversal_immutable
  before update or delete on public.historical_bank_credit_classification_reversals
  for each row execute function public.protect_historical_credit_reversal();
revoke all on function public.protect_historical_credit_reversal() from public, anon, authenticated;

-- Tags that are still in force. Reports must read this view, never the base table.
create view public.active_historical_bank_credit_classifications
with (security_invoker = true) as
select c.*
from public.historical_bank_credit_classifications c
where not exists (
  select 1 from public.historical_bank_credit_classification_reversals r where r.classification_id = c.id
);
revoke all on public.active_historical_bank_credit_classifications from public, anon, authenticated;
grant select on public.active_historical_bank_credit_classifications to service_role;

-- Same locks as before, but only for tags that have NOT been reversed.
create or replace function public.protect_historical_bank_classification()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_table_name = 'historical_bank_credit_classifications' then
    raise exception 'historical_classification_immutable';
  elsif tg_table_name = 'bank_statement_lines' then
    if exists (
      select 1 from public.historical_bank_credit_classifications c
      where c.statement_line_id = old.id
        and not exists (select 1 from public.historical_bank_credit_classification_reversals r where r.classification_id = c.id)
    ) then
      if tg_op = 'DELETE' then raise exception 'historical_bank_source_immutable'; end if;
      if new is distinct from old then raise exception 'historical_bank_source_immutable'; end if;
    end if;
  elsif tg_table_name = 'bank_reconciliation_matches' then
    if tg_op <> 'DELETE' and exists (
      select 1 from public.historical_bank_credit_classifications c
      where c.statement_line_id = new.statement_line_id
        and not exists (select 1 from public.historical_bank_credit_classification_reversals r where r.classification_id = c.id)
    ) then
      raise exception 'historical_bank_already_classified';
    end if;
    if tg_op in ('UPDATE', 'DELETE') and exists (
      select 1 from public.historical_bank_credit_classifications c
      where c.statement_line_id = old.statement_line_id
        and not exists (select 1 from public.historical_bank_credit_classification_reversals r where r.classification_id = c.id)
    ) then
      raise exception 'historical_bank_already_classified';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create or replace function public.reverse_historical_bank_credit_classification(
  p_company uuid,
  p_actor uuid,
  p_statement_line_id uuid,
  p_reason text,
  p_reopen_statement boolean default true
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  tag public.historical_bank_credit_classifications%rowtype;
  line public.bank_statement_lines%rowtype;
  statement_row public.bank_statement_imports%rowtype;
  reason_value text := btrim(coalesce(p_reason, ''));
  reversal_id uuid;
  reopened boolean := false;
begin
  -- Same manager check as the voucher / journal reversal functions.
  perform public.assert_voucher_actor(p_company, p_actor);
  if p_statement_line_id is null then raise exception 'reversal_details'; end if;
  if length(reason_value) < 5 or length(reason_value) > 500 then raise exception 'reversal_reason_required'; end if;

  select * into tag from public.historical_bank_credit_classifications
    where company_id = p_company and statement_line_id = p_statement_line_id for update;
  if not found then raise exception 'reversal_tag_missing'; end if;
  if exists (select 1 from public.historical_bank_credit_classification_reversals where classification_id = tag.id) then
    raise exception 'reversal_already_reversed';
  end if;

  perform public.assert_voucher_period_open(p_company, tag.original_bank_date);
  perform public.assert_voucher_period_open(p_company, tag.classification_date);

  select * into line from public.bank_statement_lines where id = tag.statement_line_id for update;
  if not found or line.amount <> tag.amount then raise exception 'reversal_line_changed'; end if;
  if exists (select 1 from public.bank_reconciliation_matches where statement_line_id = line.id) then
    raise exception 'reversal_line_has_matches';
  end if;
  select * into statement_row from public.bank_statement_imports where id = line.statement_import_id for update;
  if not found or statement_row.company_id is distinct from p_company or statement_row.status = 'void' then
    raise exception 'reversal_statement';
  end if;

  reopened := statement_row.status = 'reconciled' and coalesce(p_reopen_statement, false);

  insert into public.historical_bank_credit_classification_reversals (
    company_id, classification_id, statement_line_id, bank_account_id, account_id, amount, original_bank_date,
    classification_date, reference_number, description, reason, reversed_by, previous_line_status,
    previous_statement_status, statement_reopened, source_snapshot
  ) values (
    p_company, tag.id, tag.statement_line_id, tag.bank_account_id, tag.account_id, tag.amount, tag.original_bank_date,
    tag.classification_date, tag.reference_number, tag.description, reason_value, p_actor, line.status,
    statement_row.status, reopened, to_jsonb(tag)
  ) returning id into reversal_id;

  -- A closed statement is re-opened so the line can be matched; it is closed again with the normal Finish button.
  if reopened then
    update public.bank_statement_imports
      set status = 'in_progress', reconciled_by = null, reconciled_at = null, updated_at = now()
      where id = statement_row.id;
  end if;

  -- The tag is no longer active, so the line lock no longer applies to this one row.
  update public.bank_statement_lines set status = 'unmatched', updated_at = now() where id = line.id;

  insert into public.accounting_audit_logs (company_id, entity_type, entity_id, action, before_data, after_data, reason, performed_by)
  values (
    p_company, 'historical_bank_credit_classification', tag.id, 'tag_reversed', to_jsonb(tag),
    jsonb_build_object(
      'reversal_id', reversal_id, 'statement_line_id', line.id, 'amount', tag.amount,
      'old_account_id', tag.account_id, 'line_status', 'unmatched', 'previous_line_status', line.status,
      'statement_id', statement_row.id, 'statement_status_before', statement_row.status, 'statement_reopened', reopened
    ),
    reason_value, p_actor
  );

  return jsonb_build_object(
    'reversal_id', reversal_id, 'classification_id', tag.id, 'statement_line_id', line.id, 'amount', tag.amount,
    'old_account_id', tag.account_id, 'statement_id', statement_row.id, 'statement_reopened', reopened,
    'line_status', 'unmatched'
  );
end $$;

revoke all on function public.reverse_historical_bank_credit_classification(uuid, uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.reverse_historical_bank_credit_classification(uuid, uuid, uuid, text, boolean) to service_role;
