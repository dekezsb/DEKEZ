"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Paperclip, Zap } from "lucide-react";
import { Link } from "@/components/app-link";
import { Button } from "@/components/ui/button";
import {
  OTHER_PAYMENT_METHODS,
  OTHER_PAYMENT_TYPES,
  malaysiaToday,
  type OtherPaymentType,
} from "@/lib/payments/other-payment";
import { prepareSlipForUpload } from "@/lib/payments/slip-upload";
import type { OtherPaymentResult } from "@/app/other-payments/actions";

export type OtherPaymentTenancyOption = {
  id: string;
  label: string;
  /** True when the room already has the smart-meter top-up box. */
  hasMeterTopUp?: boolean;
};

type Props = {
  mode: "tenant" | "staff";
  tenancies: OtherPaymentTenancyOption[];
  action: (formData: FormData) => Promise<OtherPaymentResult>;
};

const fieldClass =
  "mt-2 h-12 w-full rounded-md border border-[#cfd8e5] bg-white px-3 text-base";

/**
 * Staff: slip + amount form for recording an other payment on a tenant's behalf.
 * Tenant: request buttons only (lost key, electricity, deposit, other). No slip
 * and no amount typed by the tenant. The known lost-key fee is RM50, collected
 * on site when the maintenance team attends.
 */
