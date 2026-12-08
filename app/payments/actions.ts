"use server";

import { checkPaymentDate } from "@/lib/payments/payment-date";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { getCurrentUser } from "@/lib/data/organization";
import { pickOldestOpenRentBill } from "@/lib/payments/open-rent-bill";
import { type PaymentPurpose } from "@/lib/payments/payment-purpose";
import {
  SLIP_MAX_BYTES,
  isOwnRentSlipPath,
  rentSlipStoragePath,
  resolveSlipType,
  slipFileName,
  slipFingerprintFromPath,
  slipProblem,
} from "@/lib/payments/slip-file";
import {
  billOutstanding,
  selectedBillIds,
  slipBillState,
  splitSlipAmount,
} from "@/lib/payments/slip-submission";
import { createHash, randomUUID } from "node:crypto";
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

const RECEIPT_BUCKET = "payment-receipts";
const TENANT_PAYMENT_METHODS = ["bank_transfer", "duitnow", "online_payment", "other"];

function fileValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return value instanceof File && value.size > 0 ? value : null;
}

type SlipLogDetails = {
  reason: string;
  tenantUserId?: string | null;
  fileSize?: number | null;
  fileType?: string | null;
  [key: string]: unknown;
};

/** Server-side record of a tenant slip that could not be saved. No secrets, no file contents. */
function logSlipFailure(details: SlipLogDetails) {
  console.error("[rent-slip-upload] failed", {
    ...details,
    reason: String(details.reason).slice(0, 300),
    at: new Date().toISOString(),
  });
}

/**
 * Step 1 of a tenant rent slip upload. Issues a one-time signed URL so the
 * browser sends the file straight to Supabase Storage. The file never passes
 * through the Vercel function, so the ~4.5 MB request limit does not apply;
 * storage itself allows up to 10 MB for JPG, PNG, WebP and PDF.
 */
export async function createRentSlipUpload(input: {
  size: number;
  type: string;
  sha256?: string | null;
}): Promise<
  { ok: true; path: string; token: string } | { ok: false; code: string }
> {
  await requireRole(["tenant"], { module: "payments", level: "manage" });
  const user = await getCurrentUser();
  const size = Number(input?.size);
  const type = String(input?.type ?? "");
  if (!user) {
    logSlipFailure({ reason: "upload_ticket_no_user", fileSize: size, fileType: type });
    return { ok: false, code: "session" };
  }
  const problem = slipProblem({ size, type });
  if (problem) {
    logSlipFailure({ reason: `upload_ticket_${problem}`, tenantUserId: user.id, fileSize: size, fileType: type });
    return { ok: false, code: problem };
  }
  const path = rentSlipStoragePath({
    userId: user.id,
    sha256: input?.sha256,
    type,
    uniqueId: randomUUID(),
  });
  const supabase = await getAdmin();
  const { data, error } = await supabase.storage
    .from(RECEIPT_BUCKET)
    .createSignedUploadUrl(path);
  if (error || !data?.token) {
    logSlipFailure({
      reason: `upload_ticket_storage: ${error?.message ?? "no token"}`,
      tenantUserId: user.id,
      fileSize: size,
      fileType: type,
    });
    return { ok: false, code: "storage" };
  }
  return { ok: true, path, token: data.token };
}

/**
 * The browser reports a slip it could not prepare or upload (for example a
 * photo format the phone cannot convert) so admin can see it in the logs.
 */
export async function logRentSlipUploadFailure(input: {
  stage: string;
  reason: string;
  size?: number;
  type?: string;
  browser?: string;
}) {
  await requireRole(["tenant"], { module: "payments", level: "manage" });
  const user = await getCurrentUser();
  logSlipFailure({
    reason: `client_${String(input?.stage ?? "unknown").slice(0, 40)}: ${String(input?.reason ?? "")}`,
    tenantUserId: user?.id ?? null,
    fileSize: Number.isFinite(Number(input?.size)) ? Number(input?.size) : null,
    fileType: String(input?.type ?? "").slice(0, 80) || null,
    browser: String(input?.browser ?? "").slice(0, 200) || null,
  });
}

type RentBillRow = {
  id: string;
  tenancy_id: string;
  tenant_id: string | null;
  property_id: string | null;
  unit_id: string | null;
  room_id: string | null;
  bill_month: string | null;
  due_date: string | null;
  issued_at: string | null;
  amount: number | string | null;
  deposit_amount: number | string | null;
  paid_amount: number | string | null;
  status: string | null;
  tenant_facing: boolean | null;
  removed_at: string | null;
  invoice_number: string | null;
};

