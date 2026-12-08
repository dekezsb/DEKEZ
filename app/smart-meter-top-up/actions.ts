"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { getCurrentUser } from "@/lib/data/organization";
import {
  hasElectricityTopUpAccess,
  isValidElectricityTopUpAmount,
} from "@/lib/smart-meter/top-up-access";
import { createAdminClient } from "@/lib/supabase/admin";

const allowedSlipTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

function textValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function fileValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return value instanceof File && value.size > 0 ? value : null;
}

function topUpResult(result: string) {
  return `/dashboard?${result}`;
}

// Tenants top up from the separate "Other requests" page, so results go back there.
function tenantTopUpResult(result: string) {
  return `/dashboard/requests?${result}`;
}

function malaysiaToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
  }).format(new Date());
}

async function requireElectricityTopUpMeter(
  supabase: ReturnType<typeof createAdminClient>,
  tenancy: { property_id: string; room_id: string },
  resultUrl: (result: string) => string = topUpResult,
) {
  const { data: meter } = await supabase
    .from("smart_meters")
    .select("id, provider")
    .eq("room_id", tenancy.room_id)
    .eq("meter_type", "electricity")
    .eq("provider", "ttlock")
    .eq("status", "active")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (
    !hasElectricityTopUpAccess({
      provider: meter?.provider,
      hasElectricityMeter: Boolean(meter?.id),
    })
  ) {
    redirect(resultUrl("topup_error=access"));
  }

  return meter;
}


export async function submitSmartMeterTopUp(formData: FormData) {
  await requireRole(["tenant"], {
    module: "payments",
    level: "manage",
  });

  const user = await getCurrentUser();
  const tenancyId = textValue(formData, "tenancyId");
  const amount = Number(textValue(formData, "amount"));
  const slip = fileValue(formData, "paymentSlip");

  if (
    !user ||
    !tenancyId ||
    !isValidElectricityTopUpAmount(amount) ||
    !slip ||
    slip.size > 5 * 1024 * 1024 ||
    !allowedSlipTypes.has(slip.type)
  ) {
    redirect(tenantTopUpResult("topup_error=invalid"));
  }

  const supabase = createAdminClient();
  const { data: tenancy } = await supabase
    .from("tenancies")
    .select("id, tenant_id, property_id, room_id, status, billing_status")
    .eq("id", tenancyId)
    .maybeSingle();

  if (
    !tenancy ||
    tenancy.status !== "active" ||
    ["completed", "terminated"].includes(String(tenancy.billing_status))
  ) {
    redirect(tenantTopUpResult("topup_error=tenancy"));
  }

  const meter = await requireElectricityTopUpMeter(supabase, tenancy, tenantTopUpResult);

  const [{ data: tenant }, { data: existingRequest }] =
    await Promise.all([
      supabase
        .from("tenants")
        .select("id, profile_id")
        .eq("id", tenancy.tenant_id)
        .eq("profile_id", user.id)
        .maybeSingle(),
      supabase
        .from("smart_meter_top_up_requests")
        .select("id")
        .eq("tenant_profile_id", user.id)
        .eq("room_id", tenancy.room_id)
        .in("status", [
          "pending_verification",
          "approved_awaiting_top_up",
        ])
        .limit(1)
        .maybeSingle(),
    ]);

  if (!tenant || existingRequest) {
    redirect(
      tenantTopUpResult(existingRequest ? "topup_error=pending" : "topup_error=access"),
    );
  }

  const safeName = slip.name.replace(/[^a-zA-Z0-9._-]/g, "-");
  const path = `${user.id}/${tenancy.room_id}/${Date.now()}-${safeName}`;
  const { error: uploadError } = await supabase.storage
    .from("smart-meter-top-up-slips")
    .upload(path, Buffer.from(await slip.arrayBuffer()), {
      contentType: slip.type,
      upsert: false,
    });

  if (uploadError) {
    redirect(tenantTopUpResult("topup_error=upload"));
  }

  const { data: createdRequest, error: createError } = await supabase
    .from("smart_meter_top_up_requests")
    .insert({
      property_id: tenancy.property_id,
      room_id: tenancy.room_id,
      tenancy_id: tenancy.id,
      tenant_record_id: tenant.id,
      tenant_profile_id: user.id,
      submitted_by: user.id,
      meter_id: meter?.id ?? null,
      amount,
      payment_date: malaysiaToday(),
      payment_slip_path: path,
      payment_slip_name: slip.name,
      payment_slip_type: slip.type,
      status: "pending_verification",
    })
    .select("id")
    .maybeSingle();

  if (createError || !createdRequest) {
    await supabase.storage.from("smart-meter-top-up-slips").remove([path]);
    redirect(tenantTopUpResult("topup_error=create"));
  }

  await supabase.from("audit_logs").insert({
    actor_profile_id: user.id,
    action: "electricity_topup_submitted",
    entity_table: "smart_meter_top_up_requests",
    entity_id: createdRequest.id,
    metadata: {
      tenancy_id: tenancy.id,
      room_id: tenancy.room_id,
      tenant_profile_id: user.id,
      amount,
      assisted: false,
    },
  });

  revalidatePath("/dashboard");
  revalidatePath("/verification");
  redirect(tenantTopUpResult("topup_submitted=1"));
}

