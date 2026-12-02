import "server-only";

import { createClient } from "@/lib/supabase/server";

type Relation<T> = T | T[] | null;

function one<T>(relation: Relation<T>) {
  return Array.isArray(relation) ? (relation[0] ?? null) : relation;
}

export const OWN_LOCK_ACCESS_STATES = [
  "active",
  "pending_generation",
  "revoke_pending",
] as const;

export type OwnLockAccess = {
  id: string;
  tenancyId: string;
  accessScope: string;
  passcode: string | null;
  state: string;
  validFrom: string;
  validUntil: string;
  lockName: string;
  roomName: string | null;
};

/**
 * Load the signed-in user's own TTLock passcodes for the tenant portal
 * and the management profile. Uses the user-scoped Supabase client so
 * RLS applies (own tenant_profile_id, unless the user is a super_admin).
 * The profileId argument must match the signed-in user, so even a
 * super_admin session cannot load someone else's codes through this helper.
 */
export async function getOwnLockAccess(profileId: string): Promise<OwnLockAccess[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.id || user.id !== profileId) return [];

  const { data, error } = await supabase
    .from("smart_lock_access_grants")
    .select(
      "id,tenancy_id,access_scope,keyboard_password,credential_state,valid_from,valid_until,smart_lock_devices(provider_lock_name),rooms(name,room_number)",
    )
    .eq("tenant_profile_id", user.id)
    .in("credential_state", [...OWN_LOCK_ACCESS_STATES])
    .order("valid_until");
  if (error) throw error;

  return (data ?? []).map((grant) => ({
    id: grant.id,
    tenancyId: grant.tenancy_id,
    accessScope: grant.access_scope,
    passcode: grant.keyboard_password,
    state: grant.credential_state,
    validFrom: grant.valid_from,
    validUntil: grant.valid_until,
    lockName:
      one(grant.smart_lock_devices)?.provider_lock_name?.trim() ?? "TTLock",
    roomName: one(grant.rooms)?.room_number ?? one(grant.rooms)?.name ?? null,
  }));
}
