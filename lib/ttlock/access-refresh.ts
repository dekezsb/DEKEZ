import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { reconcileSmartLockAccessForTenancy, type AccessSyncResult } from "@/lib/ttlock/access";
import { getTTLockConfigStatus } from "@/lib/ttlock/client";
import {
  syncTTLockDevicesAndMeters,
  type TTLockDeviceSyncSummary,
} from "@/lib/ttlock/device-sync";
import { syncFingerprintEnrollments } from "@/lib/ttlock/fingerprint";
import { reconcileEKeyAndMeterForTenancy } from "@/lib/ttlock/tenancy-extras";

export const TTLOCK_AUTH_ALERT = "TTLOCK_AUTH_ALERT";
export const AUTO_PROVISION_MAX_RETRIES = 5;
export const AUTO_PROVISION_BASE_BACKOFF_MS = 60 * 60 * 1000;
export const AUTO_PROVISION_MAX_BACKOFF_MS = 24 * 60 * 60 * 1000;
export const AUTO_PROVISION_BUDGET_MS = 240_000;
export const AUTO_PROVISION_DELAY_MS = 400;

export type AccessRefreshSummary = {
  authFailed: boolean;
  authError: string | null;
  sync: TTLockDeviceSyncSummary | null;
  syncError: string | null;
  tenanciesConsidered: number;
  provisioned: number;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  deferredBackoff: number;
  deferredMaxRetries: number;
  deferredBudget: number;
  abortedRemaining: number;
  provisionErrors: number;
  fingerprints: { matched: number; skipped: number; errors: number } | null;
  fingerprintError: string | null;
};

export type GrantSnapshot = {
  device_id: string;
  tenancy_id?: string;
  access_scope?: string;
  credential_state: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type DeviceSnapshot = {
  id: string;
  access_scope?: string;
};

export type RetryDecision = {
  retry: boolean;
  reason: "ready" | "first" | "backoff" | "max_retries" | "in_flight" | "revoke_pending";
  failedAttempts: number;
  retryAfter?: Date;
};

type ProvisionTenancy = (
  tenancyId: string,
  deviceIds: string[],
) => Promise<AccessSyncResult>;

type ProvisionExtras = (tenancyId: string) => Promise<{
  ekey: { created: number; updated: number };
  errors: string[];
}>;

type Options = {
  now?: () => number;
  budgetMs?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  configComplete?: boolean;
  syncDevices?: () => Promise<TTLockDeviceSyncSummary>;
  provisionTenancy?: ProvisionTenancy;
  provisionExtras?: ProvisionExtras;
  syncFingerprints?: () => Promise<{ matched: number; skipped: number; errors: unknown[] }>;
};

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function emptySummary(): AccessRefreshSummary {
  return {
    authFailed: false,
    authError: null,
    sync: null,
    syncError: null,
    tenanciesConsidered: 0,
    provisioned: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    skipped: 0,
    deferredBackoff: 0,
    deferredMaxRetries: 0,
    deferredBudget: 0,
    abortedRemaining: 0,
    provisionErrors: 0,
    fingerprints: null,
    fingerprintError: null,
  };
}

export function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "TTLock request failed.";
}

export function isTTLockAuthError(error: unknown) {
  return /invalid account or invalid password/i.test(errorMessage(error));
}

export function logTTLockAuthAlert(message: string) {
  console.error(
    `${TTLOCK_AUTH_ALERT}: TTLock login failed. Auto sync and provision stopped to protect the account.`,
    message,
  );
}

export function collapseFailedAttempts(
  failureTimes: Date[],
  windowMs = AUTO_PROVISION_BASE_BACKOFF_MS,
) {
  const sorted = [...failureTimes].sort((left, right) => left.getTime() - right.getTime());
  let count = 0;
  let windowStart: number | null = null;
  for (const time of sorted) {
    const at = time.getTime();
    if (windowStart == null || at - windowStart >= windowMs) {
      count += 1;
      windowStart = at;
    }
  }
  return count;
}