/**
 * Step 2 of a tenant rent slip upload: records the slip for verification.
 *
 * - Usually receives `receiptPath`, a file the browser already put in storage
 *   with a ticket from createRentSlipUpload. As a fallback (direct upload
 *   blocked) it still accepts the file itself in `receipt`.
 * - `rentBillIds` may hold several bills: one slip that pays two months or
 *   two rooms creates one submission per bill, all pointing at the same file.
 * - Only blocks when a ticked bill already has a slip waiting for
 *   verification, or is already paid/closed. The same file or bank reference
 *   on different bills is always allowed.
 */
export async function uploadMonthlyPaymentProof(formData: FormData) {
  await requireRole(["tenant"], {
    module: "payments",
    level: "manage",
  });

  const user = await getCurrentUser();
  const amount = numberValue(formData, "amount");
  const paymentPurpose: PaymentPurpose = "monthly_rent";
  const paymentMethod = textValue(formData, "paymentMethod") || "bank_transfer";
  const receiptPathInput = textValue(formData, "receiptPath");
  const receiptFile = fileValue(formData, "receipt");
  const reportedSize = numberValue(formData, "receiptSize");
  let fileSize: number | null = receiptFile?.size ?? (reportedSize || null);
  let fileType: string | null =
    textValue(formData, "receiptType") || receiptFile?.type || null;
  const log = (reason: string, extra: Record<string, unknown> = {}) =>
    logSlipFailure({ reason, tenantUserId: user?.id ?? null, fileSize, fileType, ...extra });

  if (!user || (!receiptPathInput && !receiptFile)) {
    log(!user ? "no_user" : "no_receipt");
    redirect("/payments?error=proof_missing");
  }
  if (amount <= 0 || !TENANT_PAYMENT_METHODS.includes(paymentMethod)) {
    log("bad_amount_or_method", { amount, paymentMethod });
    redirect("/payments?error=proof_missing");
  }

  const proofDateCheck = checkPaymentDate(textValue(formData, "paymentDate"));
  if (!proofDateCheck.ok) {
    redirect(`/payments?error=${proofDateCheck.error}`);
  }

  const supabase = await getAdmin();
  const storage = supabase.storage.from(RECEIPT_BUCKET);

  // ---- 1. Make sure the slip file is in storage ---------------------------
  let receiptPath = "";
  let receiptName = textValue(formData, "receiptName") || "slip";
  let uploadedHere = false;

  if (receiptPathInput) {
    if (!isOwnRentSlipPath(user.id, receiptPathInput)) {
      log("receipt_path_not_owned", { receiptPath: receiptPathInput.slice(0, 120) });
      redirect("/payments?error=proof_failed");
    }
    receiptPath = receiptPathInput;
    const info = await storage.info(receiptPath).catch(() => ({ data: null, error: { message: "info failed" } }));
    if (info.error || !info.data) {
      // Older storage APIs may not have /info; a signed URL only works for an existing file.
      const signed = await storage.createSignedUrl(receiptPath, 60);
      if (signed.error || !signed.data?.signedUrl) {
        log("receipt_not_in_storage", { infoError: info.error?.message, signError: signed.error?.message });
        redirect("/payments?error=proof_failed");
      }
    } else {
      const meta = info.data as { size?: number | null; contentType?: string | null };
      if (typeof meta.size === "number" && meta.size > 0) fileSize = meta.size;
      if (meta.contentType) fileType = meta.contentType;
    }
    fileType = resolveSlipType(receiptName, fileType ?? "") || fileType;
  } else if (receiptFile) {
    const bytes = Buffer.from(await receiptFile.arrayBuffer());
    const type = resolveSlipType(receiptFile.name, receiptFile.type, bytes.subarray(0, 32));
    fileType = type || receiptFile.type || null;
    fileSize = bytes.length;
    const problem = slipProblem({ size: bytes.length, type }, SLIP_MAX_BYTES);
    if (problem) {
      log(`fallback_file_${problem}`, { declaredType: receiptFile.type });
      redirect(`/payments?error=${problem === "too_large" ? "proof_file_size" : "proof_file_type"}`);
    }
    receiptName = slipFileName(receiptFile.name, type);
    receiptPath = rentSlipStoragePath({
      userId: user.id,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      type,
      uniqueId: randomUUID(),
    });
    const { error: uploadError } = await storage.upload(receiptPath, bytes, {
      contentType: type,
      upsert: false,
    });
    if (uploadError) {
      log(`fallback_storage_upload: ${uploadError.message}`);
      redirect("/payments?error=proof_failed");
    }
    uploadedHere = true;
  }

  // A slip already recorded under this exact path means this request is a
  // repeat (double tap, retry after a lost response): treat it as success.
  const { data: samePathRows } = await supabase
    .from("payment_submissions")
    .select("id")
    .eq("receipt_url", receiptPath)
    .limit(1);
  if (samePathRows?.length) {
    redirect("/payments?proof=1");
  }

  // Remove a slip file nobody uses, then show the reason.
  const discardAndRedirect = async (url: string): Promise<never> => {
    await storage.remove([receiptPath]).catch(() => undefined);
    redirect(url);
  };

  // ---- 2. Work out which bill(s) this slip is for ------------------------
  const { data: tenantRecords } = await supabase
    .from("tenants")
    .select("id")
    .eq("profile_id", user.id);
  const tenantIds = (tenantRecords ?? []).map((tenant) => tenant.id);
  if (!tenantIds.length) {
    log("no_tenant_record");
    await discardAndRedirect("/payments?error=proof_missing");
  }

  const { data: tenancies } = await supabase
    .from("tenancies")
    .select("id, property_id, unit_id, room_id, status, checkout_date")
    .in("tenant_id", tenantIds);
  const tenancyIds = (tenancies ?? []).map((tenancy) => tenancy.id);
  if (!tenancyIds.length) {
    log("no_tenancy", { tenantIds });
    await discardAndRedirect("/payments?error=proof_missing");
  }

  const activeTenancies = (tenancies ?? []).filter(
    (tenancy) => tenancy.status === "active" && tenancy.checkout_date == null,
  );
  const billSelect =
    "id, tenancy_id, tenant_id, property_id, unit_id, room_id, bill_month, due_date, issued_at, amount, deposit_amount, paid_amount, status, tenant_facing, removed_at, invoice_number";
  const billIds = selectedBillIds([
    ...formData.getAll("rentBillIds"),
    ...formData.getAll("rentBillId"),
  ]);

  let targetBills: RentBillRow[] = [];
  let unassignedTenancy: (typeof activeTenancies)[number] | null = null;

  if (billIds.length) {
    const { data: chosen } = await supabase
      .from("rent_bills")
      .select(billSelect)
      .in("id", billIds)
      .in("tenancy_id", tenancyIds);
    const chosenRows = (chosen ?? []) as RentBillRow[];
    if (chosenRows.length !== billIds.length) {
      log("bill_not_found", { billIds, found: chosenRows.map((bill) => bill.id) });
      await discardAndRedirect("/payments?error=proof_missing");
    }
    const { data: pendingRows } = await supabase
      .from("payment_submissions")
      .select("rent_bill_id, verification_status")
      .in("rent_bill_id", billIds)
      .eq("verification_status", "pending_verification");
    const states = chosenRows.map((bill) => slipBillState(bill, pendingRows ?? []));
    if (states.includes("pending")) {
      await discardAndRedirect("/payments?error=proof_duplicate");
    }
    if (states.includes("closed")) {
      await discardAndRedirect("/payments?error=proof_closed");
    }
    targetBills = chosenRows
      .slice()
      .sort((left, right) =>
        String(left.bill_month ?? "").localeCompare(String(right.bill_month ?? "")) ||
        billIds.indexOf(left.id) - billIds.indexOf(right.id),
      );
  } else {
    // No bill on screen (none issued yet, or every open bill already has a
    // slip waiting). Attach to the oldest open bill without a waiting slip,
    // otherwise keep it unassigned for admin to link.
    const requestedTenancyId = textValue(formData, "tenancyId");
    const tenancy = requestedTenancyId
      ? activeTenancies.find((row) => row.id === requestedTenancyId)
      : activeTenancies.length === 1
        ? activeTenancies[0]
        : null;
    if (!tenancy) {
      log("no_target_tenancy", { requestedTenancyId, active: activeTenancies.length });
      await discardAndRedirect("/payments?error=proof_missing");
    }
    const { data: openRows } = await supabase
      .from("rent_bills")
      .select(billSelect)
      .eq("tenancy_id", tenancy!.id)
      .is("removed_at", null)
      .eq("tenant_facing", true)
      .order("bill_month", { ascending: true });
    const openIds = (openRows ?? []).map((bill) => bill.id);
    const { data: pendingRows } = openIds.length
      ? await supabase
          .from("payment_submissions")
          .select("rent_bill_id, verification_status")
          .in("rent_bill_id", openIds)
          .eq("verification_status", "pending_verification")
      : { data: [] };
    const free = ((openRows ?? []) as RentBillRow[]).filter(
      (bill) => slipBillState(bill, pendingRows ?? []) === "ok",
    );
    const oldest = pickOldestOpenRentBill(
      free.map((bill) => ({ ...bill, bill_month: bill.bill_month ?? "", amount: bill.amount ?? 0, paid_amount: bill.paid_amount ?? 0, status: String(bill.status) })),
    );
    if (oldest) {
      targetBills = [free.find((bill) => bill.id === oldest.id)!];
    } else {
      unassignedTenancy = tenancy!;
      const fingerprint = slipFingerprintFromPath(receiptPath);
      if (fingerprint) {
        const { data: waiting } = await supabase
          .from("payment_submissions")
          .select("id, receipt_url")
          .eq("tenancy_id", tenancy!.id)
          .eq("bill_type", "monthly_rent")
          .is("rent_bill_id", null)
          .eq("verification_status", "pending_verification");
        if ((waiting ?? []).some((row) => slipFingerprintFromPath(row.receipt_url) === fingerprint)) {
          await discardAndRedirect("/payments?error=proof_duplicate");
        }
      }
    }
  }

  // ---- 3. Split the amount and save one submission per bill --------------
  const plan = targetBills.length
    ? splitSlipAmount(
        amount,
        targetBills.map((bill) => ({ id: bill.id, outstanding: billOutstanding(bill) })),
      )
    : [{ billId: null as string | null, amount }];
  if (!plan) {
    await discardAndRedirect("/payments?error=proof_amount_split");
  }

  const referenceNumber = textValue(formData, "referenceNumber") || null;
  const rows = plan!.map((part) => {
    const bill = targetBills.find((row) => row.id === part.billId) ?? null;
    // Room details come from the bill, or from the room when unassigned.
    // (Not `??`: a bill's unit_id is often null and must stay null.)
    const source = bill ?? unassignedTenancy!;
    return {
      tenant_id: user.id,
      tenancy_id: bill ? bill.tenancy_id : unassignedTenancy!.id,
      rent_bill_id: bill?.id ?? null,
      property_id: source.property_id,
      unit_id: source.unit_id,
      room_id: source.room_id,
      bill_month: bill?.bill_month ?? null,
      bill_type: "monthly_rent",
      payment_type: paymentPurpose,
      amount: part.amount,
      payment_date: proofDateCheck.date,
      payment_method: paymentMethod,
      reference_number: referenceNumber,
      receipt_url: receiptPath,
      verification_status: "pending_verification",
    };
  });

  // One insert statement: either every bill gets its row or none does.
  const { data: submissions, error } = await supabase
    .from("payment_submissions")
    .insert(rows)
    .select("id, rent_bill_id");

  if (error || !submissions?.length) {
    if (error?.code === "23505") {
      await discardAndRedirect("/payments?error=proof_duplicate");
    }
    log(`insert_failed: ${error?.code ?? ""} ${error?.message ?? "no rows"}`, {
      bills: targetBills.map((bill) => bill.id),
      uploadedHere,
    });
    await discardAndRedirect("/payments?error=proof_failed");
  }

  await supabase.from("payment_attachments").insert(
    submissions!.map((submission) => ({
      payment_submission_id: submission.id,
      tenant_id: user.id,
      file_path: receiptPath,
      file_name: receiptName,
      content_type: fileType,
    })),
  );

  if (targetBills.length) {
    await supabase
      .from("rent_bills")
      .update({ status: "payment_submitted", updated_at: new Date().toISOString() })
      .in(
        "id",
        targetBills.map((bill) => bill.id),
      );
  }

  revalidatePath("/payments");
  revalidatePath("/payment-verification");
  revalidatePath("/rent-due-tracker");
  revalidatePath("/dashboard");
  redirect("/payments?proof=1");
}
