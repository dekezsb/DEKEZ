// Rent slip file rules shared by the browser and the server. Pure functions
// only (no DOM, no Node APIs) so they run in both places and in unit tests.
//
// Storage (bucket "payment-receipts") accepts JPG, PNG, WebP and PDF up to
// 10 MB. Tenants send whatever their phone produces: camera photos of any
// size, HEIC/HEIF, screenshots, PDFs, and on some Android browsers files with
// an empty or wrong MIME type. We trust the file's first bytes over its label.

export const SLIP_MAX_BYTES = 10 * 1024 * 1024;
/**
 * Fallback path only: when the direct upload to storage fails, the slip is
 * sent inside the server action request instead. next.config bodySizeLimit is
 * 4 MB and Vercel caps a function body at ~4.5 MB, so stay well below both.
 */
export const SLIP_SERVER_ACTION_MAX_BYTES = 3.5 * 1024 * 1024;

export const SLIP_STORAGE_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type SlipStorageType = (typeof SLIP_STORAGE_TYPES)[number];

export const SLIP_WHATSAPP_NUMBER = "016-8173911";
export const SLIP_WHATSAPP_LINK = "https://wa.me/60168173911";

const extensionTypes: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jpe: "image/jpeg",
  jfif: "image/jpeg",
  pjpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
  heic: "image/heic",
  heif: "image/heif",
  hif: "image/heif",
  avif: "image/avif",
  gif: "image/gif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  dng: "image/x-adobe-dng",
};

const typeAliases: Record<string, string> = {
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "image/x-citrix-jpeg": "image/jpeg",
  "image/x-png": "image/png",
  "image/x-citrix-png": "image/png",
  "application/x-pdf": "application/pdf",
  "image/heic-sequence": "image/heic",
  "image/heif-sequence": "image/heif",
};

export function isStorageSlipType(type: string): type is SlipStorageType {
  return (SLIP_STORAGE_TYPES as readonly string[]).includes(type);
}

/**
 * Detects the real file type from its first bytes (16 are enough).
 * Returns null when the bytes match nothing we know.
 */
export function sniffSlipType(head: Uint8Array | ArrayLike<number>): string | null {
  const b = head;
  const at = (i: number) => (i < b.length ? b[i] : -1);
  const ascii = (start: number, text: string) =>
    [...text].every((char, i) => at(start + i) === char.charCodeAt(0));

  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (at(0) === 0x89 && ascii(1, "PNG")) return "image/png";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  // PDF: "%PDF" usually at 0; some generators put a few junk bytes first.
  for (let i = 0; i <= 8; i += 1) if (ascii(i, "%PDF")) return "application/pdf";
  if (ascii(0, "GIF8")) return "image/gif";
  if (ascii(0, "BM")) return "image/bmp";
  if (ascii(4, "ftyp")) {
    const brand = String.fromCharCode(at(8), at(9), at(10), at(11)).toLowerCase();
    if (["avif", "avis"].includes(brand)) return "image/avif";
    if (["heic", "heix", "hevc", "hevx", "heim", "heis"].includes(brand)) return "image/heic";
    if (["mif1", "msf1", "heif"].includes(brand)) return "image/heif";
  }
  if ((at(0) === 0x49 && at(1) === 0x49 && at(2) === 0x2a) || (at(0) === 0x4d && at(1) === 0x4d && at(3) === 0x2a)) {
    return "image/tiff";
  }
  return null;
}

export function typeFromName(name: string): string {
  const extension = String(name ?? "").match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase() ?? "";
  return extensionTypes[extension] ?? "";
}

/**
 * Best guess of a slip's real type: first bytes, then the declared type, then
 * the file extension. Empty, "application/octet-stream" and other generic
 * labels from Android pickers are ignored.
 */
export function resolveSlipType(
  name: string,
  declaredType: string,
  head?: Uint8Array | ArrayLike<number> | null,
): string {
  const sniffed = head && head.length ? sniffSlipType(head) : null;
  if (sniffed) return sniffed;
  const declared = String(declaredType ?? "").trim().toLowerCase().split(";")[0];
  const aliased = typeAliases[declared] ?? declared;
  const generic = !aliased || aliased === "application/octet-stream" || aliased === "binary/octet-stream" || aliased === "application/unknown" || aliased === "*/*";
  if (!generic && aliased.includes("/")) return aliased;
  return typeFromName(name) || (generic ? "" : aliased);
}

export function slipExtension(type: string) {
  switch (type) {
    case "application/pdf":
      return "pdf";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "jpg";
  }
}

/** File name with the extension that matches its real type. */
export function slipFileName(name: string, type: string) {
  const base =
    String(name ?? "")
      .replace(/\.[a-z0-9]{1,8}$/i, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "slip";
  return `${base}.${slipExtension(type)}`;
}

const HASH = /^[0-9a-f]{16,64}$/;
const PATH_PART = /^[a-zA-Z0-9._-]+$/;

/**
 * Storage path for a tenant rent slip. It starts with the tenant's auth user
 * id (storage policies and the server check this) and carries the first 16
 * characters of the file's SHA-256 so a repeat of the same file for the same
 * bill can be recognised without any new database column.
 */
export function rentSlipStoragePath(input: {
  userId: string;
  sha256: string | null | undefined;
  type: string;
  uniqueId: string;
  now?: Date;
}) {
  const fingerprint = HASH.test(String(input.sha256 ?? "").toLowerCase())
    ? String(input.sha256).toLowerCase().slice(0, 16)
    : "nohash";
  const stamp = (input.now ?? new Date()).getTime();
  const unique = String(input.uniqueId).replace(/[^a-zA-Z0-9-]/g, "").slice(0, 36) || "x";
  return `${input.userId}/rent-slips/monthly_rent-${stamp}-${unique}-${fingerprint}.${slipExtension(input.type)}`;
}

/** True when a client-reported path is a rent slip in this tenant's own folder. */
export function isOwnRentSlipPath(userId: string, path: string) {
  if (!userId || typeof path !== "string") return false;
  const parts = path.split("/");
  return (
    parts.length === 3 &&
    parts[0] === userId &&
    parts[1] === "rent-slips" &&
    PATH_PART.test(parts[2]) &&
    parts[2].startsWith("monthly_rent-") &&
    !path.includes("..")
  );
}

/** The 16-character file fingerprint inside a rent slip path, or null. */
export function slipFingerprintFromPath(path: string | null | undefined) {
  const match = String(path ?? "").match(/-([0-9a-f]{16})\.(?:jpg|png|webp|pdf)$/);
  return match ? match[1] : null;
}

export function formatSlipMegabytes(bytes: number) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Server-side check of a slip before a storage upload ticket is issued or a
 * fallback file is stored. Returns a reason code, or null when acceptable.
 */
export function slipProblem(meta: { size: number; type: string }, maxBytes = SLIP_MAX_BYTES) {
  if (!Number.isFinite(meta.size) || meta.size <= 0) return "empty" as const;
  if (meta.size > maxBytes) return "too_large" as const;
  if (!isStorageSlipType(meta.type)) return "type" as const;
  return null;
}
