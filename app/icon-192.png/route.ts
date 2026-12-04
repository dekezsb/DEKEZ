import { pngLogoResponse } from "@/lib/homescreen-icon";

export const runtime = "nodejs";
export const dynamic = "force-static";

export function GET() {
  return pngLogoResponse(192);
}
