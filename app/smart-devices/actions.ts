"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { getCurrentUser } from "@/lib/data/organization";
import { createAdminClient } from "@/lib/supabase/admin";
import { reconcileSmartLockAccessForTenancy } from "@/lib/ttlock/access";
import { getTTLockConfigStatus } from "@/lib/ttlock/client";
import { MANUAL_ASSIGNMENT_SOURCE, validateAssignment } from "@/lib/ttlock/device-discovery";
import { syncTTLockDevicesAndMeters } from "@/lib/ttlock/device-sync";
import { reconcileEKeyAndMeterForTenancy } from "@/lib/ttlock/tenancy-extras";
import {
  prepareFingerprintEnrollment,
  syncFingerprintEnrollments,
} from "@/lib/ttlock/fingerprint";

function textValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export async function syncTTLockDevices() {
  await requireRole(["super_admin"], { module: "properties", level: "manage" });

  if (!getTTLockConfigStatus().complete) {
    redirect("/smart-devices?error=credentials");
  }

  let matched = 0;
  let discovered = 0;
  let metersSynced = 0;
  let metersDiscovered = 0;
  let autoLinkedLocks = 0;
  let autoLinkedMeters = 0;
  let autoLinkSkipped = 0;

  try {
    const summary = await syncTTLockDevicesAndMeters();
    matched = summary.matched;
    discovered = summary.discovered;
    metersSynced = summary.metersSynced;
    metersDiscovered = summary.metersDiscovered;
    autoLinkedLocks = summary.autoLinkedLocks;
    autoLinkedMeters = summary.autoLinkedMeters;
    autoLinkSkipped = summary.autoLinkSkipped;
  } catch (error) {
    console.error("TTLock device sync failed", error);
    redirect("/smart-devices?error=sync");
  }

  revalidatePath("/smart-devices");
  redirect(
    `/smart-devices?synced=${matched}&discovered=${discovered}&metersSynced=${metersSynced}&metersDiscovered=${metersDiscovered}&autoLinkedLocks=${autoLinkedLocks}&autoLinkedMeters=${autoLinkedMeters}&autoLinkSkipped=${autoLinkSkipped}`,
  );
}

async function loadAssignmentOptions() {
  const admin = createAdminClient();
  const [{ data: properties, error: propertyError }, { data: rooms, error: roomError }] =
    await Promise.all([
      admin.from("properties").select("id,name,property_code").order("name"),
      admin.from("rooms").select("id,property_id,name,room_number").order("room_number"),
    ]);
  if (propertyError) throw propertyError;
  if (roomError) throw roomError;
  return {
    properties: properties ?? [],
    rooms: rooms ?? [],
  };
}

