import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  getVerifiedDepositPaymentMaps,
  verifiedDepositPaid,
} from "@/lib/invoices/deposit-payments";
import { tenantInvoiceVisibilityCutoffDate } from "@/lib/billing/tenant-invoice-visibility";
import { hasFingerprintEnrollmentAccess } from "@/lib/ttlock/fingerprint-support";
import {
  attachPrepaidElectricityTopUps,
  invoiceTotalsWithPrepaidTopUps,
  type InvoiceChargeLine,
  type VerifiedElectricityTopUp,
} from "@/lib/billing/electricity-top-up-bill-lines";

type Relation<T> = T | T[] | null;

function one<T>(relation: Relation<T>) {
  return Array.isArray(relation) ? (relation[0] ?? null) : relation;
}

function numberValue(value: unknown) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function numberOrNull(value: unknown) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function visiblePaymentSubmissions<
  T extends {
    rent_bill_id: string | null;
    verification_status: string;
    rejection_reason: string | null;
  },
>(submissions: T[]) {
  const pendingBills = new Set<string>();

  return submissions.filter((submission) => {
    if (submission.rejection_reason === "Superseded duplicate submission") {
      return false;
    }

    if (
      submission.rent_bill_id &&
      submission.verification_status === "pending_verification"
    ) {
      if (pendingBills.has(submission.rent_bill_id)) return false;
      pendingBills.add(submission.rent_bill_id);
    }

    return true;
  });
}

