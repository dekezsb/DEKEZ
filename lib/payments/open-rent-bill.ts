import { isTenantInvoiceVisible } from "@/lib/billing/tenant-invoice-visibility";

/**
 * Open monthly-rent invoices a tenant payment can be attached to.
 * issued_at / due_date in the future must not hide an unpaid bill:
 * tenants often bank in before the invoice's official issue date.
 */
export const OPEN_RENT_BILL_STATUSES = ["unpaid", "partially_paid"] as const;

export type OpenRentBillCandidate = {
  id: string;
  bill_month: string;
  due_date?: string | null;
  issued_at?: string | null;
  invoice_number?: string | null;
  amount: number | string;
  paid_amount: number | string;
  status: string;
  tenant_facing?: boolean | null;
  removed_at?: string | null;
};

export function isOpenRentBillForPayment(bill: OpenRentBillCandidate) {
  if (bill.removed_at) return false;
  if (bill.tenant_facing === false) return false;
  if (
    !OPEN_RENT_BILL_STATUSES.includes(
      String(bill.status) as (typeof OPEN_RENT_BILL_STATUSES)[number],
    )
  ) {
    return false;
  }
  return Number(bill.amount ?? 0) - Number(bill.paid_amount ?? 0) > 0.005;
}

export function pickOldestOpenRentBill<T extends OpenRentBillCandidate>(
  bills: T[],
) {
  const open = bills.filter(isOpenRentBillForPayment).slice().sort((left, right) => {
    const month = String(left.bill_month ?? "").localeCompare(
      String(right.bill_month ?? ""),
    );
    if (month !== 0) return month;
    const due = String(left.due_date ?? "").localeCompare(String(right.due_date ?? ""));
    if (due !== 0) return due;
    return String(left.invoice_number ?? left.id).localeCompare(
      String(right.invoice_number ?? right.id),
    );
  });
  return open[0] ?? null;
}

/** Tenants may open or print an unpaid/partial invoice even before the 7-day window. */
export function tenantCanAccessOwnInvoice(invoice: {
  dueDate: string;
  status?: string;
  amount?: number;
  paidAmount?: number;
  outstanding?: number;
  removedAt?: string | null;
}) {
  if (invoice.removedAt) return false;
  if (isTenantInvoiceVisible(invoice.dueDate)) return true;
  const paid = invoice.paidAmount ?? 0;
  const amount = invoice.amount ?? (invoice.outstanding ?? 0) + paid;
  return isOpenRentBillForPayment({
    id: "invoice",
    bill_month: "",
    amount,
    paid_amount: paid,
    status: invoice.status ?? "",
    tenant_facing: true,
    removed_at: invoice.removedAt ?? null,
  });
}
