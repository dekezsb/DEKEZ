"use client";

import { useRef, useState, useTransition } from "react";
import { Paperclip, Upload } from "lucide-react";
import {
  createRentSlipUpload,
  logRentSlipUploadFailure,
  uploadMonthlyPaymentProof,
} from "@/app/payments/actions";
import { Button } from "@/components/ui/button";
import {
  SLIP_MAX_BYTES,
  SLIP_SERVER_ACTION_MAX_BYTES,
  SLIP_WHATSAPP_LINK,
  SLIP_WHATSAPP_NUMBER,
} from "@/lib/payments/slip-file";
import { slipMessages } from "@/lib/payments/slip-submission";
import {
  prepareSlip,
  SlipPrepareError,
  slipSha256,
  type PreparedSlip,
} from "@/lib/payments/slip-upload";
import { createClient } from "@/lib/supabase/client";

/** Photos above this are shrunk first so they upload quickly on mobile data. */
const DIRECT_TARGET_BYTES = 3 * 1024 * 1024;

type Stage = "idle" | "preparing" | "uploading" | "saving" | "error";

const stageText: Record<Stage, string> = {
  idle: "",
  preparing: "Menyediakan slip... (Preparing the slip)",
  uploading: "Memuat naik slip... (Uploading the slip)",
  saving: "Menghantar... (Submitting)",
  error: "",
};

function errorText(error: unknown) {
  return error instanceof Error && error.message ? error.message : String(error);
}

/**
 * Tenant rent slip form. The slip goes straight from the phone to storage
 * with a one-time signed URL (no 4 MB server limit), then the small form is
 * submitted. If the direct upload is blocked (old WebView, network filter),
 * a slip under 3.5 MB is sent with the form instead. One tap = one submit.
 */
