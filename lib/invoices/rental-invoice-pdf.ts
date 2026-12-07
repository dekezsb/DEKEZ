import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { invoiceDate, invoiceMonth, ringgitInWords } from "@/lib/invoices/format";
import type { RentalInvoiceView } from "@/lib/data/rental-invoices";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 48;
const INK = rgb(0.09, 0.07, 0.05);
const MUTED = rgb(0.36, 0.39, 0.43);
const LINE = rgb(0.09, 0.07, 0.05);
const LIGHT = rgb(0.73, 0.75, 0.79);

const money = new Intl.NumberFormat("en-MY", {
  currency: "MYR",
  minimumFractionDigits: 2,
  style: "currency",
});

type Draw = {
  page: PDFPage;
  regular: PDFFont;
  bold: PDFFont;
  y: number;
};

function wrap(text: string, font: PDFFont, size: number, maxWidth: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = word;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

export function rentalInvoicePdfFilename(invoiceNumber: string) {
  const safe = invoiceNumber.replace(/[^A-Za-z0-9._-]+/g, "-");
  return `DEKEZ-${safe || "invoice"}.pdf`;
}

export async function createRentalInvoicePdf(invoice: RentalInvoiceView) {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const draw: Draw = { page, regular, bold, y: PAGE_HEIGHT - 46 };

  let logo = null as Awaited<ReturnType<typeof pdf.embedJpg>> | null;
  try {
    const logoBytes = await readFile(
      path.join(process.cwd(), "public/dekez-logo.jpg"),
    );
    logo = await pdf.embedJpg(logoBytes);
  } catch {
    logo = null;
  }

  if (logo) {
    const logoHeight = 42;
    const logoWidth = (logo.width / logo.height) * logoHeight;
    page.drawImage(logo, {
      x: MARGIN_X,
      y: draw.y - 8,
      width: logoWidth,
      height: logoHeight,
    });
  }

  const headerX = MARGIN_X + (logo ? 52 : 0);
  draw.y += 18;
  page.drawText("DEKEZ SDN BHD", {
    x: headerX,
    y: draw.y,
    size: 13,
    font: bold,
    color: INK,
  });
  draw.y -= 14;
  page.drawText("202501054747 (1656153-U)", {
    x: headerX,
    y: draw.y,
    size: 8,
    font: regular,
    color: MUTED,
  });
  draw.y -= 12;
  for (const line of [
    "Lot 30, Kian Yap Industrial Estate, Lorong Durian 3,",
    "Kota Kinabalu, Sabah, Malaysia",
    "Tel: +6016-8173911",
    "TIN: C60479177010",
  ]) {
    page.drawText(line, {
      x: headerX,
      y: draw.y,
      size: 8,
      font: regular,
      color: MUTED,
    });
    draw.y -= 11;
  }

  page.drawText("INVOICE", {
    x: PAGE_WIDTH - MARGIN_X - bold.widthOfTextAtSize("INVOICE", 22),
    y: PAGE_HEIGHT - 52,
    size: 22,
    font: bold,
    color: INK,
  });
  const numberWidth = bold.widthOfTextAtSize(invoice.invoiceNumber, 10);
  page.drawText(invoice.invoiceNumber, {
    x: PAGE_WIDTH - MARGIN_X - numberWidth,
    y: PAGE_HEIGHT - 68,
    size: 10,
    font: bold,
    color: INK,
  });
  const statusLabel = invoice.invoiceStatus.replaceAll("_", " ").toUpperCase();
  const statusWidth = regular.widthOfTextAtSize(statusLabel, 8);
  page.drawText(statusLabel, {
    x: PAGE_WIDTH - MARGIN_X - statusWidth,
    y: PAGE_HEIGHT - 82,
    size: 8,
    font: regular,
    color: MUTED,
  });

  draw.y = Math.min(draw.y, PAGE_HEIGHT - 118);
  page.drawLine({
    start: { x: MARGIN_X, y: draw.y },
    end: { x: PAGE_WIDTH - MARGIN_X, y: draw.y },
    thickness: 1.4,
    color: LINE,
  });
  draw.y -= 18;

  if (invoice.status === "cancelled") {
    page.drawText("CANCELLED / VOIDED", {
      x: MARGIN_X,
      y: draw.y,
      size: 11,
      font: bold,
      color: rgb(0.62, 0.08, 0.08),
    });
    draw.y -= 16;
    if (invoice.removalReason) {
      page.drawText(`Reason: ${invoice.removalReason}`, {
        x: MARGIN_X,
        y: draw.y,
        size: 8,
        font: regular,
        color: rgb(0.62, 0.08, 0.08),
      });
      draw.y -= 16;
    }
  }

  page.drawText("BILLED TO", {
    x: MARGIN_X,
    y: draw.y,
    size: 7.5,
    font: bold,
    color: MUTED,
  });
  draw.y -= 13;
  page.drawText(invoice.tenantName, {
    x: MARGIN_X,
    y: draw.y,
    size: 11,
    font: bold,
    color: INK,
  });
  draw.y -= 13;
  if (invoice.tenantIdentityNumber) {
    page.drawText(`IC / Passport: ${invoice.tenantIdentityNumber}`, {
      x: MARGIN_X,
      y: draw.y,
      size: 8,
      font: regular,
      color: MUTED,
    });
    draw.y -= 11;
  }
  if (invoice.tenantPhone) {
    page.drawText(invoice.tenantPhone, {
      x: MARGIN_X,
      y: draw.y,
      size: 8,
      font: regular,
      color: MUTED,
    });
    draw.y -= 11;
  }

  const dateX = 360;
  let metaY = draw.y + (invoice.tenantPhone || invoice.tenantIdentityNumber ? 24 : 13);
  page.drawText("Invoice Date", {
    x: dateX,
    y: metaY,
    size: 8,
    font: bold,
    color: MUTED,
  });
  page.drawText(invoiceDate(invoice.invoiceDate), {
    x: dateX + 80,
    y: metaY,
    size: 8,
    font: regular,
    color: INK,
  });
  metaY -= 12;
  page.drawText("Terms", {
    x: dateX,
    y: metaY,
    size: 8,
    font: bold,
    color: MUTED,
  });
  page.drawText("C.O.D.", {
    x: dateX + 80,
    y: metaY,
    size: 8,
    font: regular,
    color: INK,
  });

  draw.y -= 8;
  page.drawText("RENTAL PREMISES", {
    x: MARGIN_X,
    y: draw.y,
    size: 7.5,
    font: bold,
    color: MUTED,
  });
  draw.y -= 12;
  const propertyLabel = [invoice.propertyCode, invoice.propertyName]
    .filter(Boolean)
    .join(" - ");
  for (const line of [
    propertyLabel,
    invoice.roomName,
    invoice.propertyAddress ?? "Property address not recorded",
  ]) {
    page.drawText(line, {
      x: MARGIN_X,
      y: draw.y,
      size: 8,
      font: regular,
      color: INK,
    });
    draw.y -= 11;
  }

  draw.y -= 8;
  const tableTop = draw.y;
  const colItem = MARGIN_X + 4;
  const colDesc = MARGIN_X + 36;
  const colQty = 390;
  const colUom = 430;
  const colTotal = PAGE_WIDTH - MARGIN_X - 8;
  page.drawRectangle({
    x: MARGIN_X,
    y: tableTop - 16,
    width: PAGE_WIDTH - MARGIN_X * 2,
    height: 18,
    color: INK,
  });
  const headerColor = rgb(1, 1, 1);
  page.drawText("ITEM", { x: colItem, y: tableTop - 11, size: 7, font: bold, color: headerColor });
  page.drawText("DESCRIPTION", { x: colDesc, y: tableTop - 11, size: 7, font: bold, color: headerColor });
  page.drawText("QTY", { x: colQty, y: tableTop - 11, size: 7, font: bold, color: headerColor });
  page.drawText("UOM", { x: colUom, y: tableTop - 11, size: 7, font: bold, color: headerColor });
  const totalHeader = "TOTAL";
  page.drawText(totalHeader, {
    x: colTotal - bold.widthOfTextAtSize(totalHeader, 7),
    y: tableTop - 11,
    size: 7,
    font: bold,
    color: headerColor,
  });

  const month = invoiceMonth(invoice.billMonth).toUpperCase();
  const lines: Array<{ item: string; description: string; qty: string; uom: string; total: string; credit?: boolean }> = [
    {
      item: "1",
      description: `${propertyLabel} ${invoice.roomName} - RENTAL FOR ${month}`,
      qty: "1",
      uom: "UNIT",
      total: money.format(invoice.grossRentAmount),
    },
  ];
  let itemNo = 2;
  if (invoice.referralCreditAmount > 0) {
    lines.push({
      item: String(itemNo++),
      description: "REFERRAL RENTAL CREDIT",
      qty: "1",
      uom: "CREDIT",
      total: `-${money.format(invoice.referralCreditAmount)}`,
      credit: true,
    });
  }
  if (invoice.depositAmount > 0) {
    lines.push({
      item: String(itemNo++),
      description: "SECURITY DEPOSIT",
      qty: "1",
      uom: "UNIT",
      total: money.format(invoice.depositAmount),
    });
  }
  for (const lineItem of invoice.lineItems ?? []) {
    lines.push({
      item: String(itemNo++),
      description: lineItem.description,
      qty: "1",
      uom: "UNIT",
      total: money.format(lineItem.amount),
    });
  }

  draw.y = tableTop - 28;
  for (const line of lines) {
    const descLines = wrap(line.description, regular, 8, 330);
    const rowHeight = Math.max(16, descLines.length * 11 + 6);
    page.drawText(line.item, { x: colItem, y: draw.y, size: 8, font: regular, color: INK });
    descLines.forEach((part, index) => {
      page.drawText(part, {
        x: colDesc,
        y: draw.y - index * 11,
        size: 8,
        font: regular,
        color: line.credit ? rgb(0.02, 0.42, 0.28) : INK,
      });
    });
    page.drawText(line.qty, { x: colQty, y: draw.y, size: 8, font: regular, color: INK });
    page.drawText(line.uom, { x: colUom, y: draw.y, size: 8, font: regular, color: INK });
    page.drawText(line.total, {
      x: colTotal - regular.widthOfTextAtSize(line.total, 8),
      y: draw.y,
      size: 8,
      font: regular,
      color: INK,
    });
    draw.y -= rowHeight;
    page.drawLine({
      start: { x: MARGIN_X, y: draw.y + 8 },
      end: { x: PAGE_WIDTH - MARGIN_X, y: draw.y + 8 },
      thickness: 0.4,
      color: LIGHT,
    });
  }

  draw.y -= 10;
  page.drawText("AMOUNT IN WORDS", {
    x: MARGIN_X,
    y: draw.y,
    size: 7.5,
    font: bold,
    color: MUTED,
  });
  draw.y -= 12;
  const words = wrap(`${ringgitInWords(invoice.invoiceTotal)} only`, regular, 8, 300);
  for (const line of words) {
    page.drawText(line, { x: MARGIN_X, y: draw.y, size: 8, font: regular, color: INK });
    draw.y -= 11;
  }

  const totals = [
    ["Amount Payable", money.format(invoice.invoiceTotal), false],
    ["Paid", money.format(invoice.invoicePaidAmount), false],
    ["Outstanding", money.format(invoice.outstanding), true],
  ] as const;
  let totalY = draw.y + words.length * 11 + 12;
  for (const [label, value, strong] of totals) {
    const font = strong ? bold : regular;
    const size = strong ? 10 : 8;
    page.drawText(label, { x: 360, y: totalY, size, font, color: INK });
    page.drawText(value, {
      x: colTotal - font.widthOfTextAtSize(value, size),
      y: totalY,
      size,
      font,
      color: INK,
    });
    totalY -= strong ? 16 : 13;
  }
  draw.y = Math.min(draw.y, totalY) - 8;

  page.drawLine({
    start: { x: MARGIN_X, y: draw.y },
    end: { x: PAGE_WIDTH - MARGIN_X, y: draw.y },
    thickness: 0.6,
    color: LIGHT,
  });
  draw.y -= 16;
  page.drawText("PAYMENT DETAILS", {
    x: MARGIN_X,
    y: draw.y,
    size: 8,
    font: bold,
    color: INK,
  });
  draw.y -= 13;
  page.drawText("Public Bank Berhad", { x: MARGIN_X, y: draw.y, size: 8, font: regular, color: INK });
  draw.y -= 11;
  page.drawText("Account No: 3247421720", { x: MARGIN_X, y: draw.y, size: 8, font: regular, color: INK });
  draw.y -= 14;
  for (const line of wrap(
    "Please include the invoice number as the payment reference. Payments are reflected only after verification by DEKEZ.",
    regular,
    8,
    320,
  )) {
    page.drawText(line, { x: MARGIN_X, y: draw.y, size: 8, font: regular, color: MUTED });
    draw.y -= 11;
  }
  if (invoice.notes) {
    draw.y -= 4;
    page.drawText(`Notes: ${invoice.notes}`, { x: MARGIN_X, y: draw.y, size: 8, font: regular, color: MUTED });
    draw.y -= 12;
  }

  try {
    const signatureBytes = await readFile(
      path.join(process.cwd(), "public/dekez-authorised-signature.png"),
    );
    const signature = await pdf.embedPng(signatureBytes);
    const signatureWidth = 110;
    const signatureHeight = (signature.height / signature.width) * signatureWidth;
    page.drawImage(signature, {
      x: PAGE_WIDTH - MARGIN_X - signatureWidth,
      y: 70,
      width: signatureWidth,
      height: signatureHeight,
    });
  } catch {
    page.drawText("DEKEZ SDN BHD", {
      x: PAGE_WIDTH - MARGIN_X - bold.widthOfTextAtSize("DEKEZ SDN BHD", 10),
      y: 96,
      size: 10,
      font: bold,
      color: INK,
    });
  }
  page.drawLine({
    start: { x: PAGE_WIDTH - MARGIN_X - 130, y: 68 },
    end: { x: PAGE_WIDTH - MARGIN_X, y: 68 },
    thickness: 0.6,
    color: LINE,
  });
  page.drawText("Authorised Signature", {
    x: PAGE_WIDTH - MARGIN_X - regular.widthOfTextAtSize("Authorised Signature", 8),
    y: 56,
    size: 8,
    font: regular,
    color: MUTED,
  });

  return pdf.save();
}
