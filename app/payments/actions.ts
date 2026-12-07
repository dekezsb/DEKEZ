"use server";

import { checkPaymentDate } from "@/lib/payments/payment-date";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { getCurrentUser } from "@/lib/data/organization";
import { pickOldestOpenRentBill } from "@/lib/payments/open-rent-bill";
import { type PaymentPurpose } from "@/lib/payments/payment-purpose";
import {
  inferUploadType,
  registrationUploadTypes,
} from "@/lib/registration/upload-files";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

function textValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function numberValue(formData: FormData, key: string) {
  const value = Number(textValue(formData, key));
  return Number.isFinite(value) ? value : 0;
}

export async function createPayment(formData: FormData) {
  await requireRole(["super_admin", "admin"], {
    module: "payments",
    level: "manage",
  });

  const user = await getCurrentUser();
  const tenantId = textValue(formData, "tenantId");
  const tenancyId = textValue(formData, "tenancyId");
  const category = textValue(formData, "category");
  const amount = numberValue(formData, "amount");
  const paymentDateCheck = checkPaymentDate(textValue(formData, "paymentDate"));
  if (!paymentDateCheck.ok) redirect(`/payments?error=${paymentDateCheck.error}`);
  const paymentDate = paymentDateCheck.date;
  const paymentMethod = textValue(formData, "paymentMethod") || "cash";
  const referenceNumber = textValue(formData, "referenceNumber");
  const notes = textValue(formData, "notes");

  if (!user || !tenantId || !category || amount <= 0) {
    redirect("/payments?error=missing");
  }

  const supabase = await createClient();
  let tenancy:
    | {
        id: string;
        company_id: string;
        organization_id: string | null;
        tenant_id: string;
        property_id: string;
        unit_id: string | null;
        room_id: string;
        deposit: number | null;
      }
    | null = null;

  if (tenancyId) {
    const { data } = await supabase
      .from("tenancies")
      .select("id, company_id, organization_id, tenant_id, property_id, unit_id, room_id, deposit")
      .eq("id", tenancyId)
      .maybeSingle();
    tenancy = data;
  } else {
    const { data } = await supabase
      .from("tenancies")
      .select("id, company_id, organization_id, tenant_id, property_id, unit_id, room_id, deposit")
      .eq("tenant_id", tenantId)
      .eq("status", "active")
      .maybeSingle();
    tenancy = data;
  }

  if (!tenancy) {
    redirect("/payments?error=tenancy");
  }

  if (category === "deposit") {
    const { data: existingDeposits } = await supabase
      .from("payments")
      .select("amount")
      .eq("tenancy_id", tenancy.id)
      .eq("category", "deposit")
      .eq("status", "confirmed");
    const received = (existingDeposits ?? []).reduce(
      (total, payment) => total + Number(payment.amount ?? 0),
      0,
    );
    const remainingDeposit = Math.max(Number(tenancy.deposit ?? 0) - received, 0);

    if (amount > remainingDeposit + 0.005) {
      redirect("/payments?error=deposit_amount");
    }
  }

  const { data: tenant } = await supabase
    .from("tenants")
    .select("profile_id")
    .eq("id", tenancy.tenant_id)
    .maybeSingle();

  const { error } = await supabase.from("payments").insert({
    company_id: tenancy.company_id,
    organization_id: tenancy.organization_id ?? null,
    tenant_id: tenant?.profile_id ?? null,
    tenancy_id: tenancy.id,
    property_id: tenancy.property_id,
    unit_id: tenancy.unit_id,
    room_id: tenancy.room_id,
    category,
    amount,
    payment_date: paymentDate,
    payment_method: paymentMethod,
    reference_number: referenceNumber || null,
    notes: notes || null,
    status: "confirmed",
    recorded_by: user.id,
    verified_by: user.id,
    verified_at: new Date().toISOString(),
  });

  if (error) {
    redirect("/payments?error=create");
  }

  revalidatePath("/payments");
  revalidatePath("/dashboard");
  revalidatePath("/properties");
  redirect("/payments?created=1");
}

