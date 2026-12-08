// Rules for turning one uploaded rent slip into payment_submissions rows.
// Pure functions so the duplicate and split rules are unit tested.
//
// Owner rules (8 Dec 2026):
// - Block a slip ONLY when the same bill already has a slip waiting for
//   verification, or the bill is already fully paid / closed.
// - Never block the same slip file (or bank reference) on different bills:
//   one transfer can pay two months (Putatan R7) or two rooms (Putatan R2+R3).

export type SlipBill = {
  id: string;
  amount: number | string | null;
  paid_amount: number | string | null;
  status: string | null;
  removed_at?: string | null;
};

export type SlipSubmissionRow = {
  rent_bill_id: string | null;
  verification_status: string | null;
};

export type SlipBillState = "ok" | "pending" | "closed";

const CLOSED_STATUSES = ["paid", "cancelled", "waived", "draft"];

export function billOutstanding(bill: Pick<SlipBill, "amount" | "paid_amount">) {
  return Math.max(Number(bill.amount ?? 0) - Number(bill.paid_amount ?? 0), 0);
}

/**
 * pending: a slip for this bill is already waiting for verification.
 * closed:  nothing left to pay (paid, cancelled, waived, removed, or zero due).
 * A verified slip that only paid part of the bill does NOT block: the tenant
 * must be able to send a slip for the balance.
 */
export function slipBillState(bill: SlipBill, submissions: SlipSubmissionRow[]): SlipBillState {
  const pending = submissions.some(
    (row) => row.rent_bill_id === bill.id && row.verification_status === "pending_verification",
  );
  if (pending) return "pending";
  if (bill.removed_at) return "closed";
  if (CLOSED_STATUSES.includes(String(bill.status))) return "closed";
  if (billOutstanding(bill) <= 0.005) return "closed";
  return "ok";
}

const cents = (value: number) => Math.round(value * 100) / 100;

/**
 * Splits the amount on one slip across the ticked bills, oldest first. Each
 * bill gets up to its outstanding; the last bill takes whatever is left
 * (an overpayment stays visible to admin as an extra, as before).
 * Returns null when the amount does not reach every ticked bill.
 */
export function splitSlipAmount(
  total: number,
  bills: Array<{ id: string; outstanding: number }>,
): Array<{ billId: string; amount: number }> | null {
  if (!bills.length || !Number.isFinite(total) || total <= 0) return null;
  if (bills.length === 1) return [{ billId: bills[0].id, amount: cents(total) }];
  let remaining = cents(total);
  const result: Array<{ billId: string; amount: number }> = [];
  bills.forEach((bill, index) => {
    const last = index === bills.length - 1;
    const share = last ? remaining : cents(Math.min(Math.max(bill.outstanding, 0), remaining));
    result.push({ billId: bill.id, amount: cents(share) });
    remaining = cents(remaining - share);
  });
  return result.every((row) => row.amount > 0.005) ? result : null;
}

/** Unique bill ids from the form, keeping the tenant's order, max 12. */
export function selectedBillIds(values: Array<FormDataEntryValue | string | null | undefined>) {
  const ids: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    for (const part of value.split(",")) {
      const id = part.trim();
      if (id && /^[a-zA-Z0-9-]{1,64}$/.test(id) && !ids.includes(id)) ids.push(id);
    }
  }
  return ids.slice(0, 12);
}

export const slipMessages = {
  duplicate:
    "Slip untuk bil ini sudah dihantar dan sedang disemak. Tidak perlu upload lagi. (This bill's slip was already sent and is being checked.)",
  closed:
    "Bil ini sudah dibayar atau ditutup. Tidak perlu upload slip lagi. (This bill is already paid or closed.)",
  amountShort:
    "Jumlah bayaran tidak cukup untuk semua bil yang dipilih. Semak jumlah, atau pilih bil yang kurang. (The amount does not cover every ticked bill.)",
  failed:
    "Maaf, slip tidak dapat dihantar sekarang. Sila cuba sekali lagi, atau hantar slip melalui WhatsApp 016-8173911. (Sorry, the slip could not be sent. Try again or WhatsApp it to 016-8173911.)",
  fileUnreadable:
    "Fail ini tidak dapat dibaca. Sila ambil screenshot slip dan upload screenshot itu, atau hantar slip melalui WhatsApp 016-8173911.",
  fileTooLarge:
    "Fail ini lebih besar daripada 10 MB. Sila ambil screenshot slip dan upload screenshot itu, atau hantar slip melalui WhatsApp 016-8173911.",
} as const;
