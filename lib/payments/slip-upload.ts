// Browser-side preparation of payment slips. Never imported on the server.
//
// Goal: almost every slip a tenant picks can be sent. Order of attempts:
// 1. Read the first bytes to learn the real type (Android often sends an
//    empty or wrong MIME type) and relabel the file.
// 2. Large photos are shrunk to a JPG so they upload fast on mobile data.
// 3. HEIC/HEIF and other formats storage refuses are converted to JPG, first
//    with the browser's own decoder, then with a HEIC decoder loaded only
//    when needed (Android Chrome, WhatsApp/Facebook in-app browsers).
// 4. If shrinking fails, the original is still used when storage accepts it
//    (JPG/PNG/WebP/PDF up to 10 MB). Admin checks every slip by eye anyway.
import { OTHER_PAYMENT_MAX_FILE_BYTES } from "@/lib/payments/other-payment";
import {
  SLIP_MAX_BYTES,
  formatSlipMegabytes,
  isStorageSlipType,
  resolveSlipType,
  slipFileName,
  type SlipStorageType,
} from "@/lib/payments/slip-file";
import { slipMessages } from "@/lib/payments/slip-submission";

export type PreparedSlip = {
  file: File;
  type: SlipStorageType;
  /** What happened, for the failure log only. */
  steps: string[];
};

export class SlipPrepareError extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
    this.name = "SlipPrepareError";
  }
}

async function readHead(file: Blob, length = 32) {
  try {
    return new Uint8Array(await file.slice(0, length).arrayBuffer());
  } catch {
    return new Uint8Array();
  }
}

type Decoded = {
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  close: () => void;
};

async function decodeImage(blob: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        close: () => bitmap.close?.(),
      };
    } catch {
      // Fall through to <img>: Safari decodes HEIC there, some WebViews too.
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("decode failed"));
      element.src = url;
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("empty image");
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      draw: (ctx, w, h) => ctx.drawImage(image, 0, 0, w, h),
      close: () => undefined,
    };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/** Re-encodes an image as JPG under maxBytes, trying smaller sizes. */
async function encodeJpegUnder(blob: Blob, name: string, maxBytes: number): Promise<File | null> {
  let decoded: Decoded;
  try {
    decoded = await decodeImage(blob);
  } catch {
    return null;
  }
  try {
    const longest = Math.max(decoded.width, decoded.height);
    for (const [maxSide, quality] of [
      [2560, 0.85],
      [2000, 0.8],
      [1600, 0.75],
      [1280, 0.7],
      [1000, 0.65],
    ] as const) {
      const scale = Math.min(1, maxSide / longest);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(decoded.width * scale));
      canvas.height = Math.max(1, Math.round(decoded.height * scale));
      const context = canvas.getContext("2d");
      if (!context) return null;
      // White background so transparent PNG/HEIC areas do not turn black.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      decoded.draw(context, canvas.width, canvas.height);
      const out = await new Promise<Blob | null>((resolve) => {
        try {
          canvas.toBlob(resolve, "image/jpeg", quality);
        } catch {
          resolve(null);
        }
      });
      canvas.width = 0;
      canvas.height = 0;
      if (out && out.size > 0 && out.size <= maxBytes) {
        return new File([out], slipFileName(name, "image/jpeg"), { type: "image/jpeg" });
      }
    }
    return null;
  } finally {
    decoded.close();
  }
}

/** HEIC/HEIF decoder for browsers without one. Loaded only when needed. */
async function heicToJpeg(file: Blob): Promise<Blob | null> {
  try {
    const { heicTo } = await import("heic-to/next");
    return await heicTo({ blob: file, type: "image/jpeg", quality: 0.85 });
  } catch {
    return null;
  }
}

function relabel(file: File, type: SlipStorageType) {
  const name = slipFileName(file.name, type);
  return file.type === type && file.name === name
    ? file
    : new File([file], name, { type, lastModified: file.lastModified });
}

/**
 * Prepares a payment slip.
 * - targetBytes: shrink photos above this (best effort).
 * - maxBytes: hard limit; the original is used if shrinking fails and it fits.
 * Throws SlipPrepareError with a Malay message when nothing usable is possible.
 */
export async function prepareSlip(
  file: File,
  options: { targetBytes: number; maxBytes: number },
): Promise<PreparedSlip> {
  const steps: string[] = [];
  if (!file || file.size <= 0) {
    throw new SlipPrepareError(slipMessages.fileUnreadable, "empty_file");
  }
  const head = await readHead(file);
  const type = resolveSlipType(file.name, file.type, head);
  steps.push(`type:${file.type || "none"}->${type || "unknown"}`);

  if (type === "application/pdf") {
    if (file.size <= options.maxBytes) return { file: relabel(file, type), type, steps };
    throw new SlipPrepareError(
      options.maxBytes >= SLIP_MAX_BYTES
        ? slipMessages.fileTooLarge
        : `PDF ini ${formatSlipMegabytes(file.size)}. Sila ambil screenshot slip dan upload screenshot itu, atau hantar melalui WhatsApp 016-8173911.`,
      "pdf_too_large",
    );
  }

  if (isStorageSlipType(type)) {
    if (file.size <= options.targetBytes) return { file: relabel(file, type), type, steps };
    const shrunk = await encodeJpegUnder(file, file.name, options.targetBytes);
    if (shrunk) {
      steps.push("shrunk");
      return { file: shrunk, type: "image/jpeg", steps };
    }
    steps.push("shrink_failed");
    if (file.size <= options.maxBytes) return { file: relabel(file, type), type, steps };
    const harder = await encodeJpegUnder(file, file.name, options.maxBytes);
    if (harder) return { file: harder, type: "image/jpeg", steps };
    throw new SlipPrepareError(slipMessages.fileTooLarge, "image_too_large");
  }

  // HEIC/HEIF, AVIF, GIF, BMP, TIFF or unknown: convert to JPG.
  const native = await encodeJpegUnder(file, file.name, options.targetBytes)
    ?? await encodeJpegUnder(file, file.name, options.maxBytes);
  if (native) {
    steps.push("converted_native");
    return { file: native, type: "image/jpeg", steps };
  }
  if (!type || type === "image/heic" || type === "image/heif") {
    const jpeg = await heicToJpeg(file);
    if (jpeg && jpeg.size > 0) {
      steps.push("converted_heic");
      const fitted = jpeg.size <= options.targetBytes
        ? new File([jpeg], slipFileName(file.name, "image/jpeg"), { type: "image/jpeg" })
        : await encodeJpegUnder(jpeg, file.name, options.targetBytes)
          ?? (jpeg.size <= options.maxBytes
            ? new File([jpeg], slipFileName(file.name, "image/jpeg"), { type: "image/jpeg" })
            : null);
      if (fitted) return { file: fitted, type: "image/jpeg", steps };
    }
  }
  throw new SlipPrepareError(slipMessages.fileUnreadable, `cannot_convert:${type || "unknown"}`);
}

/** SHA-256 of a file as hex, or null where the browser cannot compute it. */
export async function slipSha256(file: Blob): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null;
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

/**
 * Small uploads that still go through a server action (maintenance photos,
 * electricity top-up slips): keep the file under 3 MB.
 * Throws an Error with a message the tenant can read.
 */
export async function prepareSlipForUpload(file: File): Promise<File> {
  const prepared = await prepareSlip(file, {
    targetBytes: OTHER_PAYMENT_MAX_FILE_BYTES,
    maxBytes: OTHER_PAYMENT_MAX_FILE_BYTES,
  });
  return prepared.file;
}
