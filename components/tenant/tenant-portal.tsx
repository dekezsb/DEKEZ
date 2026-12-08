import { Link } from "@/components/app-link";
import Image from "next/image";
import {
  Banknote,
  CalendarDays,
  Camera,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileText,
  House,
  Image as ImageIcon,
  KeyRound,
  LockKeyhole,
  Paperclip,
  Phone,
  ReceiptText,
  UserRound,
  Wrench,
} from "lucide-react";
import { createMaintenanceTicket } from "@/app/maintenance/actions";
import { submitOtherPayment } from "@/app/other-payments/actions";
import { uploadMonthlyPaymentProof } from "@/app/payments/actions";
import { OtherPaymentForm } from "@/components/tenant/other-payment-form";
import {
  isOtherPaymentSubmission,
  otherPaymentTypeLabel,
} from "@/lib/payments/other-payment";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ElectricityTopUpPilot } from "@/components/smart-meter/electricity-top-up-pilot";
import { TenantFingerprintAccess } from "@/components/tenant/fingerprint-access";
import { TenantEKeyAccess } from "@/components/tenant/ekey-access";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DocumentPreview } from "@/components/ui/document-preview";
import {
  formatMalaysiaDate,
  formatMalaysiaDateTime,
} from "@/lib/date-format";
import { malaysiaToday } from "@/lib/payments/payment-date";
import { statusBadgeClass } from "@/lib/status-styles";
import type { TenantPortalData } from "@/lib/data/tenant-portal";
import {
  hasElectricityTopUpAccess,
  resolveElectricityRmPerKwh,
} from "@/lib/smart-meter/top-up-access";
import { agreementTypeLabel } from "@/lib/tenancy/agreement-types";
import { PaymentAmountFields } from "./payment-amount-fields";
import { PaymentSubmitButton } from "./payment-submit-button";
import { PreparedFileInput } from "./prepared-file-input";
import { ReferralProgramme } from "./referral-programme";

const moneyFormatter = new Intl.NumberFormat("en-MY", {
  style: "currency",
  currency: "MYR",
});

function money(value: number) {
  return moneyFormatter.format(value);
}

function date(value: string | null | undefined) {
  return formatMalaysiaDate(value);
}

function dateTime(value: string | null | undefined) {
  return formatMalaysiaDateTime(value);
}