export async function assignTTLockDevice(formData: FormData) {
  await requireRole(["super_admin"], { module: "properties", level: "manage" });
  const deviceId = textValue(formData, "deviceId");
  const propertyId = textValue(formData, "propertyId");
  const accessScope = textValue(formData, "accessScope") === "property_entry"
    ? "property_entry" as const
    : "room_entry" as const;
  const roomId = accessScope === "property_entry" ? "" : textValue(formData, "roomId");
  if (!deviceId) redirect("/smart-devices?error=assign");

  try {
    const options = await loadAssignmentOptions();
    const result = validateAssignment({
      propertyId,
      roomId,
      accessScope,
      properties: options.properties,
      rooms: options.rooms,
    });
    if (!result.ok) redirect(`/smart-devices?error=assign`);
    const admin = createAdminClient();
    const { error } = await admin
      .from("smart_lock_devices")
      .update({
        property_id: result.property.id,
        room_id: result.room?.id ?? null,
        access_scope: accessScope,
        assignment_source: MANUAL_ASSIGNMENT_SOURCE,
        auto_linked_at: null,
        auto_link_skip_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", deviceId);
    if (error) throw error;
  } catch (error) {
    console.error("TTLock lock assignment failed", error);
    redirect("/smart-devices?error=assign");
  }

  revalidatePath("/smart-devices");
  redirect("/smart-devices?assigned=lock");
}

export async function assignTTLockMeter(formData: FormData) {
  await requireRole(["super_admin"], { module: "properties", level: "manage" });
  const meterId = textValue(formData, "deviceId");
  const propertyId = textValue(formData, "propertyId");
  const roomId = textValue(formData, "roomId");
  if (!meterId) redirect("/smart-devices?error=assign");

  try {
    const options = await loadAssignmentOptions();
    const result = validateAssignment({
      propertyId,
      roomId,
      accessScope: "room_entry",
      properties: options.properties,
      rooms: options.rooms,
      requireRoom: true,
    });
    if (!result.ok || !result.room) redirect("/smart-devices?error=assign");
    const admin = createAdminClient();
    const { error } = await admin
      .from("smart_meters")
      .update({
        property_id: result.property.id,
        room_id: result.room.id,
        assignment_source: MANUAL_ASSIGNMENT_SOURCE,
        auto_linked_at: null,
        auto_link_skip_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", meterId);
    if (error) throw error;
  } catch (error) {
    console.error("TTLock meter assignment failed", error);
    redirect("/smart-devices?error=assign");
  }

  revalidatePath("/smart-devices");
  redirect("/smart-devices?assigned=meter");
}


export async function unassignTTLockDevice(formData: FormData) {
  await requireRole(["super_admin"], { module: "properties", level: "manage" });
  const deviceId = textValue(formData, "deviceId");
  if (!deviceId) redirect("/smart-devices?error=assign");

  try {
    const { error } = await createAdminClient()
      .from("smart_lock_devices")
      .update({
        property_id: null,
        room_id: null,
        access_scope: "room_entry",
        assignment_source: null,
        auto_linked_at: null,
        auto_link_skip_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", deviceId);
    if (error) throw error;
  } catch (error) {
    console.error("TTLock lock unassign failed", error);
    redirect("/smart-devices?error=assign");
  }

  revalidatePath("/smart-devices");
  redirect("/smart-devices?assigned=lock-cleared");
}

export async function unassignTTLockMeter(formData: FormData) {
  await requireRole(["super_admin"], { module: "properties", level: "manage" });
  const meterId = textValue(formData, "deviceId");
  if (!meterId) redirect("/smart-devices?error=assign");

  try {
    const { error } = await createAdminClient()
      .from("smart_meters")
      .update({
        property_id: null,
        room_id: null,
        assignment_source: null,
        auto_linked_at: null,
        auto_link_skip_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", meterId);
    if (error) throw error;
  } catch (error) {
    console.error("TTLock meter unassign failed", error);
    redirect("/smart-devices?error=assign");
  }

  revalidatePath("/smart-devices");
  redirect("/smart-devices?assigned=meter-cleared");
}

export async function provisionTTLockAccess() {
  await requireRole(["super_admin"], { module: "properties", level: "manage" });

  if (!getTTLockConfigStatus().complete) {
    redirect("/smart-devices?error=credentials");
  }

  const admin = createAdminClient();
  const { data: roomDevices, error: deviceError } = await admin
    .from("smart_lock_devices")
    .select("room_id")
    .eq("provider", "ttlock")
    .eq("access_scope", "room_entry")
    .eq("sync_status", "connected")
    .not("room_id", "is", null);

  if (deviceError) redirect("/smart-devices?error=access");
  const roomIds = [
    ...new Set(
      (roomDevices ?? [])
        .map((device) => device.room_id)
        .filter((roomId): roomId is string => Boolean(roomId)),
    ),
  ];
  if (!roomIds.length) redirect("/smart-devices?error=access");

  const { data: tenancies, error: tenancyError } = await admin
    .from("tenancies")
    .select("id")
    .in("room_id", roomIds)
    .eq("status", "active")
    .is("checkout_date", null);
  if (tenancyError) redirect("/smart-devices?error=access");

  let created = 0;
  let updated = 0;
  let unchanged = 0;
  let skipped = 0;
  let errors = 0;
  for (const tenancy of tenancies ?? []) {
    try {
      const result = await reconcileSmartLockAccessForTenancy(tenancy.id);
      created += result.created;
      updated += result.updated;
      unchanged += result.unchanged;
      skipped += result.skipped;
      errors += result.errors.length;
      const extras = await reconcileEKeyAndMeterForTenancy(tenancy.id);
      created += extras.ekey.created;
      updated += extras.ekey.updated;
      errors += extras.errors.length;
    } catch (error) {
      console.error("TTLock tenant access provisioning failed", {
        tenancyId: tenancy.id,
        error,
      });
      errors += 1;
    }
  }

  revalidatePath("/smart-devices");
  revalidatePath("/dashboard");
  redirect(
    `/smart-devices?accessCreated=${created}&accessUpdated=${updated}&accessUnchanged=${unchanged}&accessSkipped=${skipped}&accessErrors=${errors}`,
  );
}

export async function sendFingerprintEnrollmentInvite(formData: FormData) {
  await requireRole(["super_admin"], { module: "properties", level: "manage" });
  const user = await getCurrentUser();
  const tenancyId = textValue(formData, "tenancyId");

  if (!user || !tenancyId) {
    redirect("/smart-devices?fingerprintError=missing");
  }
  if (!getTTLockConfigStatus().complete) {
    redirect("/smart-devices?fingerprintError=credentials");
  }

  let result;
  try {
    result = await prepareFingerprintEnrollment(tenancyId, user.id);
  } catch (error) {
    console.error("Fingerprint enrollment invitation failed", { tenancyId, error });
    const message = error instanceof Error ? error.message : "Fingerprint enrollment could not be prepared.";
    redirect(`/smart-devices?fingerprintError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/smart-devices");
  redirect(
    result.invitationSent
      ? `/smart-devices?fingerprintInvited=${encodeURIComponent(result.tenantName)}&fingerprintCode=${result.enrollmentCode}`
      : `/smart-devices?fingerprintExisting=${encodeURIComponent(result.tenantName)}`,
  );
}

export async function syncTTLockFingerprintEnrollments() {
  await requireRole(["super_admin"], { module: "properties", level: "manage" });

  if (!getTTLockConfigStatus().complete) {
    redirect("/smart-devices?fingerprintError=credentials");
  }

  let result;
  try {
    result = await syncFingerprintEnrollments();
  } catch (error) {
    console.error("Fingerprint enrollment sync failed", error);
    redirect("/smart-devices?fingerprintError=sync");
  }
  revalidatePath("/smart-devices");
  redirect(
    `/smart-devices?fingerprintMatched=${result.matched}&fingerprintSkipped=${result.skipped}&fingerprintErrors=${result.errors.length}`,
  );
}