export function shouldRetryGrant(input: {
  failedAttempts: number;
  lastFailedAt?: Date | null;
  now?: Date;
  maxRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
}): RetryDecision {
  const failedAttempts = input.failedAttempts;
  const maxRetries = input.maxRetries ?? AUTO_PROVISION_MAX_RETRIES;
  if (failedAttempts >= maxRetries) {
    return { retry: false, reason: "max_retries", failedAttempts };
  }
  if (failedAttempts === 0 || !input.lastFailedAt) {
    return { retry: true, reason: "first", failedAttempts };
  }
  const base = input.baseBackoffMs ?? AUTO_PROVISION_BASE_BACKOFF_MS;
  const cap = input.maxBackoffMs ?? AUTO_PROVISION_MAX_BACKOFF_MS;
  const wait = Math.min(base * 2 ** (failedAttempts - 1), cap);
  const now = input.now ?? new Date();
  const retryAfter = new Date(input.lastFailedAt.getTime() + wait);
  if (now.getTime() < retryAfter.getTime()) {
    return { retry: false, reason: "backoff", failedAttempts, retryAfter };
  }
  return { retry: true, reason: "ready", failedAttempts, retryAfter };
}

export function devicesReadyToProvision(input: {
  devices: DeviceSnapshot[];
  grants: GrantSnapshot[];
  now?: Date;
}): {
  readyDeviceIds: string[];
  waiting: { deviceId: string; reason: "backoff" | "max_retries" | "in_flight" | "revoke_pending" }[];
  alreadyActive: string[];
} {
  const now = input.now ?? new Date();
  const readyDeviceIds: string[] = [];
  const waiting: { deviceId: string; reason: "backoff" | "max_retries" | "in_flight" | "revoke_pending" }[] = [];
  const alreadyActive: string[] = [];

  for (const device of input.devices) {
    const rows = input.grants.filter((grant) => grant.device_id === device.id);
    if (rows.some((grant) => grant.credential_state === "active")) {
      alreadyActive.push(device.id);
      continue;
    }
    if (rows.some((grant) => grant.credential_state === "revoke_pending")) {
      waiting.push({ deviceId: device.id, reason: "revoke_pending" });
      continue;
    }

    const pending = rows.filter((grant) => grant.credential_state === "pending_generation");
    const latestPending = latestTime(pending);
    if (latestPending && now.getTime() - latestPending.getTime() < AUTO_PROVISION_BASE_BACKOFF_MS) {
      waiting.push({ deviceId: device.id, reason: "in_flight" });
      continue;
    }

    const failures = rows.filter((grant) => {
      if (isTTLockAuthError(grant.last_error)) return false;
      return grant.credential_state === "error" || grant.credential_state === "pending_generation";
    });
    const times = failures.map((grant) => new Date(grant.updated_at || grant.created_at));
    const failedAttempts = collapseFailedAttempts(times);
    const lastFailedAt = times.length
      ? new Date(Math.max(...times.map((time) => time.getTime())))
      : null;
    const decision = shouldRetryGrant({ failedAttempts, lastFailedAt, now });
    if (decision.retry) {
      readyDeviceIds.push(device.id);
    } else if (decision.reason === "backoff" || decision.reason === "max_retries") {
      waiting.push({ deviceId: device.id, reason: decision.reason });
    }
  }

  return { readyDeviceIds, waiting, alreadyActive };
}

function latestTime(rows: GrantSnapshot[]) {
  if (!rows.length) return null;
  return new Date(Math.max(...rows.map((row) => new Date(row.updated_at || row.created_at).getTime())));
}

/**
 * Hourly job: sync TTLock devices, provision missing or failed passcodes for
 * active tenancies (with backoff and a retry cap), then retry fingerprint
 * enrolments. Reuses the same server functions as the Smart Devices buttons.
 * Stops immediately on a TTLock login failure so the account is not locked.
 */
