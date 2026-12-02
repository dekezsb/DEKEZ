import { NextResponse } from "next/server";

import { refreshTTLockAccess } from "@/lib/ttlock/access-refresh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization");
  if (!cronSecret || auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  try {
    const result = await refreshTTLockAccess();
    // Auth failures return 200 so Vercel does not retry the cron and lock the
    // TTLock account. Individual grant failures are retried on later hours.
    return NextResponse.json({ ok: !result.authFailed, ...result }, { status: 200 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "TTLock access refresh run failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
