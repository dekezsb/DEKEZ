import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { getTTLockLockDetail, listTTLockDevices, listTTLockElectricMeters } from "@/lib/ttlock/client";
import {
  AUTO_ALIAS_SOURCE,
  meterConnectionStatus,
  meterPowerState,
  numberValue,
  planDiscoveredLockAutoLinks,
  planDiscoveredMeterAutoLinks,
  planTTLockLockSync,
  planTTLockMeterSync,
} from "@/lib/ttlock/device-discovery";
import { fillMissingLockVersions } from "@/lib/ttlock/lock-version";

export type TTLockDeviceSyncSummary = {
  matched: number;
  discovered: number;
  metersSynced: number;
  metersDiscovered: number;
  autoLinkedLocks: number;
  autoLinkedMeters: number;
  autoLinkSkipped: number;
};

function lockPayload(live: {
  lockId: number;
  lockAlias?: string | null;
  lockName?: string | null;
  electricQuantity?: number | null;
  hasGateway?: number | null;
  groupId?: number | null;
  groupName?: string | null;
  keyboardPwdVersion?: number | null;
  specialValue?: number | null;
}, onboardingKey: string, existingProviderData?: Record<string, unknown> | null) {
  const now = new Date().toISOString();
  return {
    provider_lock_id: live.lockId,
    provider_lock_name: live.lockAlias || live.lockName || onboardingKey,
    provider_group_id: live.groupId ?? null,
    provider_group_name: live.groupName ?? null,
    battery_level: live.electricQuantity ?? null,
    has_gateway: live.hasGateway === undefined ? null : live.hasGateway === 1,
    sync_status: "connected" as const,
    last_sync_error: null,
    last_synced_at: now,
    snapshot_captured_at: now,
    provider_data: {
      keyboardPasswordVersion:
        live.keyboardPwdVersion
        ?? existingProviderData?.keyboardPasswordVersion
        ?? null,
      specialValue: live.specialValue ?? existingProviderData?.specialValue ?? null,
      source: "ttlock_account_inventory",
      liveData: true,
    },
    updated_at: now,
  };
}

function meterPayload(live: {
  electricMeterId: number | string;
  name?: string | null;
  number?: string | null;
  online?: number | null;
  onOff?: number | null;
  payMode?: number | null;
  totalKwh?: string | number | null;
  remainderKwh?: string | number | null;
  price?: string | number | null;
}) {
  const now = new Date().toISOString();
  return {
    meter_number: String(live.number || live.name || `TTLock ${live.electricMeterId}`),
    meter_type: "electricity" as const,
    provider: "ttlock" as const,
    provider_meter_id: String(live.electricMeterId),
    remaining_units: numberValue(live.remainderKwh),
    total_units: numberValue(live.totalKwh),
    unit_label: "kWh",
    connection_status: meterConnectionStatus(live.online),
    power_state: meterPowerState(live.onOff),
    last_reported_at: now,
    last_synced_at: now,
    last_sync_error: null,
    provider_metadata: {
      payMode: live.payMode ?? null,
      price: live.price ?? null,
      name: live.name ?? null,
      number: live.number ?? null,
      source: "ttlock_account_inventory",
    },
    updated_at: now,
  };
}


/**
 * Pull the live TTLock lock and meter inventory into the database, including
 * auto-linking by name. Used by the Super Admin button and the hourly cron.
 * Throws on failure; callers decide whether to redirect or log an alert.
 */