/**
 * Staff-assisted version of submitSmartMeterTopUp: for tenants who can't (or
 * don't know how to) submit their own electricity top-up slip. Staff pick
 * the tenant's active tenancy, enter the amount, and attach a photo of the
 * bank-in slip on the tenant's behalf. It lands in the same
 * pending_verification queue as a tenant's own submission, so the normal
 * Verification review and meter-crediting steps still apply afterwards.
 */
export async function submitSmartMeterTopUpForTenant(formData: FormData) {
  await requireRole(
    ["super_admin", "admin", "technician", "maintenance_staff", "cleaning_staff"],
    {
      module: "claims",
      level: "manage",
    },
  );

  const user = await getCurrentUser();
  const tenancyId = textValue(formData, "tenancyId");
  const amount = Number(textValue(formData, "amount"));
  const slip = fileValue(formData, "paymentSlip");

  if (
    !user ||
    !tenancyId ||
    !isValidElectricityTopUpAmount(amount) ||
    !slip ||
    slip.size > 5 * 1024 * 1024 ||
    !allowedSlipTypes.has(slip.type)
  ) {
    redirect(topUpResult("topup_error=invalid"));
  }

  const supabase = createAdminClient();
  const { data: tenancy } = await supabase
    .from("tenancies")
    .select("id, tenant_id, property_id, room_id, status, billing_status")
    .eq("id", tenancyId)
    .maybeSingle();

  if (
    !tenancy ||
    tenancy.status !== "active" ||
    ["completed", "terminated"].includes(String(tenancy.billing_status))
  ) {
    redirect(topUpResult("topup_error=tenancy"));
  }

  const meter = await requireElectricityTopUpMeter(supabase, tenancy);

  const { data: tenant } = await supabase
    .from("tenants")
    .select("id, profile_id")
    .eq("id", tenancy.tenant_id)
    .maybeSingle();

  if (!tenant) {
    redirect(topUpResult("topup_error=tenancy"));
  }

  // Keyed the same way as the database's own one-open-request constraint
  // (tenant + room, not tenancy), so a tenant whose tenancy was renewed to a
  // new tenancy_id still gets the friendly "already pending" message instead
  // of a raw database error.
  const { data: existingRequest } = await supabase
    .from("smart_meter_top_up_requests")
    .select("id")
    .eq("tenant_profile_id", tenant.profile_id)
    .eq("room_id", tenancy.room_id)
    .in("status", ["pending_verification", "approved_awaiting_top_up"])
    .limit(1)
    .maybeSingle();

  if (existingRequest) {
    redirect(topUpResult("topup_error=pending"));
  }

  const safeName = slip.name.replace(/[^a-zA-Z0-9._-]/g, "-");
  const path = `${tenant.profile_id}/${tenancy.room_id}/${Date.now()}-${safeName}`;
  const { error: uploadError } = await supabase.storage
    .from("smart-meter-top-up-slips")
    .upload(path, Buffer.from(await slip.arrayBuffer()), {
      contentType: slip.type,
      upsert: false,
    });

  if (uploadError) {
    redirect(topUpResult("topup_error=upload"));
  }

  const { data: createdRequest, error: createError } = await supabase
    .from("smart_meter_top_up_requests")
    .insert({
      property_id: tenancy.property_id,
      room_id: tenancy.room_id,
      tenancy_id: tenancy.id,
      tenant_record_id: tenant.id,
      tenant_profile_id: tenant.profile_id,
      submitted_by: user.id,
      meter_id: meter?.id ?? null,
      amount,
      payment_date: malaysiaToday(),
      payment_slip_path: path,
      payment_slip_name: slip.name,
      payment_slip_type: slip.type,
      status: "pending_verification",
    })
    .select("id")
    .maybeSingle();

  if (createError || !createdRequest) {
    await supabase.storage.from("smart-meter-top-up-slips").remove([path]);
    redirect(topUpResult("topup_error=create"));
  }

  await supabase.from("audit_logs").insert({
    actor_profile_id: user.id,
    action: "electricity_topup_submitted",
    entity_table: "smart_meter_top_up_requests",
    entity_id: createdRequest.id,
    metadata: {
      tenancy_id: tenancy.id,
      room_id: tenancy.room_id,
      tenant_profile_id: tenant.profile_id,
      amount,
      assisted: true,
    },
  });

  revalidatePath("/dashboard");
  revalidatePath("/verification");
  redirect(topUpResult("topup_submitted=1"));
}
