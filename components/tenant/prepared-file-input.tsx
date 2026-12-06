"use client";

import { useRef, useState } from "react";
import { prepareSlipForUpload } from "@/lib/payments/slip-upload";

type Props = {
  name: string;
  accept: string;
  className?: string;
  capture?: "environment" | "user";
  required?: boolean;
  /** Text under the file box before a file is chosen. */
  idleHint?: string;
  /** Called with the chosen file name once the file is ready ("" when cleared). */
  onFileReady?: (fileName: string) => void;
};

/**
 * File box for tenant uploads. Phone photos are often 4-10 MB (or HEIC), more
 * than the server accepts in one request. Before the form is sent this shrinks
 * photos to a JPG under 3 MB (and converts HEIC), then swaps the shrunk file
 * into the same input so the normal form submit still works. If the file cannot
 * be used, the input is cleared and the tenant sees a plain reason.
 */
export function PreparedFileInput({
  name,
  accept,
  className,
  capture,
  required,
  idleHint,
  onFileReady,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  async function prepare(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.setCustomValidity("");
    setFailed(false);
    setMessage("");
    onFileReady?.("");
    if (!file) return;

    input.setCustomValidity("Preparing the file. Please wait a moment.");
    setMessage("Preparing your file...");
    try {
      const prepared = await prepareSlipForUpload(file);
      if (prepared !== file) {
        const transfer = new DataTransfer();
        transfer.items.add(prepared);
        input.files = transfer.files;
      }
      input.setCustomValidity("");
      setMessage("File ready to upload.");
      onFileReady?.(prepared.name);
    } catch (error) {
      const reason =
        error instanceof Error && error.message
          ? error.message
          : "This file could not be prepared. Take a screenshot of it and attach that instead.";
      input.value = "";
      input.setCustomValidity(reason);
      setFailed(true);
      setMessage(reason);
      onFileReady?.("");
    }
  }

  return (
    <>
      <input
        accept={accept}
        capture={capture}
        className={className}
        name={name}
        onChange={prepare}
        ref={inputRef}
        required={required}
        type="file"
      />
      {message || idleHint ? (
        <span
          className={`block w-full text-xs ${failed ? "font-semibold text-red-700" : "text-gray-600"}`}
          role={failed ? "alert" : "status"}
        >
          {message || idleHint}
        </span>
      ) : null}
    </>
  );
}