export async function syncTTLockDevicesAndMeters(): Promise<TTLockDeviceSyncSummary> {
  const admin = createAdminClient();
  let matched = 0;
  let discovered = 0;
  let metersSynced = 0;
  let metersDiscovered = 0;
  let autoLinkedLocks = 0;
  let autoLinkedMeters = 0;
  let autoLinkSkipped = 0;

  const [
    { data: deviceRows, error: deviceError },
    { data: meterRows, error: meterError },
    { data: occupiedMeterRows, error: occupiedError },
    { data: companies, error: companyError },
    { data: properties, error: propertyError },
    { data: rooms, error: roomError },
    listedDevices,
    liveMeters,
  ] = await Promise.all([
    admin
      .from("smart_lock_devices")
      .select("id,company_id,onboarding_key,provider_lock_id,provider_lock_name,sync_status,property_id,room_id,access_scope,provider_data")
      .eq("provider", "ttlock"),
    admin
      .from("smart_meters")
      .select("id,provider,provider_meter_id,meter_number,status,property_id,room_id,provider_metadata")
      .eq("provider", "ttlock"),
    admin
      .from("smart_meters")
      .select("id,room_id,status")
      .not("room_id", "is", null),
    admin.from("companies").select("id").order("created_at", { ascending: true }).limit(1),
    admin.from("properties").select("id,name,property_code").order("name"),
    admin.from("rooms").select("id,property_id,name,room_number").order("room_number"),
    listTTLockDevices(),
    listTTLockElectricMeters().catch((error) => {
      console.error("TTLock electric meter list failed", error);
      return [] as Awaited<ReturnType<typeof listTTLockElectricMeters>>;
    }),
  ]);

  if (deviceError) throw deviceError;
  if (meterError) throw meterError;
  if (occupiedError) throw occupiedError;
  if (companyError) throw companyError;
  if (propertyError) throw propertyError;
  if (roomError) throw roomError;

  const liveDevices = await fillMissingLockVersions(
    listedDevices,
    getTTLockLockDetail,
  );
  const assignmentProperties = properties ?? [];
  const assignmentRooms = rooms ?? [];
  const lockPlan = planTTLockLockSync({
    existing: deviceRows ?? [],
    live: liveDevices,
  });
  const companyId =
    (deviceRows ?? []).find((device) => device.company_id)?.company_id
    ?? companies?.[0]?.id
    ?? null;

  for (const update of lockPlan.updates) {
    const { error } = await admin
      .from("smart_lock_devices")
      .update(lockPayload(
        update.live,
        update.existing.onboarding_key,
        update.existing.provider_data,
      ))
      .eq("id", update.existing.id);
    if (error) throw error;
    matched += 1;
  }

  for (const missing of lockPlan.missing) {
    const now = new Date().toISOString();
    const { error } = await admin
      .from("smart_lock_devices")
      .update({
        sync_status: "error",
        last_sync_error: "Lock was not found in the connected TTLock account.",
        last_synced_at: now,
        updated_at: now,
      })
      .eq("id", missing.id);
    if (error) throw error;
  }

  if (lockPlan.inserts.length && !companyId) {
    throw new Error("A company is required before new TTLock locks can be stored.");
  }

  const newLockAutoLinks = planDiscoveredLockAutoLinks({
    devices: lockPlan.inserts.map((insert) => ({
      key: insert.onboarding_key,
      alias: insert.provider_lock_name,
      property_id: null,
      room_id: null,
    })),
    properties: assignmentProperties,
    rooms: assignmentRooms,
  });
  const newLockLinkByKey = new Map(newLockAutoLinks.linked.map((item) => [item.device.key, item.decision]));
  const newLockSkipByKey = new Map(newLockAutoLinks.skipped.map((item) => [item.device.key, item.reason]));

  for (const insert of lockPlan.inserts) {
    const now = new Date().toISOString();
    const link = newLockLinkByKey.get(insert.onboarding_key);
    const skip = newLockSkipByKey.get(insert.onboarding_key);
    const { error } = await admin.from("smart_lock_devices").insert({
      company_id: companyId,
      property_id: link?.propertyId ?? null,
      room_id: link?.roomId ?? null,
      provider: "ttlock",
      onboarding_key: insert.onboarding_key,
      access_scope: link?.accessScope ?? "room_entry",
      assignment_source: link ? AUTO_ALIAS_SOURCE : null,
      auto_linked_at: link ? now : null,
      auto_link_skip_reason: link ? null : skip ?? null,
      ...lockPayload(
        {
          lockId: insert.provider_lock_id,
          lockAlias: insert.provider_lock_name,
          electricQuantity: insert.battery_level ?? undefined,
          hasGateway: insert.has_gateway === null ? undefined : insert.has_gateway ? 1 : 0,
          groupId: insert.provider_group_id ?? undefined,
          groupName: insert.provider_group_name ?? undefined,
          keyboardPwdVersion: insert.keyboardPwdVersion ?? undefined,
          specialValue: insert.specialValue ?? undefined,
        },
        insert.onboarding_key,
      ),
    });
    if (error) throw error;
    discovered += 1;
    if (link) autoLinkedLocks += 1;
    else autoLinkSkipped += 1;
  }

  const existingUnassignedLocks = (deviceRows ?? []).filter((device) => {
    if (!device.property_id) return true;
    return device.access_scope !== "property_entry" && !device.room_id;
  });
  const existingLockAutoLinks = planDiscoveredLockAutoLinks({
    devices: existingUnassignedLocks.map((device) => ({
      key: device.id,
      alias: device.provider_lock_name ?? device.onboarding_key,
      property_id: device.property_id,
      room_id: device.room_id,
      access_scope: device.access_scope,
    })),
    properties: assignmentProperties,
    rooms: assignmentRooms,
  });
  for (const item of existingLockAutoLinks.linked) {
    const now = new Date().toISOString();
    const { error } = await admin
      .from("smart_lock_devices")
      .update({
        property_id: item.decision.propertyId,
        room_id: item.decision.roomId,
        access_scope: item.decision.accessScope,
        assignment_source: AUTO_ALIAS_SOURCE,
        auto_linked_at: now,
        auto_link_skip_reason: null,
        updated_at: now,
      })
      .eq("id", item.device.key)
      .is("property_id", null);
    if (error) throw error;
    autoLinkedLocks += 1;
  }
  for (const item of existingLockAutoLinks.skipped) {
    const { error } = await admin
      .from("smart_lock_devices")
      .update({
        auto_link_skip_reason: item.reason,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.device.key)
      .is("property_id", null);
    if (error) throw error;
    autoLinkSkipped += 1;
  }

  const meterPlan = planTTLockMeterSync({
    existing: meterRows ?? [],
    live: liveMeters,
  });
  for (const update of meterPlan.updates) {
    const { error } = await admin
      .from("smart_meters")
      .update(meterPayload(update.live))
      .eq("id", update.existing.id);
    if (error) throw error;
    metersSynced += 1;
  }

  const occupiedRoomIds = new Set(
    (occupiedMeterRows ?? [])
      .filter((meter) => meter.status !== "replaced" && meter.room_id)
      .map((meter) => meter.room_id as string),
  );
  const newMeterAutoLinks = planDiscoveredMeterAutoLinks({
    meters: meterPlan.inserts.map((live) => ({
      key: String(live.electricMeterId),
      alias: String(live.name || live.number || `TTLock ${live.electricMeterId}`),
      property_id: null,
      room_id: null,
    })),
    properties: assignmentProperties,
    rooms: assignmentRooms,
    occupiedRoomIds,
  });
  const newMeterLinkByKey = new Map(newMeterAutoLinks.linked.map((item) => [item.device.key, item.decision]));
  const newMeterSkipByKey = new Map(newMeterAutoLinks.skipped.map((item) => [item.device.key, item.reason]));

  for (const live of meterPlan.inserts) {
    const now = new Date().toISOString();
    const key = String(live.electricMeterId);
    const link = newMeterLinkByKey.get(key);
    const skip = newMeterSkipByKey.get(key);
    if (link?.roomId) occupiedRoomIds.add(link.roomId);
    const payload = meterPayload(live);
    const { error } = await admin.from("smart_meters").insert({
      property_id: link?.propertyId ?? null,
      room_id: link?.roomId ?? null,
      status: "active",
      rate: 0,
      remaining_credit: 0,
      assignment_source: link ? AUTO_ALIAS_SOURCE : null,
      auto_linked_at: link ? now : null,
      auto_link_skip_reason: link ? null : skip ?? null,
      ...payload,
    });
    if (error) throw error;
    metersDiscovered += 1;
    if (link) autoLinkedMeters += 1;
    else autoLinkSkipped += 1;
  }

  const existingUnassignedMeters = (meterRows ?? []).filter((meter) => !meter.property_id || !meter.room_id);
  const existingMeterAutoLinks = planDiscoveredMeterAutoLinks({
    meters: existingUnassignedMeters.map((meter) => ({
      key: meter.id,
      alias: String(
        (meter.provider_metadata as { name?: string | null } | null)?.name
        || meter.meter_number
        || meter.provider_meter_id
        || meter.id,
      ),
      property_id: meter.property_id,
      room_id: meter.room_id,
    })),
    properties: assignmentProperties,
    rooms: assignmentRooms,
    occupiedRoomIds,
  });
  for (const item of existingMeterAutoLinks.linked) {
    const now = new Date().toISOString();
    const { data, error } = await admin
      .from("smart_meters")
      .update({
        property_id: item.decision.propertyId,
        room_id: item.decision.roomId,
        assignment_source: AUTO_ALIAS_SOURCE,
        auto_linked_at: now,
        auto_link_skip_reason: null,
        updated_at: now,
      })
      .eq("id", item.device.key)
      .is("property_id", null)
      .is("room_id", null)
      .select("id");
    if (error) throw error;
    if (data?.length) {
      autoLinkedMeters += 1;
      if (item.decision.roomId) occupiedRoomIds.add(item.decision.roomId);
    }
  }
  for (const item of existingMeterAutoLinks.skipped) {
    const { error } = await admin
      .from("smart_meters")
      .update({
        auto_link_skip_reason: item.reason,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.device.key)
      .is("property_id", null);
    if (error) throw error;
    autoLinkSkipped += 1;
  }


  return {
    matched,
    discovered,
    metersSynced,
    metersDiscovered,
    autoLinkedLocks,
    autoLinkedMeters,
    autoLinkSkipped,
  };
}
