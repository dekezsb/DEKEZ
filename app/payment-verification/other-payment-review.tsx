"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { OTHER_PAYMENT_COLLECT_METHOD } from "@/lib/payments/other-payment";
import {
  bankReferenceRequired,
  usableBankReference,
} from "@/lib/payments/verification-row";
import {
  convertOtherPaymentToRent,
  listRentBillsForOtherPayment,
  reviewOtherPaymentInline,
  type OtherPaymentRentBillOption,
} from "./other-payment-actions";

export type OtherPaymentReviewProps = {
  submissionId: string;
  status: string;
  tenantName: string;
  propertyName: string;
  roomName: string;
  amountSubmitted: string;
  amountSubmittedValue?: number;
  typeLabel: string;
  paymentMethod: string;
  referenceNumber: string;
  rejectionReason?: string | null;
  errorMessages: Record<string, string>;
  onReferenceMissing?: () => void;
  /**
   * request: a no-slip tenant request (lost key, electricity...). Done / Cancel
   * only, never "This is monthly rent".
   */
  variant?: "other" | "unlinked-rent" | "request";
};

/**
 * Verify / Reject for an "other payment" slip. Verifying posts one payment of
 * that type. It never changes a rent invoice (see other-payment-actions.ts).
 */
export function OtherPaymentReview({
  submissionId,
  status,
  tenantName,
  propertyName,
  roomName,
  amountSubmitted,
  amountSubmittedValue,
  typeLabel,
  paymentMethod,
  referenceNumber,
  rejectionReason,
  errorMessages,
  onReferenceMissing,
  variant = "other",
}: OtherPaymentReviewProps) {
  const [mode, setMode] = useState<"" | "verify" | "reject" | "rent">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rentBills, setRentBills] = useState<OtherPaymentRentBillOption[] | null>(null);
  const [rentBillId, setRentBillId] = useState("");
  const router = useRouter();
  const collectOnSite = paymentMethod === OTHER_PAYMENT_COLLECT_METHOD;
  const needsCollectedAmount = !(Number(amountSubmittedValue ?? 0) > 0);

  async function openRentPicker() {
    setError("");
    setMode("rent");
    setRentBills(null);
    setRentBillId("");
    try {
      const result = await listRentBillsForOtherPayment(submissionId);
      if (result.error) {
        setError(errorMessages[result.error] ?? "Could not load this tenant's rent invoices.");
        setRentBills([]);
        return;
      }
      setRentBills(result.bills);
      setRentBillId(result.bills.find((bill) => bill.suggested)?.id ?? "");
    } catch {
      setError("Could not load this tenant's rent invoices. Refresh and try again.");
      setRentBills([]);
    }
  }

  async function submit(form: FormData) {
    setBusy(true);
    setError("");
    try {
      const result =
        form.get("decision") === "to_rent"
          ? await convertOtherPaymentToRent(form)
          : await reviewOtherPaymentInline(form);
      if (result.error) {
        setError(
          errorMessages[result.error] ??
            "Could not update this payment. Refresh and check it before trying again.",
        );
      } else {
        setMode("");
        router.refresh();
      }
    } catch {
      setError("Could not confirm the result. Refresh to check this slip before retrying.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3" data-other-payment-review>
      {status === "rejected" ? (
        <p className="text-xs leading-5 text-red-600">
          {rejectionReason ?? "Payment proof rejected."}
        </p>
      ) : null}
      <div className="grid gap-2">
        {variant !== "unlinked-rent" ? (
        <Button
          size="sm"
          type="button"
          onClick={() => {
            if (
              bankReferenceRequired(paymentMethod) &&
              !usableBankReference(referenceNumber)
            ) {
              onReferenceMissing?.();
              return;
            }
            setError("");
            setMode("verify");
          }}
        >
          {variant === "request" ? "Done (fee collected)" : "Verify"}
        </Button>
        ) : null}
        {variant !== "request" ? (
        <Button
          size="sm"
          type="button"
          variant={variant === "unlinked-rent" ? "default" : "outline"}
          onClick={() => void openRentPicker()}
        >
          {variant === "unlinked-rent" ? "Link to rent invoice" : "This is monthly rent"}
        </Button>
        ) : null}
        {variant !== "unlinked-rent" && status !== "rejected" ? (
          <Button
            className="border-red-200 text-red-700 hover:bg-red-50"
            size="sm"
            type="button"
            variant="outline"
            onClick={() => {
              setError("");
              setMode("reject");
            }}
          >
            {variant === "request" ? "Cancel request" : "Reject"}
          </Button>
        ) : null}
      </div>

      {mode === "verify" ? (
        <div className="mt-3 w-[min(32rem,80vw)] rounded-lg border bg-white p-4">
          <h2 className="text-base font-semibold text-gray-950">
            {collectOnSite
              ? "Confirm the team has collected this fee on site?"
              : "Confirm this other payment has been received?"}
          </h2>
          <div className="mt-3 grid gap-2 text-sm text-gray-600 sm:grid-cols-2">
            <p>Tenant: <span className="font-medium text-gray-950">{tenantName}</span></p>
            <p>Room: <span className="font-medium text-gray-950">{propertyName} / {roomName}</span></p>
            <p>Type: <span className="font-medium text-gray-950">{typeLabel}</span></p>
            <p>Amount: <span className="font-medium text-gray-950">{amountSubmitted}</span></p>
            {collectOnSite ? (
              <p className="sm:col-span-2">Collection: <span className="font-medium text-gray-950">On site — no bank slip</span></p>
            ) : (
              <p className="sm:col-span-2">Bank code: <span className="font-medium text-gray-950">{referenceNumber || "-"}</span></p>
            )}
          </div>
          <p className="mt-3 rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-900">
            {collectOnSite
              ? "This is a tenant request, not a bank-slip payment. Confirm only after the maintenance team has attended and collected the fee. It does not pay any monthly rent invoice."
              : "This is recorded as a separate payment. It does not pay or change any monthly rent invoice. If this slip is really rent, press Cancel and use &quot;This is monthly rent&quot;."}
          </p>
          <form action={submit} className="mt-4 space-y-3">
            <input name="submissionId" type="hidden" value={submissionId} />
            <input name="decision" type="hidden" value="verified" />
            <input name="bankReference" type="hidden" value={referenceNumber} />
            {needsCollectedAmount ? (
              <label className="block">
                <span className="text-sm font-medium text-gray-800">Amount collected (RM)</span>
                <input
                  className="mt-2 h-10 w-full rounded-md border border-[#d7dde5] bg-white px-3 text-sm"
                  inputMode="decimal"
                  min="0.01"
                  name="amountCollected"
                  required
                  step="0.01"
                  type="number"
                />
              </label>
            ) : null}
            {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button disabled={busy} type="button" variant="outline" onClick={() => setMode("")}>{variant === "request" ? "Back" : "Cancel"}</Button>
              <Button disabled={busy} type="submit">
                {busy ? <><Loader2 className="h-4 w-4 animate-spin" />Verifying…</> : collectOnSite ? "Confirm fee collected" : "Confirm payment received"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {mode === "rent" ? (
        <div className="mt-3 w-[min(32rem,80vw)] rounded-lg border bg-white p-4">
          <h2 className="text-base font-semibold text-gray-950">
            {variant === "unlinked-rent" ? "Link this slip to a rent invoice?" : "Change this slip to monthly rent?"}
          </h2>
          <p className="mt-2 text-sm text-gray-600">
            {tenantName}, {propertyName} / {roomName}, {amountSubmitted}. Choose the rent
            invoice this slip pays. The slip moves to that invoice and goes back to Awaiting.
            Nothing is recorded or verified yet: after this, press Verify on the rent row.
            The change is saved in the audit log.
          </p>
          <form action={submit} className="mt-4 space-y-3">
            <input name="submissionId" type="hidden" value={submissionId} />
            <input name="decision" type="hidden" value="to_rent" />
            {rentBills === null ? (
              <p className="text-sm text-gray-600">Loading rent invoices…</p>
            ) : rentBills.length ? (
              <label className="block">
                <span className="text-sm font-medium text-gray-800">Rent invoice</span>
                <select
                  className="mt-2 h-10 w-full rounded-md border border-[#d7dde5] bg-white px-3 text-sm"
                  name="rentBillId"
                  onChange={(event) => setRentBillId(event.target.value)}
                  required
                  value={rentBillId}
                >
                  <option value="">Choose invoice…</option>
                  {rentBills.map((bill) => (
                    <option disabled={bill.pending} key={bill.id} value={bill.id}>
                      {bill.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button disabled={busy} type="button" variant="outline" onClick={() => setMode("")}>{variant === "request" ? "Back" : "Cancel"}</Button>
              <Button disabled={busy || !rentBillId} type="submit">{busy ? "Saving…" : variant === "unlinked-rent" ? "Link to invoice" : "Change to monthly rent"}</Button>
            </div>
          </form>
        </div>
      ) : null}

      {mode === "reject" ? (
        <div className="mt-3 w-[min(32rem,80vw)] rounded-lg border bg-white p-4">
          <h2 className="text-base font-semibold text-gray-950">{variant === "request" ? "Cancel this tenant request" : "Reject this other payment"}</h2>
          <form action={submit} className="mt-3 space-y-3">
            <input name="submissionId" type="hidden" value={submissionId} />
            <input name="decision" type="hidden" value="rejected" />
            <label className="block">
              <span className="text-sm font-medium text-gray-800">Reason (the tenant can see this)</span>
              <textarea className="mt-2 min-h-20 w-full rounded-md border border-[#d7dde5] px-3 py-2 text-sm" name="notes" required />
            </label>
            {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button disabled={busy} type="button" variant="outline" onClick={() => setMode("")}>{variant === "request" ? "Back" : "Cancel"}</Button>
              <Button className="bg-red-600 text-white hover:bg-red-700" disabled={busy} type="submit">
                {busy ? "Saving…" : variant === "request" ? "Cancel request" : "Reject payment"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