export async function refreshTTLockAccess(options: Options = {}): Promise<AccessRefreshSummary> {
  const summary = emptySummary();
  const nowMs = options.now ?? Date.now;
  const budgetMs = options.budgetMs ?? AUTO_PROVISION_BUDGET_MS;
  const delayMs = options.delayMs ?? AUTO_PROVISION_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;
  const startedAt = nowMs();
  const clock = () => new Date(nowMs());

  const configComplete = options.configComplete ?? getTTLockConfigStatus().complete;
  if (!configComplete) {
    summary.authFailed = true;
    summary.authError = "TTLock credentials are missing or incomplete.";
    logTTLockAuthAlert(summary.authError);
    return summary;
  }

  const syncDevices = options.syncDevices ?? syncTTLockDevicesAndMeters;
  try {
    summary.sync = await syncDevices();
  } catch (error) {
    const message = errorMessage(error);
    if (isTTLockAuthError(error)) {
      summary.authFailed = true;
      summary.authError = message;
      logTTLockAuthAlert(message);
      return summary;
    }
    summary.syncError = message;
    console.error("TTLock automatic device sync failed", error);
  }

  const queue = await loadProvisionQueue(clock());
  summary.tenanciesConsidered = queue.considered;
  summary.deferredBackoff = queue.deferredBackoff;
  summary.deferredMaxRetries = queue.deferredMaxRetries;

  const provisionTenancy =
    options.provisionTenancy
    ?? ((tenancyId, deviceIds) => reconcileSmartLockAccessForTenancy(tenancyId, { deviceIds }));
  const provisionExtras = options.provisionExtras ?? reconcileEKeyAndMeterForTenancy;
  const started = startedAt;

  for (let index = 0; index < queue.ready.length; index += 1) {
    if (nowMs() - started >= budgetMs) {
      summary.deferredBudget += queue.ready.length - index;
      break;
    }
    const item = queue.ready[index];
    try {
      const result = await provisionTenancy(item.tenancyId, item.deviceIds);
      summary.provisioned += 1;
      summary.created += result.created;
      summary.updated += result.updated;
      summary.unchanged += result.unchanged;
      summary.skipped += result.skipped;
      summary.provisionErrors += result.errors.length;
      const authError = result.errors.find((entry) => isTTLockAuthError(entry));
      if (authError) {
        abortForAuth(summary, authError, queue.ready.length - index - 1);
        return summary;
      }
      const extras = await provisionExtras(item.tenancyId);
      summary.created += extras.ekey.created;
      summary.updated += extras.ekey.updated;
      summary.provisionErrors += extras.errors.length;
      const extrasAuth = extras.errors.find((entry) => isTTLockAuthError(entry));
      if (extrasAuth) {
        abortForAuth(summary, extrasAuth, queue.ready.length - index - 1);
        return summary;
      }
    } catch (error) {
      const message = errorMessage(error);
      if (isTTLockAuthError(error)) {
        abortForAuth(summary, message, queue.ready.length - index - 1);
        return summary;
      }
      summary.provisioned += 1;
      summary.provisionErrors += 1;
      console.error("TTLock automatic tenant access provisioning failed", {
        tenancyId: item.tenancyId,
        error,
      });
    }
    if (index < queue.ready.length - 1 && delayMs > 0) await sleep(delayMs);
  }

  if (summary.authFailed) return summary;

  const syncFingerprints = options.syncFingerprints ?? syncFingerprintEnrollments;
  try {
    const fingerprints = await syncFingerprints();
    summary.fingerprints = {
      matched: fingerprints.matched,
      skipped: fingerprints.skipped,
      errors: fingerprints.errors.length,
    };
    const fingerprintAuth = fingerprints.errors.find((entry) => isTTLockAuthError(entry));
    if (fingerprintAuth) {
      abortForAuth(summary, errorMessage(fingerprintAuth), 0);
    }
  } catch (error) {
    const message = errorMessage(error);
    summary.fingerprintError = message;
    if (isTTLockAuthError(error)) {
      abortForAuth(summary, message, 0);
    } else {
      console.error("TTLock automatic fingerprint sync failed", error);
    }
  }

  return summary;
}

