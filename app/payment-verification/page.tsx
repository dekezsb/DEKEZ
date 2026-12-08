import { CheckCircle2, Clock, ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/session";
import { formatMalaysiaDate, formatMalaysiaDateTime } from "@/lib/date-format";
import { money } from "@/lib/e-tenancy";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getProperties } from "@/lib/data/organization";
import { PaymentSlipRow } from "./payment-slip-row";
import { OtherPaymentReview } from "./other-payment-review";
import { Link } from "@/components/app-link";
import { isOtherPaymentSubmission, isTenantRequestSubmission, otherPaymentTypeLabel } from "@/lib/payments/other-payment";
import { paymentMatchesFilters } from "@/lib/payments/verification-row";
import { RenovationPaymentVerification } from "./renovation-payments";

export type PaymentVerificationPageProps = {
  searchParams: Promise<{
    reviewed?: string;
    reversed?: string;
    error?: string;
    status?: string;
    property?: string;
    tenant?: string;
    month?: string;
    method?: string;
    type?: string;
    renovation_status?: string;
    renovation_q?: string;
  }>;
};

type SubmissionRecord = {
  id: string;
  tenant_id: string | null;
  tenant_record_id: string | null;
  tenant_application_id: string | null;
  tenancy_id: string | null;
  rent_bill_id: string | null;
  property_id: string | null;
  room_id: string | null;
  bill_month: string | null;
  bill_type: string;
  payment_type: string;
  amount: number | string | null;
  payment_date: string | null;
  payment_method: string;
  reference_number: string | null;
  receipt_url: string | null;
  verification_status: string;
  verified_by: string | null;
  verified_at: string | null;
  created_at: string;
  rejection_reason: string | null;
  payment_note: string | null;
  submitted_by_staff_id: string | null;
  receipt_sha256: string | null;
  properties?: { name: string } | { name: string }[] | null;
  rooms?: { name: string; room_number: string | null } | { name: string; room_number: string | null }[] | null;
  tenant_applications?: {
    monthly_rent: number | string | null;
    deposit: number | string | null;
    utility_deposit: number | string | null;
    admin_notes: string | null;
    registration_mode: string | null;
  } | {
    monthly_rent: number | string | null;
    deposit: number | string | null;
    utility_deposit: number | string | null;
    admin_notes: string | null;
    registration_mode: string | null;
  }[] | null;
  rent_bills?: {
    bill_month: string | null;
    due_date: string | null;
    amount: number | string | null;
    deposit_amount: number | string | null;
    paid_amount: number | string | null;
    status: string;
    rental_invoice_line_items?:
      | { amount: number | string | null }
      | { amount: number | string | null }[]
      | null;
  } | {
    bill_month: string | null;
    due_date: string | null;
    amount: number | string | null;
    deposit_amount: number | string | null;
    paid_amount: number | string | null;
    status: string;
    rental_invoice_line_items?:
      | { amount: number | string | null }
      | { amount: number | string | null }[]
      | null;
  }[] | null;
};

