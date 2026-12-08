import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { normalizeInternationalPhone } from "@/lib/auth/phone";
import {
  derivePinPassword,
  phoneRateLimitKey,
} from "@/lib/auth/registration";
import { normalizeRole, roleHome } from "@/lib/auth/roles";
import { activateTenantAccount } from "@/lib/auth/tenant-account";
import { TENANCY_ENDED_MESSAGE } from "@/lib/auth/tenant-login-rules";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeSupabaseUrl } from "@/lib/supabase/config";
import { previewPassword } from "@/lib/marketplace/preview-credential";

type CookieToSet = {
  name: string;
  value: string;
  options: Parameters<NextResponse["cookies"]["set"]>[2];
};

function responseWithCookies(
  body: Record<string, unknown>,
  cookiesToSet: CookieToSet[],
  status = 200,
) {
  const response = NextResponse.json(body, { status });
  cookiesToSet.forEach(({ name, value, options }) => {
    response.cookies.set(name, value, options);
  });
  return response;
}

// Loaded only for tenant sign-ins (server-only, service-role client).
const tenantLogin = () => import("@/lib/auth/tenant-login-access");

export async function POST(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    return NextResponse.json(
      { error: "Supabase is not configured." },
      { status: 500 },
    );
  }

  const body = await request.json().catch(() => null);
  const phone = normalizeInternationalPhone(
    typeof body?.phone === "string" ? body.phone : "",
  );
  const password = typeof body?.password === "string" ? body.password : "";

  if (!phone || !password) {
    return NextResponse.json(
      {
        error:
          "Enter a valid phone number and your 4-digit PIN or password.",
      },
      { status: 400 },
    );
  }

  const cookiesToSet: CookieToSet[] = [];
  const supabase = createServerClient(normalizeSupabaseUrl(url), anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(newCookiesToSet) {
        newCookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        cookiesToSet.push(...newCookiesToSet);
      },
    },
  });

  let admin: ReturnType<typeof createAdminClient> | null = null;
  try {
    admin = createAdminClient();
  } catch {
    admin = null;
  }

  let profileLookup: { id: string; role: string; registration_status: string } | null = null;
  if (admin) {
    const { data } = await admin.from("profiles").select("id, role, registration_status")
      .in("normalized_phone", phone.lookupDigits).maybeSingle();
    profileLookup = data;
  }
  if (admin && profileLookup?.role === "contractor_preview") {
    // This approved pilot uses the existing session infrastructure but has no
    // operational permissions. Fail closed if the durable limiter is unavailable.
    if (request.headers.get("origin") !== request.nextUrl.origin)
      return NextResponse.json({ error: "Please sign in from the DEKEZ website." }, { status: 403 });
    const { data: allowed, error: limitError } = await admin.rpc("contractor_preview_attempt", {
      p_key: `contractor-preview:${phoneRateLimitKey(phone)}`,
    });
    if (limitError) return NextResponse.json({ error: "Sign-in is temporarily unavailable. Please try again later." }, { status: 503 });
    if (!allowed) return NextResponse.json({ error: "Too many sign-in attempts. Please wait 15 minutes." }, { status: 429 });
    const derived = previewPassword(phone, password);
    const { data: account } = await admin.auth.admin.getUserById(profileLookup.id);
    if (!derived || !account.user?.email || account.user.app_metadata?.role !== "contractor_preview"
      || profileLookup.registration_status !== "approved")
      return NextResponse.json({ error: "Invalid phone number or PIN/password." }, { status: 401 });
    const result = await supabase.auth.signInWithPassword({ email: account.user.email, password: derived });
    if (result.error || result.data.user?.id !== profileLookup.id)
      return NextResponse.json({ error: "Invalid phone number or PIN/password." }, { status: 401 });
    return responseWithCookies({ redirectTo: roleHome.contractor_preview, role: "contractor_preview" }, cookiesToSet);
  }

  const rateLimitKey = admin ? phoneRateLimitKey(phone) : null;
  if (admin && rateLimitKey) {
    const { data: rateLimit } = await admin
      .from("auth_login_rate_limits")
      .select("locked_until")
      .eq("phone_hash", rateLimitKey)
      .maybeSingle();
    if (
      rateLimit?.locked_until &&
      new Date(rateLimit.locked_until).getTime() > Date.now()
    ) {
      return NextResponse.json(
        {
          error:
            "Too many unsuccessful attempts. Please wait 15 minutes before trying again.",
        },
        { status: 429 },
      );
    }
  }

  const pinPassword = /^\d{4}$/.test(password)
    ? derivePinPassword(phone, password)
    : null;
  let signInResult:
    | Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>
    | null = null;

  if (admin) {
    if (!profileLookup && pinPassword) {
      const { data: activeTenants, error: tenantLookupError } = await admin
        .from("tenants")
        .select("id, company_id, phone")
        .eq("status", "active");
      const matchingTenants = (activeTenants ?? []).filter((tenant) => {
        const candidatePhone = normalizeInternationalPhone(tenant.phone ?? "");
        return candidatePhone?.digits === phone.digits;
      });
      const matchingCompanies = new Set(
        matchingTenants.map((tenant) => tenant.company_id),
      );

      if (
        !tenantLookupError &&
        matchingTenants.length > 0 &&
        matchingCompanies.size === 1
      ) {
        const activation = await activateTenantAccount(
          matchingTenants[0].id,
          null,
        );
        if (activation.ok) {
          profileLookup = { id: activation.profileId, role: "tenant", registration_status: "approved" };
        }
      }
    }

    if (profileLookup?.id && profileLookup.role === "tenant") {
      // Moved in again after a checkout: lift the checkout ban first.
      await (await tenantLogin()).restoreTenantLoginIfCurrent(profileLookup.id);
    }

    if (profileLookup?.id) {
      const { data: authUser } = await admin.auth.admin.getUserById(
        profileLookup.id,
      );
      const email = authUser.user?.email;

      if (email && (!/^\d{4}$/.test(password) || pinPassword)) {
        signInResult = await supabase.auth.signInWithPassword({
          email,
          password: pinPassword ?? password,
        });
        // The PIN password is derived from SUPABASE_SERVICE_ROLE_KEY. When that
        // key is rotated, every stored PIN password stops matching. For a
        // current tenant who typed their correct initial PIN, store the freshly
        // derived password and try once more.
        if (
          pinPassword &&
          signInResult.error?.code === "invalid_credentials" &&
          profileLookup.role === "tenant"
        ) {
          const resynced = await (await tenantLogin()).resyncTenantPinPassword({
            profileId: profileLookup.id,
            pinPassword,
            admin,
          });
          if (resynced) {
            signInResult = await supabase.auth.signInWithPassword({
              email,
              password: pinPassword,
            });
          }
        }
      }
    }
  }

  if (!signInResult) {
    signInResult = await supabase.auth.signInWithPassword({
      phone: phone.e164,
      password: pinPassword ?? password,
    });
  }

  const signedInUser = signInResult.data.user;
  if (
    admin &&
    profileLookup?.id &&
    profileLookup.role === "tenant" &&
    (signInResult.error || !signedInUser)
  ) {
    // A checked-out tenant is banned; say so plainly instead of "wrong PIN".
    const decision = await (await tenantLogin()).getTenantLoginDecision({
      profileId: profileLookup.id,
      role: "tenant",
      admin,
    });
    if (decision === "tenancy_ended" && /banned/i.test(signInResult.error?.message ?? "")) {
      return responseWithCookies({ error: TENANCY_ENDED_MESSAGE }, cookiesToSet, 403);
    }
  }
  if (signInResult.error || !signedInUser) {
    if (admin && rateLimitKey) {
      const { data: existing } = await admin
        .from("auth_login_rate_limits")
        .select("failed_attempts, window_started_at")
        .eq("phone_hash", rateLimitKey)
        .maybeSingle();
      const now = new Date();
      const windowStarted = existing?.window_started_at
        ? new Date(existing.window_started_at)
        : now;
      const inWindow =
        now.getTime() - windowStarted.getTime() < 15 * 60 * 1000;
      const failedAttempts = inWindow
        ? Number(existing?.failed_attempts ?? 0) + 1
        : 1;
      await admin.from("auth_login_rate_limits").upsert({
        phone_hash: rateLimitKey,
        failed_attempts: failedAttempts,
        window_started_at: inWindow
          ? windowStarted.toISOString()
          : now.toISOString(),
        locked_until:
          failedAttempts >= 5
            ? new Date(now.getTime() + 15 * 60 * 1000).toISOString()
            : null,
        updated_at: now.toISOString(),
      });
    }
    return responseWithCookies(
      { error: "Invalid phone number or PIN/password." },
      cookiesToSet,
      401,
    );
  }

  if (admin && rateLimitKey) {
    await admin
      .from("auth_login_rate_limits")
      .delete()
      .eq("phone_hash", rateLimitKey);
  }

  const profileClient = admin ?? supabase;
  const { data: profile } = await profileClient
    .from("profiles")
    .select("role, registration_status")
    .eq("id", signedInUser.id)
    .maybeSingle();

  if (!profile) {
    await supabase.auth.signOut();
    return responseWithCookies(
      { error: "This user registration is not complete." },
      cookiesToSet,
      403,
    );
  }

  if (profile.registration_status !== "approved") {
    return responseWithCookies(
      { redirectTo: "/registration-status" },
      cookiesToSet,
    );
  }

  const role =
    normalizeRole(profile.role) ??
    normalizeRole(signedInUser.app_metadata?.role) ??
    "tenant";

  if (role === "tenant") {
    const decision = await (await tenantLogin()).getTenantLoginDecision({
      profileId: signedInUser.id,
      role,
      revokedMarker: Boolean(signedInUser.user_metadata?.checkout_login_revoked_at),
      ...(admin ? { admin } : {}),
    });
    if (decision === "tenancy_ended") {
      await supabase.auth.signOut();
      return responseWithCookies({ error: TENANCY_ENDED_MESSAGE }, cookiesToSet, 403);
    }
  }

  return responseWithCookies(
    {
      redirectTo: roleHome[role],
      role,
    },
    cookiesToSet,
  );
}