function titleCase(value: string) {
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function UnassignedNotice() {
  return (
    <Card className="border-amber-200">
      <CardHeader>
        <CardTitle>Your room or tenancy has not been assigned yet.</CardTitle>
        <CardDescription>
          Your registration remains visible while the Management team completes
          verification and room assignment.
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

function PaymentForm({ data }: { data: NonNullable<TenantPortalData> }) {
  const pendingBillIds = new Set(
    data.submissions
      .filter(
        (submission) =>
          submission.rent_bill_id &&
          submission.verification_status === "pending_verification",
      )
      .map((submission) => submission.rent_bill_id),
  );
  const pendingSubmissions = data.submissions.filter(
    (submission) =>
      submission.verification_status === "pending_verification" &&
      !isOtherPaymentSubmission(submission),
  );
  const payableBills = data.bills
    .filter(
      (bill) =>
        Math.max(bill.amount - bill.paidAmount, 0) > 0.005 &&
        !["draft", "paid", "cancelled", "waived"].includes(
          String(bill.invoiceStatus),
        ) &&
        !pendingBillIds.has(bill.id),
    )
    .slice()
    .sort((left, right) =>
      String(left.bill_month ?? left.due_date ?? "").localeCompare(
        String(right.bill_month ?? right.due_date ?? ""),
      ),
    );

  const totalDue = data.tenancies.reduce(
    (total, tenancy) => total + Math.max(tenancy.outstandingAmount, 0),
    0,
  );
  const oldestDue = payableBills[0];

  return (
    <Card
      className="overflow-hidden border-2 border-[#b8892c] shadow-md"
      id="bayar-sewa"
    >
      <CardHeader className="bg-[#fbf6e9]">
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#b8892c] text-white">
            <Banknote className="h-8 w-8" />
          </span>
          <div>
            <CardTitle className="text-3xl font-bold">Bayar Sewa</CardTitle>
            <CardDescription className="text-base font-semibold text-gray-700">
              Pay Rent
            </CardDescription>
          </div>
        </div>
        <div className="mt-4 rounded-lg border border-[#d8c28c] bg-white p-4">
          <p className="text-sm text-gray-600">
            Jumlah perlu dibayar <span className="text-gray-500">(Amount due)</span>
          </p>
          <p
            className={`mt-1 text-4xl font-bold ${
              totalDue > 0.005 ? "text-red-700" : "text-emerald-700"
            }`}
          >
            {money(totalDue)}
          </p>
          {oldestDue ? (
            <p className="mt-2 text-sm text-gray-700">
              Invois / Invoice: <strong>{oldestDue.invoice_number}</strong>
              {" · "}
              Tarikh akhir / Due: <strong>{date(oldestDue.due_date)}</strong>
            </p>
          ) : totalDue <= 0.005 ? (
            <p className="mt-2 text-sm font-medium text-emerald-700">
              Tiada tunggakan. Nothing due now.
            </p>
          ) : null}
        </div>
        <ol className="mt-4 space-y-1 text-base font-medium text-gray-800">
          <li>1. Bayar sewa melalui bank / DuitNow. <span className="font-normal text-gray-600">(Pay by bank / DuitNow.)</span></li>
          <li>2. Ambil gambar slip. <span className="font-normal text-gray-600">(Take a photo of the slip.)</span></li>
          <li>3. Muat naik slip di bawah. <span className="font-normal text-gray-600">(Upload it below.)</span></li>
        </ol>
      </CardHeader>
      <CardContent>
        {pendingSubmissions.length ? (
          <div className="mb-5 flex items-start gap-3 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-800">
            <Clock className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p>Submitted successfully - Pending Verification</p>
              <p className="mt-1 font-normal">
                The submitted invoice is hidden from the payment selection until
                Management verifies or rejects it.
              </p>
            </div>
          </div>
        ) : null}
        <div className="space-y-5">
            {data.tenancies.some((tenancy) => tenancy.paymentQrUrl) ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {data.tenancies
                  .filter((tenancy) => tenancy.paymentQrUrl)
                  .map((tenancy) => (
                    <div
                      className="flex gap-4 rounded-md border border-[#eadcb9] bg-[#fbf8f1] p-4"
                      key={tenancy.id}
                    >
                      <a
                        className="shrink-0"
                        href={tenancy.paymentQrUrl ?? "#"}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Image
                          alt={`${tenancy.roomName} payment QR`}
                          className="h-24 w-24 rounded-md border border-[#d8c28c] bg-white object-contain p-1"
                          height={192}
                          src={tenancy.paymentQrUrl ?? ""}
                          unoptimized
                          width={192}
                        />
                      </a>
                      <div className="min-w-0">
                        <p className="font-semibold text-gray-950">
                          {tenancy.propertyName}
                        </p>
                        <p className="mt-1 text-sm text-gray-600">
                          {tenancy.roomName} payment QR
                        </p>
                        <Button asChild className="mt-3" size="sm" variant="outline">
                          <a
                            href={tenancy.paymentQrUrl ?? "#"}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open QR
                          </a>
                        </Button>
                      </div>
                    </div>
                  ))}
              </div>
            ) : null}

            <form action={uploadMonthlyPaymentProof} className="space-y-5">
              <PaymentAmountFields
                tenancies={data.tenancies.map((tenancy) => ({
                  id: tenancy.id,
                  label: `${tenancy.propertyName} / ${tenancy.roomName}`,
                }))}
                bills={payableBills.map((bill) => ({
                  id: bill.id,
                  label: `Invoice ${date(bill.invoice_date)} | Due ${date(bill.due_date)} | ${bill.propertyName} / ${bill.roomName} | ${money(bill.outstanding)} outstanding`,
                  invoiceDate: date(bill.invoice_date),
                  dueDate: date(bill.due_date),
                  propertyName: bill.propertyName,
                  roomName: bill.roomName,
                  rentOutstanding: Math.max(
                    bill.amount - bill.paidAmount,
                    0,
                  ),
                  depositOutstanding: Math.max(
                    bill.depositAmount - bill.depositPaidAmount,
                    0,
                  ),
                }))}
              />


              <label className="block">
                <span className="text-sm font-semibold text-gray-800">
                  Bank-in date (on the slip)
                </span>
                <input
                  className="mt-2 h-12 w-full rounded-md border border-[#cfd8e5] bg-white px-3 text-base"
                  max={malaysiaToday()}
                  name="paymentDate"
                  required
                  type="date"
                />
                <span className="mt-2 block text-sm text-gray-600">
                  Use the date shown on your transfer slip, not today&apos;s date
                  if you paid earlier.
                </span>
              </label>

              <label className="block">
                <span className="text-sm font-semibold text-gray-800">
                  Payment method
                </span>
                <select
                  className="mt-2 h-12 w-full rounded-md border border-[#cfd8e5] bg-white px-3 text-base"
                  defaultValue="bank_transfer"
                  name="paymentMethod"
                >
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="duitnow">DuitNow QR</option>
                  <option value="online_payment">Online payment</option>
                  <option value="other">Other non-cash payment</option>
                </select>
                <span className="mt-2 block text-sm text-amber-700">
                  Cash payments are not accepted. A payment slip is required.
                </span>
              </label>

              <label className="block">
                <span className="text-sm font-semibold text-gray-800">
                  Transfer slip
                </span>
                <span className="mt-2 flex min-h-14 flex-wrap items-center gap-3 rounded-md border border-dashed border-[#b8892c] bg-[#fbf6e9] px-4 py-2 text-sm font-semibold text-[#8a641d]">
                  <Paperclip className="h-4 w-4" />
                  <PreparedFileInput
                    accept="image/*,.pdf"
                    className="min-w-0 flex-1 text-sm file:mr-3 file:rounded file:border-0 file:bg-[#b8892c] file:px-3 file:py-2 file:font-semibold file:text-white"
                    name="receipt"
                    required
                  />
                </span>
              </label>

              <PaymentSubmitButton />
            </form>
        </div>
      </CardContent>
    </Card>
  );
}

export function TenantHome({ data }: { data: NonNullable<TenantPortalData> }) {
  if (!data.hasTenancy || !data.tenancy) {
    return (
      <section className="space-y-5">
        <PortalHeading eyebrow="Home" title={`Hello, ${data.profile.fullName}`} />
        <UnassignedNotice />
      </section>
    );
  }

  return (
    <section className="space-y-5">
      <PortalHeading
        eyebrow={
          data.tenancies.length > 1
            ? `${data.tenancies.length} active rooms`
            : `${data.tenancy.propertyName} / ${data.tenancy.roomName}`
        }
        title={`Hello, ${data.profile.fullName}`}
      />

      <PaymentForm data={data} />

      <div className="grid gap-4 lg:grid-cols-2">
        {data.tenancies.map((tenancy) => (
          <Card className="overflow-hidden border-[#d8c28c]" key={tenancy.id}>
            <CardHeader className="border-b border-[#eee5d1] bg-[#fbf8f1]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <CardTitle>Rental Terms</CardTitle>
                  <CardDescription>
                    {tenancy.propertyName} / {tenancy.roomName}
                  </CardDescription>
                </div>
                <House className="h-6 w-6 text-[#b8892c]" />
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-x-5 gap-y-6 pt-5">
              <Term label="Check-in" value={date(tenancy.checkIn)} />
              <Term
                label="Due day"
                value={tenancy.dueDay ? `${tenancy.dueDay}` : "-"}
              />
              <Term
                label="Monthly rent"
                value={money(tenancy.monthlyRent)}
              />
              <Term
                label="Contract end"
                value={date(tenancy.contractEnd)}
              />
              <Term
                className="col-span-2"
                danger={tenancy.outstandingAmount > 0}
                label="Outstanding"
                value={money(tenancy.outstandingAmount)}
              />
            </CardContent>
          </Card>
        ))}
      </div>

      {data.referralProgramme ? (
        <ReferralProgramme programme={data.referralProgramme} />
      ) : null}

      {data.tenancies.some((tenancy) => tenancy.canRequestFingerprint) ? (
        <div className="space-y-4">
          {data.tenancies
            .filter((tenancy) => tenancy.canRequestFingerprint)
            .map((tenancy) => (
              <TenantFingerprintAccess
                key={`fingerprint-${tenancy.id}`}
                canRequest
                grants={tenancy.fingerprintGrants}
                roomName={tenancy.roomName}
                tenancyId={tenancy.id}
              />
            ))}
        </div>
      ) : null}

      {data.tenancies.some((tenancy) => tenancy.ekeyGrants?.length) ? (
        <div className="space-y-4">
          {data.tenancies
            .filter((tenancy) => tenancy.ekeyGrants?.length)
            .map((tenancy) => (
              <TenantEKeyAccess
                key={`ekey-${tenancy.id}`}
                grants={tenancy.ekeyGrants}
                roomName={tenancy.roomName}
              />
            ))}
        </div>
      ) : null}

      {data.lockAccess.length ? (
        <Card className="border-[#d8c28c]">
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle>Your Door Access</CardTitle>
                <CardDescription>
                  Your personal codes work only for the dates shown. Do not share them.
                </CardDescription>
              </div>
              <KeyRound className="h-6 w-6 text-[#b8892c]" />
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {data.lockAccess.map((access) => (
              <div
                className="rounded-lg border border-[#eadcb9] bg-[#fbf8f1] p-4"
                key={access.id}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-gray-950">
                      {access.accessScope === "property_entry"
                        ? "Main entrance"
                        : access.roomName ?? "Room door"}
                    </p>
                    <p className="mt-1 text-xs text-gray-500">{access.lockName}</p>
                  </div>
                  <Badge className={access.state === "active" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}>
                    {access.state === "active" ? "Active" : "Updating"}
                  </Badge>
                </div>
                <div className="mt-4 rounded-md border border-[#d8c28c] bg-white px-4 py-3 text-center">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Passcode</p>
                  <p className="mt-1 text-2xl font-bold tracking-[0.3em] text-gray-950">
                    {access.state === "active" && access.passcode
                      ? access.passcode
                      : "Pending"}
                  </p>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 text-xs text-gray-600">
                  <p>From<br /><strong className="text-gray-900">{dateTime(access.validFrom)}</strong></p>
                  <p>Until<br /><strong className="text-gray-900">{dateTime(access.validUntil)}</strong></p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <OtherRequestsLink />
    </section>
  );
}

function OtherRequestsLink() {
  return (
    <p className="pt-2 text-center text-sm text-gray-500">
      <Link className="underline underline-offset-2" href="/dashboard/requests">
        Permintaan lain (kunci hilang, elektrik) / Other requests
      </Link>
    </p>
  );
}

/**
 * Separate "Other requests" screen. Nothing here is rent: lost key, electricity
 * top-up, deposit balance and other fees sit behind a deliberate extra step so
 * tenants who want to pay rent are never offered them on the Home page.
 */
export function TenantRequests({ data }: { data: NonNullable<TenantPortalData> }) {
  if (!data.hasTenancy || !data.tenancy) {
    return (
      <section className="space-y-5">
        <PortalHeading eyebrow="Permintaan lain" title="Other requests" />
        <UnassignedNotice />
      </section>
    );
  }

  return (
    <section className="space-y-5">
      <Link
        className="flex min-h-16 w-full items-center justify-center gap-3 rounded-xl bg-[#b8892c] px-5 text-xl font-bold text-white shadow-md"
        href="/dashboard#bayar-sewa"
      >
        <Banknote className="h-7 w-7" />
        Bayar Sewa
        <span className="text-base font-semibold opacity-90">(Pay Rent)</span>
      </Link>

      <PortalHeading eyebrow="Permintaan lain" title="Other requests" />
      <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-base font-semibold text-amber-900">
        Mahu bayar sewa? Jangan guna halaman ini. Tekan butang Bayar Sewa di atas.
        <span className="mt-1 block font-normal">
          Want to pay rent? Do not use this page. Press the Pay Rent button above.
        </span>
      </p>

      {data.tenancies.some((tenancy) =>
        hasElectricityTopUpAccess({
          provider: tenancy.electricityMeter?.provider,
          hasElectricityMeter: Boolean(tenancy.electricityMeter),
        }),
      ) ? (
        <div className="space-y-4" id="electricity-top-up">
          {data.tenancies
            .filter((tenancy) =>
              hasElectricityTopUpAccess({
                provider: tenancy.electricityMeter?.provider,
                hasElectricityMeter: Boolean(tenancy.electricityMeter),
              }),
            )
            .map((tenancy) => (
              <ElectricityTopUpPilot
                key={tenancy.id}
                history={data.topUpRequests.filter(
                  (request) =>
                    request.tenancy_id === tenancy.id
                    || request.room_id === tenancy.roomId,
                )}
                latestRequest={data.topUpRequests.find(
                  (request) =>
                    request.tenancy_id === tenancy.id
                    || request.room_id === tenancy.roomId,
                )}
                meterNumber={tenancy.electricityMeter?.meterNumber}
                powerState={tenancy.electricityMeter?.powerState}
                propertyName={tenancy.propertyName}
                provider={tenancy.electricityMeter?.provider}
                remainingCredit={tenancy.electricityMeter?.remainingCredit}
                remainingUnits={tenancy.electricityMeter?.remainingUnits}
                rmPerKwh={resolveElectricityRmPerKwh(tenancy.electricityMeter?.rate)}
                roomName={tenancy.roomName}
                tenancyId={tenancy.id}
                totalUnits={tenancy.electricityMeter?.totalUnits}
                unitLabel={tenancy.electricityMeter?.unitLabel}
              />
            ))}
        </div>
      ) : null}

      <OtherPaymentCard data={data} />
    </section>
  );
}

function OtherPaymentCard({ data }: { data: NonNullable<TenantPortalData> }) {
  const pending = data.submissions.filter(
    (submission) =>
      isOtherPaymentSubmission(submission) &&
      submission.verification_status === "pending_verification",
  );

  return (
    <Card className="border-[#d8c28c]" id="other-payment">
      <CardHeader>
        <CardTitle>Other Payment</CardTitle>
        <CardDescription>
          Request help for a lost key, an electricity top-up, a deposit balance
          or another charge. Just press the button — do not upload a bank slip
          here. Our maintenance team will come and collect the fee (lost key:
          RM50).
          <span className="mt-1 block">
            Tekan butang sahaja — jangan muat naik slip bank di sini. Pasukan
            kami akan datang dan kutip caj (kunci hilang: RM50).
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {pending.length ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            You already have {pending.length === 1 ? "a request" : `${pending.length} requests`} waiting.
            Our team will follow up. You do not need to press the same button again.
          </div>
        ) : null}
        <OtherPaymentForm
          action={submitOtherPayment}
          mode="tenant"
          tenancies={data.tenancies.map((tenancy) => ({
            id: tenancy.id,
            label: `${tenancy.propertyName} / ${tenancy.roomName}`,
            hasMeterTopUp: hasElectricityTopUpAccess({
              provider: tenancy.electricityMeter?.provider,
              hasElectricityMeter: Boolean(tenancy.electricityMeter),
            }),
          }))}
        />
      </CardContent>
    </Card>
  );
}

function PortalHeading({
  eyebrow,
  title,
}: {
  eyebrow: string;
  title: string;
}) {
  return (
    <div>
      <p className="text-xs font-bold uppercase text-[#b8892c]">{eyebrow}</p>
      <h1 className="mt-1 text-2xl font-bold text-[#17130d] sm:text-3xl">
        {title}
      </h1>
    </div>
  );
}

function Term({
  className = "",
  danger = false,
  label,
  value,
}: {
  className?: string;
  danger?: boolean;
  label: string;
  value: string;
}) {
  return (
    <div className={className}>
      <p className="text-sm text-gray-500">{label}</p>
      <p
        className={`mt-1 text-base font-semibold ${
          danger ? "text-red-600" : "text-gray-950"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export function TenantMaintenance({
  data,
  created,
  error,
}: {
  data: NonNullable<TenantPortalData>;
  created?: boolean;
  error?: string;
}) {
  return (
    <section className="space-y-5">
      <PortalHeading eyebrow="Maintenance" title="Report an Issue" />

      {created ? (
        <p className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          Your report was submitted successfully.
        </p>
      ) : null}
      {error ? (
        <p className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}

      {!data.hasTenancy || !data.tenancy ? (
        <UnassignedNotice />
      ) : (
        <Card className="border-[#d8c28c]">
          <CardHeader>
            <CardTitle>Tell us what happened</CardTitle>
            <CardDescription>
              Choose the room that needs attention.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              action={createMaintenanceTicket}
              className="space-y-5"
              encType="multipart/form-data"
            >
              <input name="ticketType" type="hidden" value="maintenance" />
              <input name="urgency" type="hidden" value="normal" />
              {data.tenancies.length > 1 ? (
                <label className="block">
                  <span className="text-sm font-semibold text-gray-800">
                    Room
                  </span>
                  <select
                    className="mt-2 h-12 w-full rounded-md border border-[#cfd8e5] bg-white px-3 text-base"
                    name="roomId"
                    required
                  >
                    {data.tenancies.map((tenancy) => (
                      <option key={tenancy.id} value={tenancy.roomId}>
                        {tenancy.propertyName} / {tenancy.roomName}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <input
                  name="roomId"
                  type="hidden"
                  value={data.tenancy.roomId}
                />
              )}
              <label className="block">
                <span className="text-sm font-semibold text-gray-800">
                  What&apos;s the problem?
                </span>
                <textarea
                  className="mt-2 min-h-32 w-full rounded-md border border-[#cfd8e5] px-3 py-3 text-base"
                  name="description"
                  placeholder="For example: The aircond is leaking water"
                  required
                />
              </label>
              <label className="block">
                <span className="text-sm font-semibold text-gray-800">
                  Photo (optional)
                </span>
                <span className="mt-2 flex min-h-14 flex-wrap items-center gap-3 rounded-md border border-dashed border-[#b8892c] bg-[#fbf6e9] px-4 py-2">
                  <Camera className="h-5 w-5 shrink-0 text-[#b8892c]" />
                  <PreparedFileInput
                    accept="image/*"
                    capture="environment"
                    className="min-w-0 flex-1 text-sm file:mr-3 file:rounded file:border-0 file:bg-[#b8892c] file:px-3 file:py-2 file:font-semibold file:text-white"
                    name="photo"
                  />
                </span>
              </label>
              <Button className="h-12 w-full sm:w-auto" type="submit">
                <Wrench className="h-4 w-4" />
                Submit report
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Maintenance Reports</CardTitle>
          <CardDescription>Your submitted issues and their latest status.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.tickets.length ? (
            data.tickets.map((ticket) => (
              <article
                className="flex items-start gap-4 rounded-md border border-[#d7dde5] p-4"
                key={ticket.id}
              >
                {ticket.attachments[0]?.signedUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    alt=""
                    className="h-16 w-16 shrink-0 rounded-md object-cover"
                    src={ticket.attachments[0].signedUrl}
                  />
                ) : (
                  <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md bg-[#f2f4f7] text-gray-400">
                    <ImageIcon className="h-6 w-6" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-gray-950">
                      {ticket.category || ticket.ticket_number}
                    </p>
                    <Badge className={statusBadgeClass(ticket.status)}>
                      {titleCase(ticket.status)}
                    </Badge>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-gray-600">
                    {ticket.description}
                  </p>
                  <p className="mt-2 text-xs text-gray-500">
                    {ticket.propertyName} / {ticket.roomName} /{" "}
                    {dateTime(ticket.created_at)}
                  </p>
                </div>
              </article>
            ))
          ) : (
            <p className="text-sm text-gray-500">
              You have not submitted a maintenance report yet.
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

export function TenantBills({
  data,
  proofSubmitted,
  error,
}: {
  data: NonNullable<TenantPortalData>;
  proofSubmitted?: boolean;
  error?: string;
}) {
  return (
    <section className="space-y-5 print:bg-white">
      <PortalHeading eyebrow="Bills" title="Bills & Receipts" />

      {proofSubmitted ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
          Submitted successfully - Pending Verification.
        </p>
      ) : null}
      {error ? (
        <p className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <SummaryTile
          icon={ReceiptText}
          label="Outstanding"
          value={money(data.outstandingAmount)}
        />
        <SummaryTile
          icon={CheckCircle2}
          label="Verified payments"
          value={`${data.payments.filter((payment) => String(payment.status) === "confirmed").length}`}
        />
        <SummaryTile
          icon={CalendarDays}
          label="Due day"
          value={
            data.tenancies.length > 1
              ? "By room"
              : data.tenancy?.dueDay
                ? `${data.tenancy.dueDay}`
                : "-"
          }
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Monthly Rental Invoices</CardTitle>
          <CardDescription>
            Each monthly invoice appears 7 days before its due date.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.bills.length ? (
            data.bills.map((bill) => (
              <article
                className="grid gap-3 rounded-md border border-[#d7dde5] p-4 sm:grid-cols-[1fr_auto] sm:items-center"
                key={bill.id}
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-gray-950">
                      {bill.invoice_number}
                    </p>
                    <Badge className={statusBadgeClass(bill.invoiceStatus)}>
                      {titleCase(bill.invoiceStatus)}
                    </Badge>
                  </div>
                  <p className="mt-2 text-sm text-gray-600">
                    {bill.propertyName} / {bill.roomName}
                  </p>
                  <p className="mt-1 text-sm text-gray-600">
                    Rental month {date(bill.bill_month)} / Invoice date{" "}
                    {date(bill.invoice_date)}
                  </p>
                  {bill.depositAmount > 0 ? (
                    <p className="mt-1 text-sm font-medium text-[#8a641d]">
                      Includes first-invoice deposit of{" "}
                      {money(bill.depositAmount)}
                    </p>
                  ) : null}
                  {bill.lineItems?.length ? (
                    <ul className="mt-2 space-y-1 text-sm text-gray-600">
                      {bill.lineItems.map((item) => (
                        <li key={item.id}>
                          {item.description}
                          {": "}
                          {money(item.amount)}
                          {item.alreadyPaid ? " (paid)" : ""}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {bill.verifiedReceipts.length ? (
                    <div className="mt-3">
                      <p className="text-xs font-semibold uppercase text-emerald-700">
                        Verified receipt{bill.verifiedReceipts.length === 1 ? "" : "s"} attached
                      </p>
                      <div className="mt-2 flex flex-wrap gap-3">
                        {bill.verifiedReceipts.map((receipt) => (
                          <DocumentPreview
                            fileName={receipt.fileName}
                            key={receipt.id}
                            label={`Verified receipt ${money(receipt.amount)}`}
                            size="sm"
                            url={receipt.signedUrl}
                          />
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-col items-start gap-3 sm:items-end">
                  <div className="text-left sm:text-right">
                  <p className="text-xs uppercase text-gray-500">Outstanding</p>
                  <p
                    className={`mt-1 font-bold ${
                      bill.outstanding > 0 ? "text-red-600" : "text-emerald-700"
                    }`}
                  >
                    {money(bill.outstanding)}
                  </p>
                  </div>
                  <div className="flex flex-col items-stretch gap-2 sm:items-end">
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/invoices/${bill.id}`}>View invoice</Link>
                    </Button>
                    <Button asChild size="sm">
                      <a href={`/api/invoices/${bill.id}/pdf`} rel="noreferrer" target="_blank">
                        Print / Save PDF
                      </a>
                    </Button>
                  </div>
                </div>
              </article>
            ))
          ) : (
            <p className="text-sm text-gray-500">No rent bills are available yet.</p>
          )}
        </CardContent>
      </Card>


      <Card>
        <CardHeader>
          <CardTitle>Payment & Receipt History</CardTitle>
          <CardDescription>
            Uploaded slips remain pending until Admin verification.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.submissions.length ? (
            data.submissions.map((submission) => (
              <article
                className="rounded-md border border-[#d7dde5] p-4"
                key={submission.id}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-gray-950">
                      {isOtherPaymentSubmission(submission)
                        ? `Other payment — ${otherPaymentTypeLabel(submission.payment_type)}`
                        : titleCase(submission.bill_type)}
                    </p>
                    <p className="mt-1 text-sm text-gray-600">
                      {date(submission.payment_date)} / {money(submission.amount)}
                    </p>
                    {submission.reference_number ? (
                      <p className="mt-1 text-xs text-gray-500">
                        Reference: {submission.reference_number}
                      </p>
                    ) : null}
                    {isOtherPaymentSubmission(submission) && submission.payment_note ? (
                      <p className="mt-1 whitespace-pre-line text-xs text-gray-500">
                        {submission.payment_note}
                      </p>
                    ) : null}
                  </div>
                  <Badge
                    className={statusBadgeClass(
                      submission.verification_status,
                    )}
                  >
                    {titleCase(submission.verification_status)}
                  </Badge>
                </div>
                {submission.rejection_reason ? (
                  <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                    {submission.rejection_reason}
                  </p>
                ) : null}
                {submission.signedReceiptUrl ? (
                  <div className="mt-3">
                    <DocumentPreview
                      fileName={submission.receipt_url?.split("/").at(-1)}
                      label="Payment slip"
                      size="sm"
                      url={submission.signedReceiptUrl}
                    />
                  </div>
                ) : null}
              </article>
            ))
          ) : (
            <p className="text-sm text-gray-500">
              No payment slips have been submitted yet.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Tenancy Agreements</CardTitle>
          <CardDescription>Every agreement term remains available here.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.agreements.length ? (
            data.agreements.map((agreement) => (
              <article
                className="flex flex-col justify-between gap-4 rounded-md border border-[#d7dde5] p-4 sm:flex-row sm:items-center"
                key={agreement.id}
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <FileCheck2 className="h-5 w-5 text-[#b8892c]" />
                    <p className="font-semibold">
                      {agreement.term_type === "renewal"
                        ? "Renewal"
                        : "Original"}{" "}
                      v{agreement.version_number} -{" "}
                      {agreementTypeLabel(
                        agreement.agreement_type === "commercial_office"
                          ? "commercial_office"
                          : "residential_room",
                      )}
                    </p>
                    <Badge className={statusBadgeClass(agreement.status)}>
                      {titleCase(agreement.status)}
                    </Badge>
                  </div>
                  <p className="mt-2 text-sm text-gray-600">
                    {date(agreement.term_start_date)} to{" "}
                    {date(agreement.term_end_date)}
                  </p>
                </div>
                <Button asChild variant="outline">
                  <Link href={`/e-tenancy/${agreement.id}`}>
                    <FileText className="h-4 w-4" />
                    View
                  </Link>
                </Button>
              </article>
            ))
          ) : data.tenancy?.rentalModel === "monthly_stay" ? (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
              Sulaman is a rolling monthly stay. No tenancy agreement or
              deposit is required. Your next month continues after the online
              rental payment is verified.
            </div>
          ) : (
            <p className="text-sm text-gray-500">
              Your tenancy agreement has not been issued yet.
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function SummaryTile({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Banknote;
  label: string;
  value: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 p-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-md bg-[#f6edd9] text-[#8a641d]">
          <Icon className="h-5 w-5" />
        </span>
        <div>
          <p className="text-xs text-gray-500">{label}</p>
          <p className="mt-1 font-bold text-gray-950">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export function TenantProfile({ data }: { data: NonNullable<TenantPortalData> }) {
  const verified = data.profile.registrationStatus === "approved";
  const documentLabels: Record<string, string> = {
    ic_front: "IC - Front",
    ic_back: "IC - Back",
    passport_photo_page: "Passport Photo Page",
    commercial_supporting_document: "Supporting Document",
  };

  return (
    <section className="space-y-5">
      <PortalHeading eyebrow="Profile" title="My Profile" />

      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-md bg-red-50 text-[#ef5c5c]">
              <UserRound className="h-5 w-5" />
            </span>
            <div>
              <CardTitle>Personal Details</CardTitle>
              <CardDescription>
                {verified
                  ? "Verified details are locked. Contact Management to change them."
                  : "Your details are awaiting verification."}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {verified ? (
            <div className="flex items-start gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-600">
              <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" />
              Personal details are locked after Admin verification.
            </div>
          ) : null}
          <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
            <ProfileField label="Full name" value={data.profile.fullName} />
            <ProfileField
              icon={Phone}
              label="Phone number"
              value={data.profile.phone ?? "-"}
            />
            <ProfileField
              label="Identity type"
              value={titleCase(data.profile.identityType)}
            />
              <ProfileField
                label="IC / Passport number"
                value={data.profile.identityNumber ?? "-"}
              />
              <ProfileField
                label="Emergency contact name"
                value={data.profile.emergencyContactName ?? "-"}
              />
              <ProfileField
                icon={Phone}
                label="Emergency contact number"
                value={data.profile.emergencyContactNumber ?? "-"}
              />
              <ProfileField label="Email" value={data.profile.email ?? "-"} />
            <ProfileField
              label="Verification"
              value={titleCase(data.profile.registrationStatus)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Documents</CardTitle>
          <CardDescription>
            Your private identity and supporting documents.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.documents.length ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {data.documents.map((document) => (
                <article
                  className="rounded-md border border-[#d7dde5] p-4"
                  key={document.id}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <FileText className="mt-0.5 h-5 w-5 shrink-0 text-[#b8892c]" />
                      <div className="min-w-0">
                        <p className="font-semibold">
                          {documentLabels[document.document_type] ??
                            titleCase(document.document_type)}
                        </p>
                        <p className="mt-1 truncate text-xs text-gray-500">
                          {document.file_name ?? "Uploaded document"}
                        </p>
                      </div>
                    </div>
                    <Badge
                      className={statusBadgeClass(
                        document.verification_status,
                      )}
                    >
                      {titleCase(document.verification_status)}
                    </Badge>
                  </div>
                  {document.signedUrl ? (
                    <div className="mt-4">
                      <DocumentPreview
                        contentType={document.content_type}
                        fileName={document.file_name}
                        label={
                          documentLabels[document.document_type]
                          ?? titleCase(document.document_type)
                        }
                        url={document.signedUrl}
                      />
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          ) : (
            <p className="text-sm text-gray-500">No documents are available.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Rental Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.tenancies.length ? (
            data.tenancies.map((tenancy) => (
              <article
                className="grid gap-x-6 gap-y-4 rounded-md border border-[#d7dde5] p-4 sm:grid-cols-2"
                key={tenancy.id}
              >
                <ProfileField
                  label="Property / Room"
                  value={`${tenancy.propertyName} / ${tenancy.roomName}`}
                />
                <ProfileField
                  label="Monthly rent"
                  value={money(tenancy.monthlyRent)}
                />
                <ProfileField
                  label="Due day"
                  value={tenancy.dueDay ? `${tenancy.dueDay}` : "-"}
                />
                <ProfileField
                  label="Contract end"
                  value={date(tenancy.contractEnd)}
                />
              </article>
            ))
          ) : (
            <p className="text-sm text-gray-500">Not assigned</p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function ProfileField({
  icon: Icon,
  label,
  value,
}: {
  icon?: typeof Phone;
  label: string;
  value: string;
}) {
  return (
    <div>
      <p className="flex items-center gap-1.5 text-sm text-gray-500">
        {Icon ? <Icon className="h-3.5 w-3.5" /> : null}
        {label}
      </p>
      <p className="mt-1 break-words font-semibold text-gray-950">{value}</p>
    </div>
  );
}