const errorMessages: Record<string, string> = {
  bank_reference_required: "Please enter bank code.",
  duplicate_bank_reference: "This bank code is already linked to the same invoice / payment. Please review it before reusing the code.",
  bank_reference_exceeds_amount: "Saving this would allocate more than the actual bank transaction amount for this code. Check the other rooms/invoices linked to it.",
  reservation_first: "This payment belongs to a room reservation. Its slip is saved. Request actual check-in from Reservations and approve the tenant before applying this payment to a rental invoice.",
  identity_first:
    "Approve the tenant check-in first, then verify this payment against its invoice.",
  other_payment_amount:
    "Enter the amount collected on site, then confirm.",
  other_payment_review:
    "This is an Other payment (key replacement, top-up, deposit balance or other). Use its own Verify / Reject buttons. Do not apply it as monthly rent.",
  proof_needs_invoice:
    "This tenant has no unpaid rent invoice, so the slip cannot be verified yet. Check the invoices first.",
  other_payment_bill_pending:
    "This tenant's unpaid rent invoice already has another slip waiting for verification. Verify or reject that one first.",
  request_not_rent:
    "This is a tenant request with no bank slip (lost key, electricity, deposit balance or other), so it cannot be changed to monthly rent.",
  other_payment_no_open_rent:
    "This tenant has no unpaid rent invoice for this room, so the slip cannot be changed to monthly rent. Check the invoices first.",
  other_payment_invoice:
    "There is no rental invoice for this tenant for the month of the payment, so the charge cannot be added and income cannot be booked. Generate that month's invoice first, then verify again.",
  other_payment_tenancy:
    "The tenant's active room for this payment could not be found, so nothing was verified. Check that the tenant still has an active tenancy in that room.",
  other_payment_deposit_amount:
    "This deposit payment is more than the deposit still owed for this tenancy. Nothing was verified. Correct the payment or reject it.",
  other_payment_deposit_review:
    "This tenant's deposit is recorded only through older slips, so a new deposit payment cannot be posted safely here. Please ask the developer to review it.",
  missing: "Choose a payment and action.",
  reason: "Please enter a rejection or reversal reason.",
  review: "Payment could not be updated.",
  already_verified: "This payment has already been verified.",
  not_verified: "Only a verified payment can be undone.",
  reversal_link_missing:
    "This older payment is not safely linked yet. No records were changed.",
  extra_purpose:
    "Choose what the extra payment is for and enter a clear description before verification.",
  purpose_correction:
    "Check the corrected payment details and explain why they are being changed.",
  correction_date: "Enter the bank-in date from the slip. It must be a real date and cannot be in the future.",
  bank_reference: "Enter a bank transaction reference of at most 120 characters, on one line. Keep starting zeroes.",
  correction_month: "Choose a valid billing month.",
  correction_amount: "Enter a valid payment amount greater than RM 0.00.",
  extra_amount:
    "Enter a valid extra-charge amount greater than RM 0.00.",
  allocation_amount:
    "Enter valid Rental, Deposit and Extra Charge amounts. Their combined total must be greater than RM 0.00.",
  booking_allocation:
    "Choose either Monthly Rent or Deposit for the full booking-fee amount. Do not add an extra charge.",
  booking_review:
    "The booking fee could not be verified. No balance was changed. Refresh once and try again; the error has been recorded for review.",
  recurring_rent:
    "The recurring rental change could not be completed. Check the new monthly rent and reason, then try again.",
  correction_bill_missing:
    "No invoice exists for that tenancy and billing month. Create or select the correct invoice before verifying.",
  correction_bill_paid:
    "The selected billing month is already fully paid. Choose the correct unpaid invoice.",
  correction_bill_pending:
    "That billing month already has another payment awaiting verification. Review that submission first.",
};

async function getAdmin() {
  try {
    return createAdminClient();
  } catch {
    return createClient();
  }
}

