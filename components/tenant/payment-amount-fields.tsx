"use client";

import { useState } from "react";
import {
  allocatePaymentPurpose,
  paymentPurposeTotal,
  type PaymentPurpose,
} from "@/lib/payments/payment-purpose";

type PaymentBillOption = {
  id: string;
  label: string;
  invoiceDate: string;
  dueDate: string;
  propertyName: string;
  roomName: string;
  rentOutstanding: number;
  depositOutstanding: number;
};

type PaymentTenancyOption = {
  id: string;
  label: string;
};

type PaymentAmountFieldsProps = {
  bills: PaymentBillOption[];
  /** When there is no open rent invoice, the tenant still uploads against a room. */
  tenancies?: PaymentTenancyOption[];
};

const moneyFormatter = new Intl.NumberFormat("en-MY", {
  style: "currency",
  currency: "MYR",
});

export function PaymentAmountFields({ bills, tenancies = [] }: PaymentAmountFieldsProps) {
  const oldest = bills[0] ?? null;
  // Several bills can be ticked: one slip that pays two months or two rooms
  // creates one submission per bill (oldest first).
  const [billIds, setBillIds] = useState<string[]>(oldest ? [oldest.id] : []);
  const [amount, setAmount] = useState(
    oldest && oldest.rentOutstanding > 0.005
      ? oldest.rentOutstanding.toFixed(2)
      : "",
  );
  const paymentPurpose: PaymentPurpose = "monthly_rent";
  const [tenancyId, setTenancyId] = useState(
    tenancies.length === 1 ? tenancies[0].id : "",
  );
  const selectedBills = bills.filter((bill) => billIds.includes(bill.id));
  const selectedBill = selectedBills.length === 1 ? selectedBills[0] : null;
  const numericAmount = Number(amount);
  const submittedAmount =
    Number.isFinite(numericAmount) && numericAmount > 0 ? numericAmount : 0;
  const selectedOutstanding = selectedBills.reduce(
    (total, bill) =>
      total +
      paymentPurposeTotal(
        paymentPurpose,
        bill.rentOutstanding,
        bill.depositOutstanding,
      ),
    0,
  );
  const remaining = selectedBills.length
    ? Math.max(selectedOutstanding - submittedAmount, 0)
    : 0;
  const allocation = selectedBill
    ? allocatePaymentPurpose({
        purpose: paymentPurpose,
        amount: submittedAmount,
        rentOutstanding: selectedBill.rentOutstanding,
        depositOutstanding: selectedBill.depositOutstanding,
      })
    : { rent: 0, deposit: 0, extra: 0 };
  const multiShort =
    selectedBills.length > 1 &&
    submittedAmount > 0 &&
    submittedAmount + 0.005 <
      selectedBills
        .slice(0, -1)
        .reduce((total, bill) => total + bill.rentOutstanding, 0) + 0.01;

  function toggleBill(billId: string, checked: boolean) {
    const next = checked
      ? bills.filter((bill) => bill.id === billId || billIds.includes(bill.id)).map((bill) => bill.id)
      : billIds.filter((id) => id !== billId);
    setBillIds(next);
    const total = bills
      .filter((bill) => next.includes(bill.id))
      .reduce((sum, bill) => sum + Math.max(bill.rentOutstanding, 0), 0);
    setAmount(total > 0.005 ? total.toFixed(2) : "");
  }

  return (
    <div className="space-y-5">
      <fieldset className="block">
        <legend className="text-sm font-semibold text-gray-800">
          Bil mana yang dibayar? <span className="font-normal text-gray-600">(What are you paying?)</span>
        </legend>
        {bills.length ? (
          <div className="mt-2 space-y-2">
            {bills.map((bill, index) => (
              <label
                className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-md border px-3 py-3 text-sm ${
                  billIds.includes(bill.id)
                    ? "border-[#b8892c] bg-[#fbf6e9]"
                    : "border-[#cfd8e5] bg-white"
                }`}
                key={bill.id}
              >
                <input
                  checked={billIds.includes(bill.id)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[#b8892c]"
                  name="rentBillIds"
                  onChange={(event) => toggleBill(bill.id, event.target.checked)}
                  ref={(element) => {
                    if (element && index === 0) {
                      element.setCustomValidity(
                        billIds.length ? "" : "Sila pilih sekurang-kurangnya satu bil. (Tick at least one bill.)",
                      );
                    }
                  }}
                  type="checkbox"
                  value={bill.id}
                />
                <span className="min-w-0">
                  <span className="block font-semibold text-gray-950">
                    {bill.propertyName} / {bill.roomName}
                  </span>
                  <span className="block text-gray-700">
                    Invois {bill.invoiceDate} · Due {bill.dueDate} ·{" "}
                    {moneyFormatter.format(bill.rentOutstanding)}
                  </span>
                </span>
              </label>
            ))}
            {bills.length > 1 ? (
              <p className="text-xs text-gray-600">
                Satu slip untuk dua bulan atau dua bilik? Tandakan semua bil yang dibayar.
                (One slip for two months or two rooms? Tick every bill it pays.)
              </p>
            ) : null}
          </div>
        ) : (
          <span className="mt-2 block rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
            Tiada bil sewa untuk dipilih sekarang. Upload slip anda juga — Management
            akan sambungkan ke invois. (No rent bill to choose right now. Upload your slip
            anyway — Management will attach it to the invoice.)
          </span>
        )}
        <input name="paymentPurpose" type="hidden" value="monthly_rent" />
      </fieldset>

      {!bills.length && tenancies.length > 1 ? (
        <label className="block">
          <span className="text-sm font-semibold text-gray-800">Room</span>
          <select
            className="mt-2 h-12 w-full rounded-md border border-[#cfd8e5] bg-white px-3 text-base"
            name="tenancyId"
            onChange={(event) => setTenancyId(event.target.value)}
            required
            value={tenancyId}
          >
            <option value="">Choose your room</option>
            {tenancies.map((tenancy) => (
              <option key={tenancy.id} value={tenancy.id}>
                {tenancy.label}
              </option>
            ))}
          </select>
        </label>
      ) : !bills.length && tenancies.length === 1 ? (
        <input name="tenancyId" type="hidden" value={tenancies[0].id} />
      ) : null}

      {selectedBill ? (
        <div className="grid gap-3 rounded-md border border-[#d7dee8] bg-white p-4 text-sm sm:grid-cols-2">
          <div className="sm:col-span-2">
            <p className="text-gray-600">Selected invoice</p>
            <p className="mt-1 font-semibold text-gray-950">
              {selectedBill.propertyName} / {selectedBill.roomName}
            </p>
          </div>
          <div>
            <p className="text-gray-600">Invoice date</p>
            <p className="mt-1 font-semibold text-gray-950">
              {selectedBill.invoiceDate}
            </p>
          </div>
          <div>
            <p className="text-gray-600">Due date</p>
            <p className="mt-1 font-semibold text-red-700">
              {selectedBill.dueDate}
            </p>
          </div>
        </div>
      ) : null}

      <label className="block">
        <span className="text-sm font-semibold text-gray-800">
          Amount paid (RM)
        </span>
        <input
          className="mt-2 h-12 w-full rounded-md border border-[#cfd8e5] px-3 text-base"
          min="0.01"
          name="amount"
          onChange={(event) => setAmount(event.target.value)}
          placeholder="0.00"
          required
          step="0.01"
          type="number"
          value={amount}
        />
      </label>

      {selectedBills.length > 1 ? (
        <div
          aria-live="polite"
          className="grid gap-2 rounded-md border border-[#eadcb9] bg-[#fbf8f1] p-4 text-sm"
        >
          <p className="text-gray-700">
            {selectedBills.length} bil dipilih · Jumlah tertunggak{" "}
            <strong className="text-red-700">{moneyFormatter.format(selectedOutstanding)}</strong>
          </p>
          <p className="text-gray-700">
            Bayaran dibahagi ikut bil paling lama dahulu. (The amount is split oldest bill first.)
          </p>
          {multiShort ? (
            <p className="font-medium text-amber-800">
              Jumlah ini tidak cukup untuk semua bil yang dipilih. Buang tanda pada bil yang belum dibayar.
            </p>
          ) : null}
        </div>
      ) : null}

      {selectedBill ? (
        <div
          aria-live="polite"
          className="grid gap-3 rounded-md border border-[#eadcb9] bg-[#fbf8f1] p-4 text-sm sm:grid-cols-2"
        >
          <div>
            <p className="text-gray-600">Current outstanding</p>
            <p className="mt-1 font-semibold text-red-700">
              {moneyFormatter.format(selectedOutstanding)}
            </p>
          </div>
          <div>
            <p className="text-gray-600">Remaining after verification</p>
            <p
              className={`mt-1 font-semibold ${
                remaining > 0.005 ? "text-amber-700" : "text-emerald-700"
              }`}
            >
              {moneyFormatter.format(remaining)}
            </p>
          </div>
          {remaining > 0.005 ? (
            <p className="sm:col-span-2">
              Partial payment accepted. The remaining balance stays open until
              it is fully paid.
            </p>
          ) : null}
          <p className="sm:col-span-2 text-gray-700">
            Rent: {moneyFormatter.format(allocation.rent)} · Deposit: {moneyFormatter.format(allocation.deposit)}
          </p>
          {allocation.extra > 0.005 ? (
            <p className="sm:col-span-2 font-medium text-amber-800">
              Extra amount submitted: {moneyFormatter.format(allocation.extra)}.
              Admin will confirm its purpose before verification and add it to
              this invoice.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
