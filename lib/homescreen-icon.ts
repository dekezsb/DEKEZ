import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import sharp from "sharp";

export async function pngLogoResponse(size: number): Promise<NextResponse> {
  const input = await readFile(path.join(process.cwd(), "public", "dekez-logo.jpg"));
  const png = await sharp(input).resize(size, size).png().toBuffer();

  return new NextResponse(png, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