export function RentSlipForm({ children }: { children: React.ReactNode }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [message, setMessage] = useState("");
  const [fileNote, setFileNote] = useState("");
  const [, startTransition] = useTransition();
  const busy = stage === "preparing" || stage === "uploading" || stage === "saving";

  function fail(text: string, log?: { stage: string; reason: string; file?: File | null }) {
    busyRef.current = false;
    setStage("error");
    setMessage(text);
    if (log) {
      void logRentSlipUploadFailure({
        stage: log.stage,
        reason: log.reason,
        size: log.file?.size,
        type: log.file?.type || "(empty)",
        browser: typeof navigator === "undefined" ? "" : navigator.userAgent,
      }).catch(() => undefined);
    }
  }

  async function directUpload(prepared: PreparedSlip, sha256: string | null) {
    const ticket = await createRentSlipUpload({
      size: prepared.file.size,
      type: prepared.type,
      sha256,
    });
    if (!ticket.ok) throw new Error(`ticket:${ticket.code}`);
    const { error } = await createClient()
      .storage.from("payment-receipts")
      .uploadToSignedUrl(ticket.path, ticket.token, prepared.file, {
        contentType: prepared.type,
      });
    if (error) throw new Error(`storage:${error.message}`);
    return ticket.path;
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current) return; // double tap guard
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const picked = fileRef.current?.files?.[0] ?? null;
    if (!picked) {
      setStage("error");
      setMessage("Sila pilih gambar atau PDF slip dahulu. (Please choose the slip first.)");
      return;
    }
    busyRef.current = true;
    setMessage("");
    setStage("preparing");

    let prepared: PreparedSlip;
    try {
      prepared = await prepareSlip(picked, {
        targetBytes: DIRECT_TARGET_BYTES,
        maxBytes: SLIP_MAX_BYTES,
      });
    } catch (error) {
      const reason = error instanceof SlipPrepareError ? error.reason : errorText(error);
      fail(error instanceof SlipPrepareError ? error.message : slipMessages.fileUnreadable, {
        stage: "prepare",
        reason,
        file: picked,
      });
      return;
    }

    const formData = new FormData(form);
    formData.delete("receipt");
    const sha256 = await slipSha256(prepared.file);
    setStage("uploading");
    try {
      const path = await directUpload(prepared, sha256);
      formData.set("receiptPath", path);
    } catch (directError) {
      // Fallback: send the file inside the form when it is small enough.
      let small: File | null = prepared.file.size <= SLIP_SERVER_ACTION_MAX_BYTES ? prepared.file : null;
      if (!small) {
        small = await prepareSlip(prepared.file, {
          targetBytes: SLIP_SERVER_ACTION_MAX_BYTES,
          maxBytes: SLIP_SERVER_ACTION_MAX_BYTES,
        })
          .then((result) => result.file)
          .catch(() => null);
      }
      void logRentSlipUploadFailure({
        stage: small ? "direct_upload_fallback" : "direct_upload",
        reason: `${errorText(directError)} | ${prepared.steps.join(",")}`,
        size: prepared.file.size,
        type: prepared.type,
        browser: typeof navigator === "undefined" ? "" : navigator.userAgent,
      }).catch(() => undefined);
      if (!small) {
        fail(slipMessages.failed);
        return;
      }
      formData.set("receipt", small);
    }

    formData.set("receiptName", prepared.file.name);
    formData.set("receiptType", prepared.type);
    formData.set("receiptSize", String(prepared.file.size));
    setStage("saving");
    startTransition(async () => {
      try {
        await uploadMonthlyPaymentProof(formData);
      } catch (error) {
        // Next normally follows redirect() itself; if it surfaces here, the
        // page is already navigating, so keep the button locked.
        const digest = (error as { digest?: string } | null)?.digest ?? "";
        if (digest.startsWith("NEXT_REDIRECT")) return;
        fail(slipMessages.failed, { stage: "submit", reason: errorText(error), file: prepared.file });
        return;
      }
      busyRef.current = false;
      setStage("idle");
    });
  }

  return (
    <form className="space-y-5" onSubmit={onSubmit}>
      {children}

      <label className="block">
        <span className="text-sm font-semibold text-gray-800">
          Slip bayaran <span className="font-normal text-gray-600">(Transfer slip)</span>
        </span>
        <span className="mt-2 flex min-h-14 flex-wrap items-center gap-3 rounded-md border border-dashed border-[#b8892c] bg-[#fbf6e9] px-4 py-2 text-sm font-semibold text-[#8a641d]">
          <Paperclip className="h-4 w-4" />
          <input
            accept="image/*,.pdf,application/pdf,.heic,.heif"
            className="min-w-0 flex-1 text-sm file:mr-3 file:rounded file:border-0 file:bg-[#b8892c] file:px-3 file:py-2 file:font-semibold file:text-white"
            data-testid="rent-slip-file"
            disabled={busy}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              setMessage("");
              if (stage === "error") setStage("idle");
              setFileNote(file ? file.name || "Slip dipilih" : "");
            }}
            ref={fileRef}
            required
            type="file"
          />
          <span className="block w-full text-xs font-normal text-gray-600">
            {fileNote
              ? `Dipilih: ${fileNote}`
              : "Gambar, screenshot atau PDF slip. Semua jenis gambar boleh. (Photo, screenshot or PDF.)"}
          </span>
        </span>
      </label>

      {message ? (
        <div
          className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
          role="alert"
        >
          <p>{message}</p>
          <a
            className="mt-2 inline-block font-semibold text-emerald-700 underline"
            href={SLIP_WHATSAPP_LINK}
            rel="noreferrer"
            target="_blank"
          >
            WhatsApp {SLIP_WHATSAPP_NUMBER}
          </a>
        </div>
      ) : null}

      <Button className="h-12 w-full sm:w-auto" disabled={busy} type="submit">
        <Upload className="h-4 w-4" />
        {busy ? stageText[stage] : "Hantar bayaran (Submit payment)"}
      </Button>
    </form>
  );
}