async function signedUrl(
  supabase:
    | Awaited<ReturnType<typeof createClient>>
    | ReturnType<typeof createAdminClient>,
  bucket: string,
  path: string | null,
) {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;

  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

export type TenantPortalData = Awaited<ReturnType<typeof getTenantPortalData>>;

export type TenantReferralProgramme = {
  promotionName: string;
  promotionEnds: string;
  referralCode: string;
  rewardAmount: number;
  pendingReferrals: number;
  successfulReferrals: number;
  rewardEarned: number;
  rewardUsed: number;
  availableCredit: number;
  referrals: Array<{
    id: string;
    newTenantName: string;
    status: string;
  }>;
};

export async function getTenantPortalData() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  // Every privileged query below is explicitly scoped from the authenticated
  // profile to its linked tenant and tenancy IDs.
  const dataClient = createAdminClient();
  const [profileResult, tenantRecordsResult, submissionsResult, ticketsResult, documentsResult, applicationsResult, topUpRequestsResult, lockAccessResult] =
    await Promise.all([
      dataClient
        .from("profiles")
        .select(
          "id, full_name, phone, registration_status, identity_type, identity_number",
        )
        .eq("id", user.id)
        .maybeSingle(),
      dataClient
        .from("tenants")
        .select(
          "id, full_name, email, phone, identity_number, status, company_id",
        )
        .eq("profile_id", user.id)
        .order("updated_at", { ascending: false }),
      dataClient
        .from("payment_submissions")
        .select(
          "id, rent_bill_id, tenancy_id, bill_month, bill_type, payment_type, payment_note, amount, payment_date, payment_method, reference_number, receipt_url, verification_status, verified_at, rejection_reason, created_at",
        )
        .eq("tenant_id", user.id)
        .order("created_at", { ascending: false }),
      dataClient
        .from("maintenance_tickets")
        .select(
          "id, ticket_number, category, description, urgency, status, created_at, completed_at, properties(name), rooms(name, room_number), maintenance_attachments(id, bucket_name, file_path, content_type, created_at)",
        )
        .eq("tenant_id", user.id)
        .order("created_at", { ascending: false }),
      dataClient
        .from("tenant_documents")
        .select(
          "id, document_type, file_path, file_name, content_type, verification_status, uploaded_at",
        )
        .eq("tenant_id", user.id)
        .order("uploaded_at", { ascending: false }),
      dataClient
        .from("tenant_applications")
        .select("emergency_contact_name, emergency_contact_number")
        .eq("tenant_id", user.id)
        .order("submitted_at", { ascending: false })
        .limit(1),
      dataClient
        .from("smart_meter_top_up_requests")
        .select(
          "id, tenancy_id, rent_bill_id, bill_month, room_id, meter_id, amount, status, rejection_reason, provider_reference, payment_date, verified_at, credited_at, created_at",
        )
        .eq("tenant_profile_id", user.id)
        .order("created_at", { ascending: false }),
      dataClient
        .from("smart_lock_access_grants")
        .select(
          "id,tenancy_id,access_scope,keyboard_password,credential_state,valid_from,valid_until,smart_lock_devices(provider_lock_name),rooms(name,room_number)",
        )
        .eq("tenant_profile_id", user.id)
        .in("credential_state", ["active", "pending_generation", "revoke_pending"])
        .order("valid_until"),
    ]);

  const tenantRecords = tenantRecordsResult.data ?? [];
  const tenantIds = tenantRecords.map((tenant) => tenant.id);
  let tenancies: Array<{
    id: string;
    tenant_id: string;
    property_id: string | null;
    room_id: string;
    monthly_rent: number | string | null;
    monthly_rental: number | string | null;
    deposit: number | string | null;
    due_day: number | null;
    rent_due_day: number | null;
    start_date: string | null;
    end_date: string | null;
    contract_start: string | null;
    contract_end: string | null;
    check_in_date: string | null;
    checkout_date: string | null;
    status: string;
    billing_status: string | null;
    rental_model: "tenancy" | "monthly_stay";
    created_at: string;
    properties: Relation<{
      name: string;
      property_code: string | null;
      payment_qr_url: string | null;
    }>;
    rooms: Relation<{
      name: string | null;
      room_number: string | null;
      payment_qr_path: string | null;
    }>;
  }> = [];

  if (tenantIds.length) {
    const { data } = await dataClient
      .from("tenancies")
      .select(
        "id, tenant_id, property_id, room_id, monthly_rent, monthly_rental, deposit, due_day, rent_due_day, start_date, end_date, contract_start, contract_end, check_in_date, checkout_date, status, billing_status, rental_model, created_at",
      )
      .in("tenant_id", tenantIds)
      .order("created_at", { ascending: false });
    const rawTenancies = data ?? [];
    const propertyIds = [
      ...new Set(
        rawTenancies
          .map((tenancy) => tenancy.property_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const roomIds = [
      ...new Set(rawTenancies.map((tenancy) => tenancy.room_id)),
    ];
    const [propertiesResult, roomsResult] = await Promise.all([
      propertyIds.length
        ? dataClient
            .from("properties")
            .select("id, name, property_code, payment_qr_url")
            .in("id", propertyIds)
        : Promise.resolve({ data: [] }),
      roomIds.length
        ? dataClient
            .from("rooms")
            .select("id, name, room_number, payment_qr_path")
            .in("id", roomIds)
        : Promise.resolve({ data: [] }),
    ]);
    const propertyNames = new Map(
      (propertiesResult.data ?? []).map((property) => [
        property.id,
        {
          name: property.name,
          property_code: property.property_code,
          payment_qr_url: property.payment_qr_url,
        },
      ]),
    );
    const roomNames = new Map(
      (roomsResult.data ?? []).map((room) => [
        room.id,
        { name: room.name, room_number: room.room_number },
      ]),
    );
    tenancies = rawTenancies.map((tenancy) => ({
      ...tenancy,
      properties: tenancy.property_id
        ? (propertyNames.get(tenancy.property_id) ?? null)
        : null,
      rooms: roomNames.get(tenancy.room_id) ?? null,
    })) as typeof tenancies;
  }

  const activeTenancy =
    tenancies.find(
      (tenancy) =>
        tenancy.status === "active" &&
        !["completed", "terminated"].includes(String(tenancy.billing_status)),
    ) ??
    tenancies[0] ??
    null;
  const tenancyIds = tenancies.map((tenancy) => tenancy.id);
  const tenancyRoomIds = tenancies.map((tenancy) => tenancy.room_id);

  let bills: Array<{
    id: string;
    tenancy_id: string | null;
    property_id: string;
    room_id: string;
    invoice_number: string;
    invoice_date: string;
    issued_at: string;
    retain_until: string;
    bill_month: string;
    due_date: string;
    amount: number | string;
    deposit_amount: number | string;
    paid_amount: number | string;
    status: string;
    created_at: string;
    properties: Relation<{ name: string }>;
    rooms: Relation<{ name: string | null; room_number: string | null }>;
  }> = [];
  let payments: Array<{
    id: string;
    tenancy_id: string;
    rent_bill_id: string | null;
    category: string;
    amount: number | string;
    payment_date: string | null;
    payment_method: string | null;
    reference_number: string | null;
    status: string;
    verified_at: string | null;
    created_at: string;
  }> = [];
  let agreements: Array<{
    id: string;
    tenancy_id: string;
    term_type: string;
    agreement_type: string;
    version_number: number;
    status: string;
    generated_at: string;
    signed_at: string | null;
    pdf_url: string | null;
    term_start_date: string | null;
    term_end_date: string | null;
  }> = [];
  let smartMeters: Array<{
    id: string;
    tenancy_id: string | null;
    tenant_id: string | null;
    room_id: string;
    meter_number: string;
    remaining_credit: number | string;
    remaining_units: number | string;
    total_units: number | string | null;
    unit_label: string;
    connection_status: string;
    power_state: string;
    provider: string;
    rate: number | string;
    status: string;
  }> = [];
  let fingerprintGrants: Array<{
    id: string;
    tenancy_id: string;
    access_scope: string;
    enrollment_code: string;
    credential_state: string;
    valid_from: string | null;
    valid_until: string | null;
    fingerprint_name: string | null;
    smart_lock_devices: Relation<{ provider_lock_name: string | null }>;
  }> = [];
  let ekeyGrants: Array<{
    id: string;
    tenancy_id: string;
    access_scope: string;
    receiver_username: string;
    credential_state: string;
    valid_until: string | null;
    smart_lock_devices: Relation<{ provider_lock_name: string | null }>;
  }> = [];
  let lockDevices: Array<{
    id: string;
    property_id: string | null;
    room_id: string | null;
    access_scope: string;
    sync_status: string;
    provider: string;
    provider_data: Record<string, unknown> | null;
  }> = [];

  const billColumns =
    "id, tenancy_id, property_id, room_id, invoice_number, invoice_date, issued_at, retain_until, bill_month, due_date, amount, deposit_amount, paid_amount, status, created_at, properties(name), rooms(name, room_number)";
  const tenantInvoiceCutoffDate = tenantInvoiceVisibilityCutoffDate();
  const [tenancyBillsResult, directBillsResult] = await Promise.all([
    tenancyIds.length
      ? dataClient
          .from("rent_bills")
          .select(billColumns)
          .in("tenancy_id", tenancyIds)
          // tenant_facing=false marks an admin/accounting-only invoice (e.g. a
          // historical invoice backfilled during QR bank reconciliation for a
          // room this tenant no longer occupies) - it must never appear here.
          .eq("tenant_facing", true)
          .lte("due_date", tenantInvoiceCutoffDate)
          .order("bill_month", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    dataClient
      .from("rent_bills")
      .select(billColumns)
      .eq("tenant_id", user.id)
      .eq("tenant_facing", true)
      .lte("due_date", tenantInvoiceCutoffDate)
      .order("bill_month", { ascending: false }),
  ]);
  const [tenancyOpenResult, directOpenResult] = await Promise.all([
    tenancyIds.length
      ? dataClient
          .from("rent_bills")
          .select(billColumns)
          .in("tenancy_id", tenancyIds)
          .eq("tenant_facing", true)
          .is("removed_at", null)
          .in("status", ["unpaid", "partially_paid"])
          .order("bill_month", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    dataClient
      .from("rent_bills")
      .select(billColumns)
      .eq("tenant_id", user.id)
      .eq("tenant_facing", true)
      .is("removed_at", null)
      .in("status", ["unpaid", "partially_paid"])
      .order("bill_month", { ascending: false }),
  ]);
  // Visible invoices stay 7 days before due date, but unpaid/partial bills
  // are always included so a tenant can attach a rent slip before issued_at.
  bills = Array.from(
    new Map(
      [
        ...(tenancyBillsResult.data ?? []),
        ...(directBillsResult.data ?? []),
        ...(tenancyOpenResult.data ?? []),
        ...(directOpenResult.data ?? []),
      ].map((bill) => [bill.id, bill]),
    ).values(),
  ).sort((left, right) => right.bill_month.localeCompare(left.bill_month)) as typeof bills;
  const depositPaymentMaps = await getVerifiedDepositPaymentMaps(
    dataClient,
    tenancyIds,
    [],
  );
  const billIds = bills.map((bill) => bill.id);
  const lineItemsResult = billIds.length
    ? await dataClient
        .from("rental_invoice_line_items")
        .select("id, rent_bill_id, category, description, amount, smart_meter_top_up_request_id")
        .in("rent_bill_id", billIds)
        .order("created_at", { ascending: true })
    : { data: [], error: null };
  const lineItemsByBill = new Map<string, InvoiceChargeLine[]>();
  for (const item of lineItemsResult.data ?? []) {
    const list = lineItemsByBill.get(item.rent_bill_id) ?? [];
    list.push({
      id: item.id,
      category: item.category,
      description: item.description,
      amount: numberValue(item.amount),
      smartMeterTopUpRequestId: item.smart_meter_top_up_request_id ?? null,
    });
    lineItemsByBill.set(item.rent_bill_id, list);
  }
  const verifiedTopUps = (topUpRequestsResult.data ?? []) as VerifiedElectricityTopUp[];
  const invoiceBills = bills.map((bill) => {
    const amount = numberValue(bill.amount);
    const paidAmount = numberValue(bill.paid_amount);
    const depositAmount = numberValue(bill.deposit_amount);
    const depositPaidAmount = verifiedDepositPaid(depositPaymentMaps, {
      tenancyId: bill.tenancy_id,
      tenantRecordId: null,
      depositAmount,
    });
    const attached = attachPrepaidElectricityTopUps({
      bill: {
        id: bill.id,
        tenancy_id: bill.tenancy_id,
        bill_month: bill.bill_month,
      },
      lineItems: lineItemsByBill.get(bill.id) ?? [],
      topUps: verifiedTopUps,
    });
    const { extraChargeAmount, invoiceTotal, invoicePaidAmount, outstanding } =
      invoiceTotalsWithPrepaidTopUps({
        amount,
        depositAmount,
        paidAmount,
        depositPaidAmount,
        lineItems: attached.lineItems,
        prepaidAddedAmount: attached.prepaidAddedAmount,
        cancelled: ["cancelled", "waived"].includes(String(bill.status)),
      });
    const collectedPaid = paidAmount + depositPaidAmount;
    const invoiceStatus = ["cancelled", "waived"].includes(String(bill.status))
      ? String(bill.status)
      : outstanding <= 0.005
        ? "paid"
        : collectedPaid > 0
          ? "partial"
          : String(bill.status);

    return {
      ...bill,
      amount,
      depositAmount,
      depositPaidAmount,
      extraChargeAmount,
      lineItems: attached.lineItems,
      invoiceTotal,
      paidAmount,
      invoicePaidAmount,
      outstanding,
      invoiceStatus,
    };
  });

  if (tenancyIds.length) {
    const [paymentsResult, agreementsResult, smartMetersResult, fingerprintGrantsResult, propertyLocksResult, roomLocksResult] = await Promise.all([
      dataClient
        .from("payments")
        .select(
          "id, tenancy_id, rent_bill_id, category, amount, payment_date, payment_method, reference_number, status, verified_at, created_at",
        )
        .in("tenancy_id", tenancyIds)
        .order("payment_date", { ascending: false }),
      dataClient
        .from("tenancy_agreements")
        .select(
          "id, tenancy_id, term_type, agreement_type, version_number, status, generated_at, signed_at, pdf_url, term_start_date, term_end_date",
        )
        .in("tenancy_id", tenancyIds)
        .order("generated_at", { ascending: false }),
      dataClient
        .from("smart_meters")
        .select(
          "id, tenancy_id, tenant_id, room_id, meter_number, remaining_credit, remaining_units, total_units, unit_label, connection_status, power_state, provider, rate, status",
        )
        .eq("meter_type", "electricity")
        .eq("status", "active")
        .in("room_id", tenancyRoomIds),
      dataClient
        .from("smart_lock_fingerprint_grants")
        .select(
          "id,tenancy_id,access_scope,enrollment_code,credential_state,valid_from,valid_until,fingerprint_name,smart_lock_devices(provider_lock_name)",
        )
        .eq("tenant_profile_id", user.id)
        .in("tenancy_id", tenancyIds)
        .in("credential_state", [
          "pending_enrollment",
          "active",
          "revoke_pending",
          "revoked",
          "error",
        ])
        .order("created_at", { ascending: false }),
      dataClient
        .from("smart_lock_devices")
        .select("id,property_id,room_id,access_scope,sync_status,provider,provider_data")
        .eq("provider", "ttlock")
        .eq("access_scope", "property_entry")
        .in(
          "property_id",
          tenancies
            .map((tenancy) => tenancy.property_id)
            .filter((id): id is string => Boolean(id)),
        ),
      tenancyRoomIds.length
        ? dataClient
            .from("smart_lock_devices")
            .select("id,property_id,room_id,access_scope,sync_status,provider,provider_data")
            .eq("provider", "ttlock")
            .eq("access_scope", "room_entry")
            .in("room_id", tenancyRoomIds)
        : Promise.resolve({ data: [] }),
    ]);
    payments = (paymentsResult.data ?? []) as typeof payments;
    agreements = (agreementsResult.data ?? []) as typeof agreements;
    smartMeters = (smartMetersResult.data ?? []) as typeof smartMeters;
    fingerprintGrants = (fingerprintGrantsResult.data ?? []) as typeof fingerprintGrants;
    // TTLock app eKeys. Read separately so the portal still loads before the
    // eKey migration is applied (the query then just returns an error).
    const ekeyResult = await dataClient
      .from("smart_lock_ekey_grants")
      .select(
        "id,tenancy_id,access_scope,receiver_username,credential_state,valid_until,smart_lock_devices(provider_lock_name)",
      )
      .eq("tenant_profile_id", user.id)
      .in("tenancy_id", tenancyIds)
      .in("credential_state", ["pending_send", "active", "frozen", "revoke_pending"])
      .order("created_at", { ascending: false });
    ekeyGrants = ekeyResult.error ? [] : ((ekeyResult.data ?? []) as typeof ekeyGrants);
    lockDevices = [
      ...(propertyLocksResult.data ?? []),
      ...(roomLocksResult.data ?? []),
    ] as typeof lockDevices;
  }

  const tickets = await Promise.all(
    (ticketsResult.data ?? []).map(async (ticket) => {
      const attachments = await Promise.all(
        (ticket.maintenance_attachments ?? []).map(async (attachment) => ({
          ...attachment,
          signedUrl: await signedUrl(
            dataClient,
            attachment.bucket_name || "maintenance-attachments",
            attachment.file_path,
          ),
        })),
      );
      return {
        ...ticket,
        propertyName: one(ticket.properties)?.name ?? "Property",
        roomName:
          one(ticket.rooms)?.room_number ??
          one(ticket.rooms)?.name ??
          "Room",
        attachments,
      };
    }),
  );

  const documents = await Promise.all(
    (documentsResult.data ?? []).map(async (document) => ({
      ...document,
      signedUrl: await signedUrl(
        dataClient,
        "tenant-documents",
        document.file_path,
      ),
    })),
  );
  const submissions = await Promise.all(
    visiblePaymentSubmissions(submissionsResult.data ?? []).map(
      async (submission) => ({
        ...submission,
        amount: numberValue(submission.amount),
        signedReceiptUrl: await signedUrl(
          dataClient,
          "payment-receipts",
          submission.receipt_url,
        ),
      }),
    ),
  );

  const portalTenancies = await Promise.all(
    tenancies
      .filter(
        (tenancy) =>
          tenancy.status === "active" &&
          !["completed", "terminated"].includes(
            String(tenancy.billing_status),
          ),
      )
      .map(async (tenancy) => {
        const tenancyProperty = one(tenancy.properties);
        const tenancyRoom = one(tenancy.rooms);
        const electricityMeter = smartMeters.find(
          (meter) =>
            meter.tenancy_id === tenancy.id || meter.room_id === tenancy.room_id,
        );
        const tenancyQrUrl = await signedUrl(
          dataClient,
          "room-payment-qr",
          tenancyRoom?.payment_qr_path ?? null,
        );
        const tenancyOutstanding = invoiceBills
          .filter(
            (bill) =>
              bill.tenancy_id === tenancy.id &&
              !["draft", "paid", "cancelled", "waived"].includes(
                bill.invoiceStatus,
              ),
          )
          .reduce(
            (total, bill) =>
              total + bill.outstanding,
            0,
          );

        return {
          id: tenancy.id,
          tenantId: tenancy.tenant_id,
          roomId: tenancy.room_id,
          propertyName: tenancyProperty?.name ?? "Property",
          propertyCode: tenancyProperty?.property_code ?? null,
          roomName:
            tenancyRoom?.room_number ?? tenancyRoom?.name ?? "Room",
          monthlyRent: numberValue(
            tenancy.monthly_rental ?? tenancy.monthly_rent,
          ),
          deposit: numberValue(tenancy.deposit),
          dueDay: tenancy.rent_due_day ?? tenancy.due_day,
          checkIn:
            tenancy.check_in_date ??
            tenancy.contract_start ??
            tenancy.start_date,
          contractEnd:
            tenancy.contract_end ??
            tenancy.end_date ??
            tenancy.checkout_date,
          status: tenancy.status,
          rentalModel: tenancy.rental_model,
          outstandingAmount: tenancyOutstanding,
          paymentQrUrl:
            tenancyQrUrl ?? tenancyProperty?.payment_qr_url ?? null,
          electricityMeter: electricityMeter
            ? {
                id: electricityMeter.id,
                meterNumber: electricityMeter.meter_number,
                remainingUnits: numberValue(electricityMeter.remaining_units),
                remainingCredit: numberOrNull(electricityMeter.remaining_credit),
                totalUnits: numberOrNull(electricityMeter.total_units),
                unitLabel: electricityMeter.unit_label,
                connectionStatus: electricityMeter.connection_status,
                powerState: electricityMeter.power_state,
                provider: electricityMeter.provider,
                rate: numberValue(electricityMeter.rate),
              }
            : null,
          canRequestFingerprint: hasFingerprintEnrollmentAccess(
            lockDevices.filter(
              (device) =>
                device.room_id === tenancy.room_id
                || (
                  device.access_scope === "property_entry"
                  && device.property_id === tenancy.property_id
                ),
            ),
          ),
          fingerprintGrants: fingerprintGrants
            .filter((grant) => grant.tenancy_id === tenancy.id)
            .map((grant) => ({
              id: grant.id,
              tenancyId: grant.tenancy_id,
              accessScope: grant.access_scope,
              enrollmentCode: grant.enrollment_code,
              state: grant.credential_state,
              validUntil: grant.valid_until,
              lockName:
                one(grant.smart_lock_devices)?.provider_lock_name?.trim() ?? "TTLock",
            })),
          ekeyGrants: ekeyGrants
            .filter((grant) => grant.tenancy_id === tenancy.id)
            .map((grant) => ({
              id: grant.id,
              accessScope: grant.access_scope,
              account: grant.receiver_username,
              state: grant.credential_state,
              validUntil: grant.valid_until,
              lockName:
                one(grant.smart_lock_devices)?.provider_lock_name?.trim() ?? "TTLock",
            })),
        };
      }),
  );
  const currentPortalTenancy =
    portalTenancies.find((tenancy) => tenancy.id === activeTenancy?.id) ??
    portalTenancies[0] ??
    null;
  const currentTenant =
    tenantRecords.find((tenant) => tenant.id === activeTenancy?.tenant_id) ??
    tenantRecords[0] ??
    null;
  const profile = profileResult.data;
  const tenantApplication = applicationsResult.data?.[0] ?? null;
  const outstandingAmount = invoiceBills
    .filter(
      (bill) =>
        !["draft", "paid", "cancelled", "waived"].includes(
          bill.invoiceStatus,
        ),
    )
    .reduce(
      (total, bill) => total + bill.outstanding,
      0,
    );

  let referralProgramme: TenantReferralProgramme | null = null;
  if (currentTenant && currentPortalTenancy) {
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kuala_Lumpur",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const [referralsResult, creditsResult, promotionResult] =
      await Promise.all([
        dataClient
          .from("tenant_referrals")
          .select("id, referred_application_id, status, reward_amount, registration_date")
          .eq("referrer_tenant_id", currentTenant.id)
          .order("registration_date", { ascending: false }),
        dataClient
          .from("rental_credits")
          .select("id, original_amount, remaining_amount, status")
          .eq("tenant_id", currentTenant.id),
        dataClient
          .from("referral_promotions")
          .select("promotion_name, reward_amount, end_date")
          .eq("company_id", currentTenant.company_id)
          .eq("enabled", true)
          .lte("start_date", today)
          .gte("end_date", today)
          .order("start_date", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

    const referralRows = referralsResult.data ?? [];
    const applicationIds = referralRows.map(
      (referral) => referral.referred_application_id,
    );
    const { data: referredApplications } = applicationIds.length
      ? await dataClient
          .from("tenant_applications")
          .select("id, full_name")
          .in("id", applicationIds)
      : { data: [] };
    const applicationNames = new Map(
      (referredApplications ?? []).map((application) => [
        application.id,
        application.full_name,
      ]),
    );
    const creditRows = creditsResult.data ?? [];
    const creditIds = creditRows.map((credit) => credit.id);
    const { data: creditApplications } = creditIds.length
      ? await dataClient
          .from("rental_credit_applications")
          .select("credit_id, amount")
          .in("credit_id", creditIds)
      : { data: [] };

    const referralPhone = (currentTenant.phone ?? profile?.phone ?? "").trim();
    if (referralPhone && promotionResult.data) {
      referralProgramme = {
        promotionName: promotionResult.data.promotion_name,
        promotionEnds: promotionResult.data.end_date,
        referralCode: referralPhone,
        rewardAmount: numberValue(promotionResult.data.reward_amount),
        pendingReferrals: referralRows.filter(
          (referral) => referral.status === "pending",
        ).length,
        successfulReferrals: referralRows.filter((referral) =>
          ["approved", "reward_applied"].includes(referral.status),
        ).length,
        rewardEarned: referralRows
          .filter((referral) =>
            ["approved", "reward_applied"].includes(referral.status),
          )
          .reduce(
            (total, referral) => total + numberValue(referral.reward_amount),
            0,
          ),
        rewardUsed: (creditApplications ?? []).reduce(
          (total, application) => total + numberValue(application.amount),
          0,
        ),
        availableCredit: creditRows.reduce(
          (total, credit) => total + numberValue(credit.remaining_amount),
          0,
        ),
        referrals: referralRows.map((referral) => ({
          id: referral.id,
          newTenantName:
            applicationNames.get(referral.referred_application_id) ??
            "New tenant",
          status: referral.status,
        })),
      };
    }
  }

  return {
    userId: user.id,
    profile: {
      fullName:
        currentTenant?.full_name ??
        profile?.full_name ??
        user.user_metadata?.full_name ??
        "Tenant",
      phone: currentTenant?.phone ?? profile?.phone ?? user.phone ?? null,
      email: currentTenant?.email ?? null,
      identityType: profile?.identity_type ?? "ic",
      identityNumber:
        currentTenant?.identity_number ?? profile?.identity_number ?? null,
      emergencyContactName:
        tenantApplication?.emergency_contact_name ?? null,
      emergencyContactNumber:
        tenantApplication?.emergency_contact_number ?? null,
      registrationStatus: profile?.registration_status ?? "approved",
    },
    hasTenancy: portalTenancies.length > 0,
    tenancy: currentPortalTenancy,
    tenancies: portalTenancies,
    outstandingAmount,
    bills: invoiceBills.map((bill) => ({
      ...bill,
      propertyName: one(bill.properties)?.name ?? "Property",
      roomName:
        one(bill.rooms)?.room_number ?? one(bill.rooms)?.name ?? "Room",
      verifiedReceipts: submissions
        .filter(
          (submission) =>
            submission.rent_bill_id === bill.id &&
            submission.verification_status === "verified" &&
            Boolean(submission.signedReceiptUrl),
        )
        .map((submission) => ({
          id: submission.id,
          amount: submission.amount,
          paymentDate: submission.payment_date,
          fileName:
            submission.receipt_url?.split("/").at(-1) ??
            "Payment receipt",
          signedUrl: submission.signedReceiptUrl,
        })),
    })),
    payments: payments.map((payment) => ({
      ...payment,
      amount: numberValue(payment.amount),
    })),
    submissions,
    topUpRequests: (topUpRequestsResult.data ?? []).map((request) => ({
      ...request,
      amount: numberValue(request.amount),
    })),
    lockAccess: (lockAccessResult.data ?? []).map((grant) => ({
      id: grant.id,
      tenancyId: grant.tenancy_id,
      accessScope: grant.access_scope,
      passcode: grant.keyboard_password,
      state: grant.credential_state,
      validFrom: grant.valid_from,
      validUntil: grant.valid_until,
      lockName:
        one(grant.smart_lock_devices)?.provider_lock_name?.trim() ?? "TTLock",
      roomName:
        one(grant.rooms)?.room_number ?? one(grant.rooms)?.name ?? null,
    })),
    tickets,
    documents,
    agreements,
    referralProgramme,
  };
}