export function OtherPaymentForm({ mode, tenancies, action }: Props) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [key, setKey] = useState("");
  const [type, setType] = useState<OtherPaymentType | "">("");
  const [tenancyId, setTenancyId] = useState(
    tenancies.length === 1 ? tenancies[0].id : "",
  );
  const [search, setSearch] = useState("");
  const [today, setToday] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<OtherPaymentResult | null>(null);
  const [fileName, setFileName] = useState("");

  useEffect(() => {
    setKey(crypto.randomUUID());
    setToday(malaysiaToday());
  }, []);

  const selectedType = OTHER_PAYMENT_TYPES.find((item) => item.value === type);
  const selectedTenancy = tenancies.find((item) => item.id === tenancyId);
  const useMeterBox =
    mode === "tenant" && type === "top_up" && Boolean(selectedTenancy?.hasMeterTopUp);
  const visibleTenancies = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return needle
      ? tenancies.filter((item) => item.label.toLowerCase().includes(needle))
      : tenancies;
  }, [search, tenancies]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || useMeterBox) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    const picked = formData.get("receipt");
    if (!(picked instanceof File) || picked.size === 0) {
      setResult({ ok: false, message: "Attach the payment slip first." });
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      formData.set("receipt", await prepareSlipForUpload(picked));
      formData.set("submissionKey", key);
      const outcome = await action(formData);
      setResult(outcome);
      if (outcome.ok) {
        form.reset();
        setFileName("");
        setType("");
        setTenancyId(tenancies.length === 1 ? tenancies[0].id : "");
        setKey(crypto.randomUUID());
        router.refresh();
      }
    } catch (error) {
      setResult({
        ok: false,
        message:
          error instanceof Error && error.message
            ? error.message
            : "Something went wrong. Your entries are kept — please try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function submitRequest(formData: FormData) {
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      formData.set("submissionKey", key);
      const outcome = await action(formData);
      setResult(outcome);
      if (outcome.ok) {
        setKey(crypto.randomUUID());
        router.refresh();
      }
    } catch (error) {
      setResult({
        ok: false,
        message:
          error instanceof Error && error.message
            ? error.message
            : "Something went wrong. Please try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  const hasMeterTopUp = Boolean(selectedTenancy?.hasMeterTopUp);
  const needsRoomPicker = tenancies.length > 1;

  if (mode === "tenant") {
    return (
      <div className="space-y-4">
        {result?.ok ? (
          <div
            className="flex items-start gap-3 rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800"
            role="status"
          >
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
            {result.message}
          </div>
        ) : null}
        {result && !result.ok ? (
          <p
            className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
            role="alert"
          >
            {result.message}
          </p>
        ) : null}

        {needsRoomPicker ? (
          <label className="block">
            <span className="text-sm font-semibold text-gray-800">
              Which room? <span className="font-normal text-gray-500">(Bilik mana?)</span>
            </span>
            <select
              className={fieldClass}
              onChange={(event) => setTenancyId(event.target.value)}
              required
              value={tenancyId}
            >
              <option value="">Choose… (Pilih…)</option>
              {tenancies.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {!tenancyId && needsRoomPicker ? (
          <p className="text-sm text-gray-600">
            Choose a room first, then press the button for what you need.
            <span className="block">Pilih bilik dahulu, kemudian tekan butang.</span>
          </p>
        ) : hasMeterTopUp ? (
          <div className="flex items-start gap-3 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <Zap className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-semibold">Your room has a smart electricity meter.</p>
              <p className="mt-1">
                For electricity top-up, use the Electricity Top-Up box above on this page.
                That credits the meter after the slip is checked. Other requests below
                do not need a slip.
              </p>
              <Button asChild className="mt-3" size="sm" variant="outline">
                <Link href="/dashboard/requests#electricity-top-up">Open Electricity Top-Up</Link>
              </Button>
            </div>
          </div>
        ) : null}

        {tenancyId ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <RequestButton
              action={submitRequest}
              busy={busy}
              feeLabel="RM50"
              hint="Press this button. Our team will come, open the door and collect RM50. Do not upload a bank slip here."
              hintMs="Tekan butang ini. Pasukan kami akan datang, buka pintu dan kutip RM50. Jangan muat naik slip di sini."
              confirmMs="Hantar permintaan kunci hilang? Pasukan penyelenggaraan akan datang dan kutip RM50."
              confirmEn="Send a lost key request? The maintenance team will come and collect RM50."
              label="Lost key"
              labelMs="Kunci hilang"
              paymentType="key_replacement"
              tenancyId={tenancyId}
            />
            {hasMeterTopUp ? null : (
              <RequestButton
                action={submitRequest}
                busy={busy}
                feeLabel="Collect on site"
                hint="Press this button to request an electricity top-up. Our team will follow up. Do not upload a bank slip here."
                hintMs="Tekan butang ini untuk minta tambah elektrik. Pasukan kami akan uruskan. Jangan muat naik slip di sini."
                confirmMs="Hantar permintaan tambah elektrik? Pasukan kami akan datang dan kutip bayaran."
                confirmEn="Send an electricity top-up request? Our team will come and collect the payment."
                label="Electricity top-up"
                labelMs="Tambah elektrik"
                paymentType="top_up"
                tenancyId={tenancyId}
              />
            )}
            <RequestButton
              action={submitRequest}
              busy={busy}
              feeLabel="Collect on site"
              hint="Press this button if you still need to pay a deposit balance. Our team will confirm the amount."
              hintMs="Tekan butang ini jika anda masih perlu bayar baki deposit. Pasukan kami akan sahkan jumlahnya."
              confirmMs="Hantar permintaan baki deposit? Pasukan kami akan sahkan jumlahnya."
              confirmEn="Send a deposit balance request? Our team will confirm the amount."
              label="Deposit balance"
              labelMs="Baki deposit"
              paymentType="deposit"
              tenancyId={tenancyId}
            />
            <OtherRequestButton
              action={submitRequest}
              busy={busy}
              tenancyId={tenancyId}
            />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <form className="space-y-5" onSubmit={submit} ref={formRef}>
      {result?.ok ? (
        <div
          className="flex items-start gap-3 rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800"
          role="status"
        >
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          {result.message}
        </div>
      ) : null}
      {result && !result.ok ? (
        <p
          className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
          role="alert"
        >
          {result.message}
        </p>
      ) : null}

      {mode === "staff" || tenancies.length > 1 ? (
        <label className="block">
          <span className="text-sm font-semibold text-gray-800">
            {mode === "staff" ? "Tenant and room" : "Which room is this for?"}
          </span>
          {mode === "staff" ? (
            <input
              aria-label="Search tenant or room"
              className="mt-2 h-10 w-full rounded-md border border-[#cfd8e5] bg-white px-3 text-sm"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Type a name or room to search"
              type="search"
              value={search}
            />
          ) : null}
          <select
            className={fieldClass}
            name="tenancyId"
            onChange={(event) => setTenancyId(event.target.value)}
            required
            value={tenancyId}
          >
            <option value="">Choose…</option>
            {visibleTenancies.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <input name="tenancyId" type="hidden" value={tenancyId} />
      )}

      <label className="block">
        <span className="text-sm font-semibold text-gray-800">
          What is this payment for? <span className="font-normal text-gray-500">(Bayaran untuk apa?)</span>
        </span>
        <select
          className={fieldClass}
          name="paymentType"
          onChange={(event) => setType(event.target.value as OtherPaymentType | "")}
          required
          value={type}
        >
          <option value="">Choose… (Pilih…)</option>
          {OTHER_PAYMENT_TYPES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label} — {item.shortLabel}
            </option>
          ))}
        </select>
        {selectedType ? (
          <span className="mt-2 block text-sm text-gray-600">{selectedType.hint}</span>
        ) : null}
        <span className="mt-2 block rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
          Paying monthly rent? Do not use this form. Use "Make a Payment" on your Home page.
          <span className="block font-normal">Bayar sewa bulanan? Jangan guna borang ini. Guna "Make a Payment" di halaman Utama.</span>
        </span>
      </label>

      {useMeterBox ? (
        <div className="flex items-start gap-3 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <Zap className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">Your room has a smart electricity meter.</p>
            <p className="mt-1">
              Please top up with the Electricity Top-Up box on your Home page. It
              credits the meter after verification.
            </p>
            <Button asChild className="mt-3" size="sm" variant="outline">
              <Link href="/dashboard/requests#electricity-top-up">Open Electricity Top-Up</Link>
            </Button>
          </div>
        </div>
      ) : (
        <>
          {type === "other" ? (
            <label className="block">
              <span className="text-sm font-semibold text-gray-800">
                What is it for? <span className="text-red-600">*</span>
              </span>
              <input
                className={fieldClass}
                maxLength={200}
                name="description"
                placeholder="For example: extra cleaning, parking sticker"
                required
                type="text"
              />
            </label>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-semibold text-gray-800">Amount paid (RM)</span>
              <input
                className={fieldClass}
                inputMode="decimal"
                max="50000"
                min="0.01"
                name="amount"
                placeholder="0.00"
                required
                step="0.01"
                type="number"
              />
            </label>
            <label className="block">
              <span className="text-sm font-semibold text-gray-800">Payment date</span>
              <input
                className={fieldClass}
                defaultValue={today}
                key={today}
                max={today || undefined}
                name="paymentDate"
                required
                type="date"
              />
            </label>
            <label className="block">
              <span className="text-sm font-semibold text-gray-800">Payment method</span>
              <select className={fieldClass} defaultValue="bank_transfer" name="paymentMethod">
                {OTHER_PAYMENT_METHODS.map((method) => (
                  <option key={method.value} value={method.value}>
                    {method.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-semibold text-gray-800">Reference no. (on the slip)</span>
              <input
                autoComplete="off"
                className={fieldClass}
                maxLength={120}
                name="referenceNumber"
                placeholder="Transaction / reference number"
                type="text"
              />
            </label>
          </div>
          <p className="-mt-2 text-sm text-amber-700">
            Only a bank transfer, DuitNow or online payment is accepted, and a payment slip is required. Cash is not accepted.
          </p>

          <label className="block">
            <span className="text-sm font-semibold text-gray-800">
              Payment slip <span className="text-red-600">*</span>
            </span>
            <span className="mt-2 flex min-h-14 items-center gap-3 rounded-md border border-dashed border-[#b8892c] bg-[#fbf6e9] px-4 text-sm font-semibold text-[#8a641d]">
              <Paperclip className="h-4 w-4 shrink-0" />
              <input
                accept="image/*,.heic,.heif,.pdf"
                className="min-w-0 flex-1 text-sm file:mr-3 file:rounded file:border-0 file:bg-[#b8892c] file:px-3 file:py-2 file:font-semibold file:text-white"
                name="receipt"
                onChange={(event) => setFileName(event.target.files?.[0]?.name ?? "")}
                required
                type="file"
              />
            </span>
            <span className="mt-2 block text-xs text-gray-500">
              Photo or PDF. iPhone (HEIC) photos are converted automatically.
              {fileName ? ` Selected: ${fileName}` : ""}
            </span>
          </label>

          <label className="block">
            <span className="text-sm font-semibold text-gray-800">
              Note <span className="font-normal text-gray-500">(optional)</span>
            </span>
            <textarea
              className="mt-2 min-h-20 w-full rounded-md border border-[#cfd8e5] bg-white px-3 py-2 text-base"
              maxLength={500}
              name="note"
            />
          </label>

          <Button className="h-12 w-full sm:w-auto" disabled={busy} type="submit">
            {busy
              ? "Submitting..."
              : mode === "staff"
                ? "Submit for tenant"
                : "Submit other payment"}
          </Button>
        </>
      )}
    </form>
  );
}


const PAY_RENT_NOTE_MS = "Jika anda mahu bayar sewa, tekan Bayar Sewa.";
const PAY_RENT_NOTE_EN = "If you want to pay rent, press Pay Rent.";

/**
 * Deliberate extra step. Lost key, electricity and other fees are never one tap:
 * the tenant first sees this box, in Malay and English, with a big Pay Rent
 * button for anyone who pressed here by mistake.
 */
function ConfirmRequestDialog({
  confirmEn,
  confirmMs,
  onCancel,
  onConfirm,
}: {
  confirmEn: string;
  confirmMs: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center"
      data-request-confirm
      role="dialog"
    >
      <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
        <p className="text-lg font-bold text-gray-950">
          {confirmMs}
          <span className="mt-2 block text-base font-normal text-gray-600">{confirmEn}</span>
        </p>
        <p className="rounded-md bg-amber-50 px-3 py-2 text-base font-semibold text-amber-900">
          {PAY_RENT_NOTE_MS}
          <span className="block font-normal">{PAY_RENT_NOTE_EN}</span>
        </p>
        <Link
          className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#b8892c] px-4 text-lg font-bold text-white"
          href="/dashboard#bayar-sewa"
        >
          Bayar Sewa <span className="text-sm font-semibold opacity-90">(Pay Rent)</span>
        </Link>
        <Button className="h-11 w-full" onClick={onConfirm} type="button" variant="outline">
          Ya, hantar <span className="ml-1 font-normal text-gray-600">(Yes, send)</span>
        </Button>
        <button
          className="block w-full text-center text-sm text-gray-500 underline"
          onClick={onCancel}
          type="button"
        >
          Batal / Cancel
        </button>
      </div>
    </div>
  );
}

function RequestButton({
  action,
  busy,
  confirmEn,
  confirmMs,
  feeLabel,
  hint,
  hintMs,
  label,
  labelMs,
  paymentType,
  tenancyId,
}: {
  action: (formData: FormData) => Promise<void>;
  busy: boolean;
  confirmEn: string;
  confirmMs: string;
  feeLabel: string;
  hint: string;
  hintMs: string;
  label: string;
  labelMs: string;
  paymentType: OtherPaymentType;
  tenancyId: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <>
      <form action={action} className="flex flex-col rounded-lg border border-[#d8c28c] bg-[#fbf6e9] p-4" ref={formRef}>
        <input name="tenancyId" type="hidden" value={tenancyId} />
        <input name="paymentType" type="hidden" value={paymentType} />
        <p className="font-semibold text-gray-900">
          {label}{" "}
          <span className="font-normal text-gray-600">({labelMs})</span>
        </p>
        <p className="mt-1 text-sm font-semibold text-[#8a641d]">{feeLabel}</p>
        <p className="mt-2 flex-1 text-sm text-gray-700">
          {hint}
          <span className="mt-1 block text-gray-600">{hintMs}</span>
        </p>
        <Button
          className="mt-4 h-11 w-full"
          disabled={busy}
          onClick={() => setConfirming(true)}
          type="button"
          variant="outline"
        >
          {busy ? "Sending..." : `Request ${label}`}
        </Button>
      </form>
      {confirming ? (
        <ConfirmRequestDialog
          confirmEn={confirmEn}
          confirmMs={confirmMs}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            formRef.current?.requestSubmit();
          }}
        />
      ) : null}
    </>
  );
}

function OtherRequestButton({
  action,
  busy,
  tenancyId,
}: {
  action: (formData: FormData) => Promise<void>;
  busy: boolean;
  tenancyId: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <>
    <form action={action} className="flex flex-col rounded-lg border border-[#d8c28c] bg-[#fbf6e9] p-4 sm:col-span-2" ref={formRef}>
      <input name="tenancyId" type="hidden" value={tenancyId} />
      <input name="paymentType" type="hidden" value="other" />
      <p className="font-semibold text-gray-900">
        Other request <span className="font-normal text-gray-600">(Permintaan lain)</span>
      </p>
      <p className="mt-2 text-sm text-gray-700">
        Tell us what you need. Our team will follow up and collect any fee when they attend. Do not upload a bank slip here.
        <span className="mt-1 block text-gray-600">
          Nyatakan keperluan anda. Pasukan kami akan uruskan dan kutip caj bila mereka datang. Jangan muat naik slip di sini.
        </span>
      </p>
      <label className="mt-3 block">
        <span className="text-sm font-semibold text-gray-800">What is it for?</span>
        <input
          className="mt-2 w-full rounded-md border border-[#cfd8e5] bg-white px-3 py-2 text-base"
          maxLength={200}
          minLength={3}
          name="description"
          placeholder="For example: extra cleaning, parking sticker"
          required
          type="text"
        />
      </label>
      <Button
        className="mt-4 h-11 w-full sm:w-auto"
        disabled={busy}
        onClick={() => {
          if (formRef.current?.reportValidity()) setConfirming(true);
        }}
        type="button"
        variant="outline"
      >
        {busy ? "Sending..." : "Send request"}
      </Button>
    </form>
    {confirming ? (
      <ConfirmRequestDialog
        confirmEn="Send this request? Our team will follow up and collect any fee when they attend."
        confirmMs="Hantar permintaan ini? Pasukan kami akan uruskan dan kutip caj bila mereka datang."
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          formRef.current?.requestSubmit();
        }}
      />
    ) : null}
    </>
  );
}