async function getAdmin() {
  try {
    return createAdminClient();
  } catch {
    return createClient();
  }
}

function fileValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return value instanceof File && value.size > 0 ? value : null;
}

export async function uploadMonthlyPaymentProof(formData: FormData) {
  await requireRole(["tenant"], {
    module: "payments",
    level: "manage",
  });

  const user = await getCurrentUser();
  const rentBillId = textValue(formData, "rentBillId");
  const amount = numberValue(formData, "amount");
  const paymentPurpose: PaymentPurpose = "monthly_rent";
  const paymentMethod = textValue(formData, "paymentMethod") || "bank_transfer";
  const allowedTenantPaymentMethods = [
    "bank_transfer",
    "duitnow",
    "online_payment",
    "other",
  ];
  const receipt = fileValue(formData, "receipt");

  if (
    !user ||
    amount <= 0 ||
    !receipt ||
    !allowedTenantPaymentMethods.includes(paymentMethod)
  ) {
    redirect("/payments?error=proof_missing");
  }

  // The browser shrinks photos before sending. This catches a file that still
  // is not usable, with a clear message instead of a generic upload failure.
  const receiptType = inferUploadType(receipt.name, receipt.type);
  if (!(registrationUploadTypes as readonly string[]).includes(receiptType)) {
    redirect("/payments?error=proof_file_type");
  }
  if (receipt.size > 3.5 * 1024 * 1024) {
    redirect("/payments?error=proof_file_size");
  }

  const supabase = await getAdmin();
  const { data: tenantRecords } = await supabase
    .from("tenants")
    .select("id")
    .eq("profile_id", user.id);
  const tenantIds = (tenantRecords ?? []).map((tenant) => tenant.id);

  if (!tenantIds.length) {
    redirect("/payments?error=proof_missing");
  }

  const { data: tenancies } = await supabase
    .from("tenancies")
    .select("id, property_id, unit_id, room_id, status, checkout_date")
    .in("tenant_id", tenantIds);
  const tenancyIds = (tenancies ?? []).map((tenancy) => tenancy.id);

  if (!tenancyIds.length) {
    redirect("/payments?error=proof_missing");
  }

  const activeTenancies = (tenancies ?? []).filter(
    (tenancy) =>
      tenancy.status === "active" && tenancy.checkout_date == null,
  );
  const requestedTenancyId = textValue(formData, "tenancyId");
  const requestedTenancy = requestedTenancyId
    ? activeTenancies.find((tenancy) => tenancy.id === requestedTenancyId)
    : activeTenancies.length === 1
      ? activeTenancies[0]
      : null;

  const billSelect =
    "id, tenancy_id, tenant_id, property_id, unit_id, room_id, bill_month, due_date, issued_at, amount, deposit_amount, paid_amount, status, tenant_facing, removed_at, invoice_number";
  const requestedBill = rentBillId
    ? (
        await supabase
          .from("rent_bills")
          .select(billSelect)
          .eq("id", rentBillId)
          .in("tenancy_id", tenancyIds)
          .maybeSingle()
      ).data
    : null;
  if (rentBillId && !requestedBill) {
    redirect("/payments?error=proof_missing");
  }

  const targetTenancyIdForLookup =
    requestedBill?.tenancy_id ?? requestedTenancy?.id ?? null;
  if (!targetTenancyIdForLookup) {
    redirect("/payments?error=proof_missing");
  }

  const { data: openRows } = await supabase
    .from("rent_bills")
    .select(billSelect)
    .eq("tenancy_id", targetTenancyIdForLookup)
    .is("removed_at", null)
    .eq("tenant_facing", true)
    .order("bill_month", { ascending: true });
  const oldestOpen = pickOldestOpenRentBill(openRows ?? []);
  // Prefer the invoice the tenant chose when it is still open; otherwise
  // attach to the oldest unpaid/partial bill even if issued_at is in the future.
  const bill =
    requestedBill && pickOldestOpenRentBill([requestedBill])
      ? requestedBill
      : oldestOpen;
  const unassignedTenancy = !bill ? requestedTenancy : null;
  if (!bill && !unassignedTenancy) {
    redirect("/payments?error=proof_missing");
  }

  if (bill && ["cancelled", "waived"].includes(String(bill.status))) {
    redirect("/payments?error=proof_closed");
  }

  if (bill) {
    const rentOutstanding = Math.max(
      Number(bill.amount ?? 0) - Number(bill.paid_amount ?? 0),
      0,
    );
    if (rentOutstanding <= 0.005) {
      redirect("/payments?error=proof_closed");
    }

    const { data: existingSubmission } = await supabase
      .from("payment_submissions")
      .select("id")
      .eq("rent_bill_id", bill.id)
      .eq("verification_status", "pending_verification")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingSubmission) {
      redirect("/payments?proof=1");
    }
  } else if (unassignedTenancy) {
    const { data: existingUnassigned } = await supabase
      .from("payment_submissions")
      .select("id")
      .eq("tenancy_id", unassignedTenancy.id)
      .eq("bill_type", "monthly_rent")
      .is("rent_bill_id", null)
      .eq("verification_status", "pending_verification")
      .limit(1)
      .maybeSingle();
    if (existingUnassigned) {
      redirect("/payments?proof=1");
    }
  }

  const proofDateCheck = checkPaymentDate(textValue(formData, "paymentDate"));
  if (!proofDateCheck.ok) {
    redirect(`/payments?error=${proofDateCheck.error}`);
  }

  const targetTenancyId = bill?.tenancy_id ?? unassignedTenancy!.id;
  const targetPropertyId = bill?.property_id ?? unassignedTenancy!.property_id;
  const targetUnitId = bill?.unit_id ?? unassignedTenancy!.unit_id;
  const targetRoomId = bill?.room_id ?? unassignedTenancy!.room_id;
  const safeName = receipt.name.replace(/[^a-zA-Z0-9._-]/g, "-");
  const path = `${user.id}/${bill?.id ?? "unassigned"}/${paymentPurpose}-${Date.now()}-${safeName}`;
  const bytes = Buffer.from(await receipt.arrayBuffer());
  const { error: uploadError } = await supabase.storage.from("payment-receipts").upload(path, bytes, {
    contentType: receiptType,
    upsert: true,
  });

  if (uploadError) {
    redirect("/payments?error=proof_upload");
  }

  const { data: submission, error } = await supabase
    .from("payment_submissions")
    .insert({
      tenant_id: user.id,
      tenancy_id: targetTenancyId,
      rent_bill_id: bill?.id ?? null,
      property_id: targetPropertyId,
      unit_id: targetUnitId,
      room_id: targetRoomId,
      bill_month: bill?.bill_month ?? null,
      bill_type: "monthly_rent",
      payment_type: paymentPurpose,
      amount,
      payment_date: proofDateCheck.date,
      payment_method: paymentMethod,
      reference_number: textValue(formData, "referenceNumber") || null,
      receipt_url: path,
      verification_status: "pending_verification",
    })
    .select("id")
    .single();

  if (error || !submission) {
    await supabase.storage.from("payment-receipts").remove([path]);
    if (error?.code === "23505") {
      redirect("/payments?proof=1");
    }
    redirect("/payments?error=proof_create");
  }

  await supabase.from("payment_attachments").insert({
    payment_submission_id: submission.id,
    tenant_id: user.id,
    file_path: path,
    file_name: receipt.name,
    content_type: receiptType,
  });

  if (bill) {
    await supabase
      .from("rent_bills")
      .update({ status: "payment_submitted", updated_at: new Date().toISOString() })
      .eq("id", bill.id);
  }

  revalidatePath("/payments");
  revalidatePath("/payment-verification");
  revalidatePath("/rent-due-tracker");
  revalidatePath("/dashboard");
  redirect("/payments?proof=1");
}
