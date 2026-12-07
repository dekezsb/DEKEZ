-- New rental invoices must use DINV<YY><MM>-<NNN>, resetting monthly.
-- Existing invoice numbers are not rewritten (UPDATE still freezes the
-- stored number). If an INSERT supplies the old DINV-YYYY-NNNN style,
-- replace it with the next new-style number for that bill month.

create or replace function public.set_rental_invoice_metadata()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.invoice_number := old.invoice_number;
    new.invoice_date := old.invoice_date;
    new.issued_at := old.issued_at;
    new.retain_until := greatest(old.retain_until, new.retain_until);
    return new;
  end if;

  if new.invoice_number is null
    or btrim(new.invoice_number) = ''
    or new.invoice_number ~ '^DINV-[0-9]{4}-[0-9]+$'
  then
    new.invoice_number := public.next_document_number('DINV', new.bill_month::date);
  end if;

  new.invoice_date := coalesce(new.invoice_date, new.due_date, new.bill_month);
  new.issued_at := (
    new.invoice_date::timestamp at time zone 'Asia/Kuala_Lumpur'
  );
  new.retain_until := coalesce(
    new.retain_until,
    (new.invoice_date + interval '7 years')::date
  );
  return new;
end;
$$;