function single<T>(value: T | T[] | null | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function isImagePath(path: string | null | undefined) {
  return Boolean(path?.match(/\.(png|jpg|jpeg|webp|gif)$/i));
}

// Same normalization the save-time guard and reconciliation matcher use, so
// "cross-check" grouping here lines up with what the database considers the
// same bank code.
function normalizeCode(value: string | null | undefined) {
  return (value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function malaysiaDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function malaysiaTime(value: string) {
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).format(new Date(value));
}

async function allRows<T>(query: { range(from: number, to: number): PromiseLike<{ data: T[] | null; error: unknown }> }) {
  const rows: T[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await query.range(offset, offset + 499);
    if (error) throw new Error("Payment verification records could not load. Please retry.");
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < 500) return rows;
  }
}

export default async function PaymentVerificationPage({
  searchParams,
}: PaymentVerificationPageProps) {
  return <PaymentVerificationContent searchParams={searchParams} />;
}

export async function PaymentVerificationContent({
  searchParams,
  embedded = false,
  returnTo = "/payment-verification",
}: PaymentVerificationPageProps & {
  embedded?: boolean;
  returnTo?: string;
}) {
  const role = await requireRole(["super_admin", "admin"]);
  const params = await searchParams;
  const supabase = await getAdmin();
  const statusFilter = params.status || "pending_verification";
  const currentMonth = malaysiaDate().slice(0, 7);
  const monthFilter = params.month ?? "";

  const properties = await getProperties();
  const propertyIds = params.property ? properties.filter((p) => p.id === params.property).map((p) => p.id) : properties.map((p) => p.id);
  const allSubmissions = propertyIds.length ? await allRows<SubmissionRecord>(supabase
    .from("payment_submissions")
    .select("id, tenant_id, tenant_record_id, tenant_application_id, tenancy_id, rent_bill_id, property_id, room_id, bill_month, bill_type, payment_type, amount, payment_date, payment_method, reference_number, receipt_url, verification_status, verified_by, verified_at, created_at, rejection_reason, payment_note, submitted_by_staff_id, receipt_sha256, properties(name), rooms(name, room_number), tenant_applications(monthly_rent, deposit, utility_deposit, admin_notes, registration_mode), rent_bills(bill_month, due_date, amount, deposit_amount, paid_amount, status, rental_invoice_line_items(amount))")
    .in("property_id", propertyIds).order("created_at", { ascending: false }).order("id")) : [];
  // Filters apply to individual slips, including old verified slips with no code.
  // Pending no-slip tenant requests live in their own "Tenant requests" list.
  const isPendingTenantRequest = (submission: SubmissionRecord) =>
    isTenantRequestSubmission(submission) && submission.verification_status === "pending_verification";
  const pendingTenantRequests = allSubmissions.filter(isPendingTenantRequest);
  const submissions = allSubmissions.filter((submission) => !isPendingTenantRequest(submission) && paymentMatchesFilters({
    ...submission, bill_month: submission.bill_month ?? single(submission.rent_bills)?.bill_month ?? null,
  }, { status: statusFilter, tenant: params.tenant, method: params.method, month: monthFilter })
    && (params.type === "other_payment" ? isOtherPaymentSubmission(submission)
      : params.type === "rent" ? !isOtherPaymentSubmission(submission) : true));
  const [profileRows, recordRows] = await Promise.all([
    allRows<{ id: string; full_name: string | null; phone: string | null }>(supabase.from("profiles").select("id, full_name, phone").order("id")),
    allRows<{ id: string; full_name: string; phone: string | null }>(supabase.from("tenant_records").select("id, full_name, phone").in("property_id", propertyIds).order("id")),
  ]);
  const profiles = new Map(profileRows.map((p) => [p.id, p]));
  const tenantRecords = new Map(recordRows.map((p) => [p.id, p]));
  // Every non-rejected submission sharing a bank code, grouped so each row can
  // show the other rooms/invoices cross-checking against the same transfer.
  const submissionsByCode = new Map<string, SubmissionRecord[]>();
  for (const submission of allSubmissions) {
    if (submission.verification_status === "rejected") continue;
    const code = normalizeCode(submission.reference_number);
    if (code.length < 4) continue;
    submissionsByCode.set(code, [...(submissionsByCode.get(code) ?? []), submission]);
  }
  const signedUrls = new Map<string, string>();
  await Promise.all(submissions.map(async (submission) => {
    if (!submission.receipt_url) return;
    const { data } = await supabase.storage.from("payment-receipts").createSignedUrl(submission.receipt_url, 600);
    if (data?.signedUrl) signedUrls.set(submission.id, data.signedUrl);
  }));

  const today = malaysiaDate();
  const pendingPayments = allSubmissions.filter((submission) => submission.verification_status === "pending_verification" && !isTenantRequestSubmission(submission));
  const reportedCheckInAmounts = new Map<
    string,
    { rent: number; deposit: number }
  >();
  for (const submission of allSubmissions) {
    if (!submission.tenant_application_id || submission.verification_status === "rejected") {
      continue;
    }
    const amounts = reportedCheckInAmounts.get(submission.tenant_application_id) ?? {
      rent: 0,
      deposit: 0,
    };
    if (["monthly_rent", "first_month_rental"].includes(submission.payment_type)) {
      amounts.rent += Number(submission.amount ?? 0);
    }
    if (submission.payment_type === "deposit") {
      amounts.deposit += Number(submission.amount ?? 0);
    }
    reportedCheckInAmounts.set(submission.tenant_application_id, amounts);
  }
  const verifiedPayments = allSubmissions.filter((submission) => submission.verification_status === "verified");
  const verifiedToday = verifiedPayments.filter(
    (submission) =>
      submission.verified_at &&
      malaysiaDate(new Date(submission.verified_at)) === today,
  ).length;
  const verifiedThisMonth = verifiedPayments.filter(
    (submission) =>
      submission.verified_at &&
      malaysiaDate(new Date(submission.verified_at)).slice(0, 7) ===
        currentMonth,
  );
  const totalAmountPending = pendingPayments.reduce((total, submission) => total + Number(submission.amount ?? 0), 0);
  const totalAmountVerified = verifiedThisMonth.reduce((total, submission) => total + Number(submission.amount ?? 0), 0);

  return (
    <section className="space-y-6">
      {!embedded ? <div>
        <p className="text-xs font-semibold uppercase text-[#b98a2c]">Bank In Records</p>
        <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">Payment Verification</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-gray-600">
          Verify uploaded rental and renovation bank-in slips here. Their invoice balances and accounting remain separate.
        </p>
      </div> : null}

      {params.reviewed === "1" ? (
        <div className="rounded-lg border border-[#126b5f]/30 bg-white px-4 py-3 text-sm font-medium text-[#126b5f] shadow-sm">
          Payment submission updated.
        </div>
      ) : null}
      {params.reversed === "1" ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 shadow-sm">
          Verification undone. The slip is pending again and the invoice balance has been restored.
        </div>
      ) : null}
      {params.error ? (
        <div className="rounded-lg border border-red-200 bg-white px-4 py-3 text-sm font-medium text-red-600 shadow-sm">
          {errorMessages[params.error] ?? "Unable to update payment submission."}
        </div>
      ) : null}

      <RenovationPaymentVerification params={params} returnTo={returnTo} />
      <TenantRequestsSection
        errorMessages={errorMessages}
        profiles={profiles}
        requests={pendingTenantRequests}
        tenantRecords={tenantRecords}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Rental payment verification</h2>
        <Button asChild size="sm" variant="outline">
          <Link href="/payments#other-payment">Submit an other payment for a tenant</Link>
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard icon={Clock} label="Pending Payments" value={pendingPayments.length} />
        <MetricCard icon={CheckCircle2} label="Verified Today" value={verifiedToday} />
        <MetricCard icon={CheckCircle2} label="Verified This Month" value={verifiedThisMonth.length} />
        <MetricCard icon={ReceiptText} label="Total Amount Pending" value={money(totalAmountPending)} />
        <MetricCard icon={ReceiptText} label="Total Amount Verified" value={money(totalAmountVerified)} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
          <CardDescription>One row per payment slip. Choose Verified or All to add missing bank codes to older payments.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4 lg:grid-cols-7" method="get">
            {params.renovation_status && <input type="hidden" name="renovation_status" value={params.renovation_status} />}
            {params.renovation_q && <input type="hidden" name="renovation_q" value={params.renovation_q} />}
            {returnTo === "/verification?view=payments" ? (
              <input name="view" type="hidden" value="payments" />
            ) : null}
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Status</span>
              <select className="mt-2 w-full rounded-md border border-[#d7dde5] px-3 py-2" name="status" defaultValue={statusFilter}>
                <option value="pending_verification">Pending Verification</option>
                <option value="verified">Verified</option>
                <option value="rejected">Rejected</option>
                <option value="all">All</option>
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Property</span>
              <select className="mt-2 w-full rounded-md border border-[#d7dde5] px-3 py-2" name="property" defaultValue={params.property ?? ""}>
                <option value="">All</option>
                {properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Tenant</span>
              <select className="mt-2 w-full rounded-md border border-[#d7dde5] px-3 py-2" name="tenant" defaultValue={params.tenant ?? ""}>
                <option value="">All</option>
                {Array.from(profiles.values()).map((profile) => <option key={profile.id} value={profile.id}>{profile.full_name ?? profile.phone ?? profile.id}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Rental month</span>
              <input className="mt-2 w-full rounded-md border border-[#d7dde5] px-3 py-2" name="month" type="month" defaultValue={monthFilter} />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Payment Method</span>
              <select className="mt-2 w-full rounded-md border border-[#d7dde5] px-3 py-2" name="method" defaultValue={params.method ?? ""}>
                <option value="">All</option>
                <option value="bank_transfer">Bank transfer</option>
                <option value="duitnow">DuitNow</option>
                <option value="online_payment">Online payment</option>
                <option value="cash">Cash</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Type</span>
              <select className="mt-2 w-full rounded-md border border-[#d7dde5] px-3 py-2" name="type" defaultValue={params.type ?? ""}>
                <option value="">All slips</option>
                <option value="other_payment">Other payments only</option>
                <option value="rent">Rent / deposit only</option>
              </select>
            </label>
            <div className="flex items-end">
              <Button className="w-full" type="submit" variant="outline">Apply</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Bank In Records</CardTitle>
          <CardDescription>
            Uploading a slip does not mark rent as paid. Only Admin verification does.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {submissions.length ? <Table className="min-w-[1150px]">
            <TableHeader><TableRow>
              {["Slip", "Action", "Tenant", "Property / Room", "Rental month", "Amount", "Bank Code / Reference", "Payment method", "Status"].map((heading) => <TableHead key={heading}>{heading}</TableHead>)}
            </TableRow></TableHeader>
            <TableBody>{submissions.map((submission) => {
              const row = buildRow(submission, profiles, tenantRecords, signedUrls, reportedCheckInAmounts, submissionsByCode);
              return <PaymentSlipRow key={`${submission.id}:${submission.verification_status}:${submission.reference_number ?? ""}`} row={row} paymentMethod={submission.payment_method}
                paymentNote={submission.payment_note}
                canCorrectPurpose={role === "super_admin"} canReverse={role === "super_admin"}
                returnTo={returnTo} errorMessages={errorMessages} />;
            })}</TableBody>
          </Table> : <p className="text-sm text-gray-500">No payment slips for this filter.</p>}
        </CardContent>
      </Card>
    </section>
  );
}

/**
 * Tenant request buttons (lost key, electricity, deposit balance, other). No
 * bank slip and never rent: send maintenance to collect the fee, then press Done.
 * Done keeps the existing Verify accounting; Cancel rejects the request.
 */
function TenantRequestsSection({
  requests,
  profiles,
  tenantRecords,
  errorMessages,
}: {
  requests: SubmissionRecord[];
  profiles: Map<string, { id: string; full_name: string | null; phone: string | null }>;
  tenantRecords: Map<string, { id: string; full_name: string; phone: string | null }>;
  errorMessages: Record<string, string>;
}) {
  return (
    <Card id="tenant-requests">
      <CardHeader>
        <CardTitle>
          Tenant requests{" "}
          <span className="ml-1 rounded-full bg-violet-100 px-2 py-0.5 text-sm font-semibold text-violet-800">{requests.length}</span>
        </CardTitle>
        <CardDescription>
          Buttons tenants pressed for a lost key, electricity top-up, deposit balance or something else. There is no bank slip and none of
          these is rent. Send the maintenance team to collect the fee, then press Done. Press Cancel request if the tenant pressed it by mistake.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {requests.length ? (
          <div className="space-y-3">
            {requests.map((submission) => {
              const tenant = submission.tenant_id ? profiles.get(submission.tenant_id) : null;
              const record = submission.tenant_record_id ? tenantRecords.get(submission.tenant_record_id) : null;
              const tenantName = tenant?.full_name ?? record?.full_name ?? tenant?.phone ?? record?.phone ?? "Tenant";
              const propertyName = single(submission.properties)?.name ?? "-";
              const room = single(submission.rooms);
              const roomName = room?.room_number ?? room?.name ?? "-";
              const typeLabel = otherPaymentTypeLabel(submission.payment_type);
              const known = Number(submission.amount ?? 0) > 0;
              return (
                <div
                  className="grid gap-3 rounded-lg border border-violet-200 bg-violet-50/40 p-4 md:grid-cols-[1fr_16rem]"
                  data-tenant-request={submission.id}
                  key={submission.id}
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-950">{tenantName}</p>
                    <p className="text-sm text-gray-600">{propertyName} / {roomName}</p>
                    <p className="mt-2 text-sm">
                      <span className="rounded bg-violet-700 px-2 py-0.5 text-xs font-semibold text-white">REQUEST</span>{" "}
                      <strong>{typeLabel}</strong>
                      {" · "}
                      {known ? `Fee ${money(submission.amount)} (collect on site)` : "Amount to be confirmed when collected"}
                    </p>
                    <p className="mt-1 text-xs text-gray-500">Requested {formatMalaysiaDateTime(submission.created_at)} (Malaysia time)</p>
                    {submission.payment_note ? <p className="mt-2 whitespace-pre-wrap text-xs text-gray-600">{submission.payment_note}</p> : null}
                  </div>
                  <OtherPaymentReview
                    amountSubmitted={money(submission.amount)}
                    amountSubmittedValue={Number(submission.amount ?? 0)}
                    errorMessages={errorMessages}
                    paymentMethod={submission.payment_method}
                    propertyName={propertyName}
                    referenceNumber=""
                    rejectionReason={submission.rejection_reason}
                    roomName={roomName}
                    status={submission.verification_status}
                    submissionId={submission.id}
                    tenantName={tenantName}
                    typeLabel={typeLabel}
                    variant="request"
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-gray-500">No tenant requests are waiting.</p>
        )}
      </CardContent>
    </Card>
  );
}

function nextMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(year, monthNumber, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-01`;
}

function buildRow(
  submission: SubmissionRecord,
  profiles: Map<string, { id: string; full_name: string | null; phone: string | null }>,
  tenantRecords: Map<string, { id: string; full_name: string; phone: string | null }>,
  signedUrls: Map<string, string>,
  reportedCheckInAmounts: Map<string, { rent: number; deposit: number }>,
  submissionsByCode: Map<string, SubmissionRecord[]>,
) {
  const tenant = submission.tenant_id ? profiles.get(submission.tenant_id) : null;
  const tenantRecord = submission.tenant_record_id ? tenantRecords.get(submission.tenant_record_id) : null;
  const property = single(submission.properties);
  const room = single(submission.rooms);
  const bill = single(submission.rent_bills);
  const application = single(submission.tenant_applications);
  const checkInAmounts = submission.tenant_application_id
    ? reportedCheckInAmounts.get(submission.tenant_application_id)
    : null;
  const receiptUrl = signedUrls.get(submission.id) ?? null;
  const rawLineItems = bill?.rental_invoice_line_items;
  const lineItems = Array.isArray(rawLineItems)
    ? rawLineItems
    : rawLineItems
      ? [rawLineItems]
      : [];
  const extraChargeTotal = lineItems.reduce(
    (total, item) => total + Number(item.amount ?? 0),
    0,
  );
  const invoiceTotal =
    Number(bill?.amount ?? submission.amount ?? 0) +
    Number(bill?.deposit_amount ?? 0) +
    extraChargeTotal;
  const invoiceOutstanding = Math.max(
    invoiceTotal - Number(bill?.paid_amount ?? 0),
    0,
  );
  const rentOutstanding = Math.max(
    Number(bill?.amount ?? submission.amount ?? 0) -
      Math.min(
        Number(bill?.paid_amount ?? 0),
        Number(bill?.amount ?? submission.amount ?? 0),
      ),
    0,
  );
  const depositOutstanding = Math.max(
    Number(bill?.deposit_amount ?? 0),
    0,
  );

  // Other rooms/invoices saved under this same bank code, so the reviewer can
  // cross-check a shared transfer (e.g. one transfer covering two rooms) right
  // on this row, without changing the row's own status colour/badge.
  const code = normalizeCode(submission.reference_number);
  const linkedByCode = code.length >= 4
    ? (submissionsByCode.get(code) ?? [])
        .filter((other) => other.id !== submission.id)
        .map((other) => {
          const otherTenant = other.tenant_id ? profiles.get(other.tenant_id) : null;
          const otherTenantRecord = other.tenant_record_id ? tenantRecords.get(other.tenant_record_id) : null;
          const otherProperty = single(other.properties);
          const otherRoom = single(other.rooms);
          return {
            id: other.id,
            tenantName: otherTenant?.full_name ?? otherTenantRecord?.full_name ?? otherTenant?.phone ?? otherTenantRecord?.phone ?? "Tenant",
            propertyRoom: `${otherProperty?.name ?? "-"} / ${otherRoom?.room_number ?? otherRoom?.name ?? "-"}`,
            amount: money(other.amount),
            status: other.verification_status,
          };
        })
    : [];

  return {
    submissionId: submission.id,
    status: submission.verification_status,
    tenantName: tenant?.full_name ?? tenantRecord?.full_name ?? tenant?.phone ?? tenantRecord?.phone ?? "Tenant",
    propertyName: property?.name ?? "-",
    roomName: room?.room_number ?? room?.name ?? "-",
    billMonth: bill?.bill_month ?? submission.bill_month ?? "-",
    paymentDate: submission.payment_date ?? "",
    amountDue: money(invoiceOutstanding),
    amountSubmitted: money(submission.amount),
    amountSubmittedValue: Number(submission.amount ?? 0),
    otherPayment: isOtherPaymentSubmission(submission)
      ? {
          typeLabel: otherPaymentTypeLabel(submission.payment_type),
          isRequest: isTenantRequestSubmission(submission),
          submittedByStaff: submission.submitted_by_staff_id
            ? profiles.get(submission.submitted_by_staff_id)?.full_name ?? "Staff"
            : null,
        }
      : null,
    paymentPurpose:
      submission.payment_type === "first_month_rental"
        ? "monthly_rent"
        : submission.payment_type,
    invoiceOutstanding,
    rentOutstanding,
    depositOutstanding,
    referenceNumber: submission.reference_number ?? "",
    linkedByCode,
    receiptUrl,
    receiptIsImage: isImagePath(submission.receipt_url),
    verifiedBy: profiles.get(submission.verified_by ?? "")?.full_name ?? submission.verified_by,
    verifiedAt: submission.verified_at,
    rejectionReason: submission.rejection_reason,
    isCheckIn:
      submission.bill_type === "check_in" || Boolean(submission.tenant_application_id),
    checkInSummary:
      application && checkInAmounts
        ? {
            agreedRent: money(Number(application.monthly_rent ?? 0)),
            requiredDeposit: money(
              Number(application.deposit ?? 0) +
                Number(application.utility_deposit ?? 0),
            ),
            reportedRent: money(checkInAmounts.rent),
            reportedDeposit: money(checkInAmounts.deposit),
            note: application.admin_notes,
          }
        : null,
  };
}

function MetricCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Clock;
  label: string;
  value: string | number;
}) {
  return (
    <Card>
      <CardHeader>
        <Icon className="h-5 w-5 text-[#b98a2c]" />
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl">{value}</CardTitle>
      </CardHeader>
    </Card>
  );
}