function abortForAuth(summary: AccessRefreshSummary, message: string, remaining: number) {
  summary.authFailed = true;
  summary.authError = message;
  summary.abortedRemaining += remaining;
  logTTLockAuthAlert(message);
}

type ReadyItem = {
  tenancyId: string;
  deviceIds: string[];
  lastFailedAt: number | null;
};

async function loadProvisionQueue(now: Date) {
  const admin = createAdminClient();
  const { data: devices, error: deviceError } = await admin
    .from("smart_lock_devices")
    .select("id,room_id,property_id,access_scope")
    .eq("provider", "ttlock")
    .eq("sync_status", "connected");
  if (deviceError) throw deviceError;

  const connected = devices ?? [];
  const roomIds = [
    ...new Set(
      connected
        .filter((device) => device.access_scope === "room_entry" && device.room_id)
        .map((device) => device.room_id as string),
    ),
  ];
  const empty = {
    considered: 0,
    ready: [] as ReadyItem[],
    deferredBackoff: 0,
    deferredMaxRetries: 0,
  };
  if (!roomIds.length) return empty;

  const { data: tenancies, error: tenancyError } = await admin
    .from("tenancies")
    .select("id,room_id,property_id")
    .in("room_id", roomIds)
    .eq("status", "active")
    .is("checkout_date", null);
  if (tenancyError) throw tenancyError;
  const activeTenancies = tenancies ?? [];
  if (!activeTenancies.length) return empty;

  const { data: grants, error: grantError } = await admin
    .from("smart_lock_access_grants")
    .select("device_id,tenancy_id,access_scope,credential_state,last_error,created_at,updated_at")
    .in("tenancy_id", activeTenancies.map((row) => row.id));
  if (grantError) throw grantError;

  const ready: ReadyItem[] = [];
  let deferredBackoff = 0;
  let deferredMaxRetries = 0;

  for (const tenancy of activeTenancies) {
    const tenancyDevices = connected.filter((device) => {
      if (device.access_scope === "room_entry") return device.room_id === tenancy.room_id;
      if (device.access_scope === "property_entry") return device.property_id === tenancy.property_id;
      return false;
    });
    const tenancyGrants = (grants ?? []).filter((grant) => grant.tenancy_id === tenancy.id);
    const decision = devicesReadyToProvision({
      devices: tenancyDevices,
      grants: tenancyGrants,
      now,
    });
    for (const wait of decision.waiting) {
      if (wait.reason === "backoff") deferredBackoff += 1;
      if (wait.reason === "max_retries") deferredMaxRetries += 1;
    }
    if (!decision.readyDeviceIds.length) continue;
    const failureTimes = tenancyGrants
      .filter((grant) => grant.credential_state === "error" && !isTTLockAuthError(grant.last_error))
      .map((grant) => new Date(grant.updated_at || grant.created_at).getTime());
    ready.push({
      tenancyId: tenancy.id,
      deviceIds: decision.readyDeviceIds,
      lastFailedAt: failureTimes.length ? Math.max(...failureTimes) : null,
    });
  }

  ready.sort((left, right) => {
    if (left.lastFailedAt == null && right.lastFailedAt == null) return 0;
    if (left.lastFailedAt == null) return -1;
    if (right.lastFailedAt == null) return 1;
    return left.lastFailedAt - right.lastFailedAt;
  });

  return {
    considered: activeTenancies.length,
    ready,
    deferredBackoff,
    deferredMaxRetries,
  };
}
