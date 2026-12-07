import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { invoiceDate, invoiceMonth, ringgitInWords } from "@/lib/invoices/format";
import type { RentalInvoiceView } from "@/lib/data/rental-invoices";
import { commercialDepositSchedule } from "@/lib/tenancy/commercial-deposit-policy";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 36;
const TOP_Y = PAGE_HEIGHT - 32;
const FOOTER_TOP = 118;
const INK = rgb(0.09, 0.07, 0.05);
const MUTED = rgb(0.36, 0.39, 0.43);
const LINE = rgb(0.09, 0.07, 0.05);
const LIGHT = rgb(0.73, 0.75, 0.79);
const CREDIT = rgb(0.02, 0.42, 0.28);
const VOID_RED = rgb(0.6, 0.08, 0.08);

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

type InvoiceLine = {
  item: string;
  description: string;
  qty: string;
  uom: string;
  total: string;
  credit?: boolean;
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
    // Break an oversized token so a long invoice number or reference cannot overflow.
    if (font.widthOfTextAtSize(word, size) > maxWidth) {
      let chunk = "";
      for (const char of word) {
        const next = chunk + char;
        if (chunk && font.widthOfTextAtSize(next, size) > maxWidth) {
          lines.push(chunk);
          chunk = char;
        } else {
          chunk = next;
        }
      }
      line = chunk;
    } else {
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function invoiceLines(invoice: RentalInvoiceView): InvoiceLine[] {
  const month = invoiceMonth(invoice.billMonth).toUpperCase();
  const propertyLabel = [invoice.propertyCode, invoice.propertyName]
    .filter(Boolean)
    .join(" - ");
  const lines: InvoiceLine[] = [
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
  const commercial = commercialDepositSchedule(invoice.grossRentAmount);
  const usesCommercialSplit =
    Boolean(invoice.propertyIsCommercial) &&
    invoice.depositAmount > 0 &&
    Math.abs(invoice.depositAmount - commercial.totalDeposit) < 0.005;
  if (usesCommercialSplit) {
    lines.push({
      item: String(itemNo++),
      description: "COMMERCIAL SECURITY DEPOSIT - 2 MONTHS",
      qty: "1",
      uom: "UNIT",
      total: money.format(commercial.securityDeposit),
    });
    lines.push({
      item: String(itemNo++),
      description: "COMMERCIAL UTILITY DEPOSIT - 0.5 MONTH",
      qty: "1",
      uom: "UNIT",
      total: money.format(commercial.utilityDeposit),
    });
  } else if (invoice.depositAmount > 0) {
    lines.push({
      item: String(itemNo++),
      description: "SECURITY DEPOSIT - FIRST TENANCY INVOICE",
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
  return lines;
}

export function rentalInvoicePdfFilename(invoiceNumber: string) {
  const safe = invoiceNumber
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${safe || "invoice"}.pdf`;
}

export async function createRentalInvoicePdf(invoice: RentalInvoiceView) {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const draw: Draw = { page, regular, bold, y: TOP_Y };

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
    const logoHeight = 28;
    const logoWidth = (logo.width / logo.height) * logoHeight;
    page.drawImage(logo, {
      x: MARGIN_X,
      y: draw.y - 16,
      width: logoWidth,
      height: logoHeight,
    });
  }

  const headerX = MARGIN_X + (logo ? 42 : 0);
  page.drawText("DEKEZ SDN BHD", {
    x: headerX,
    y: draw.y,
    size: 11,
    font: bold,
    color: INK,
  });
  draw.y -= 12;
  for (const line of [
    "202501054747 (1656153-U)",
    "Lot 30, Kian Yap Industrial Estate, Lorong Durian 3,",
    "Kota Kinabalu, Sabah, Malaysia",
    "Tel: +6016-8173911  ·  TIN: C60479177010",
  ]) {
    page.drawText(line, {
      x: headerX,
      y: draw.y,
      size: 7.5,
      font: regular,
      color: MUTED,
    });
    draw.y -= 10;
  }

  const rightEdge = PAGE_WIDTH - MARGIN_X;
  page.drawText("INVOICE", {
    x: rightEdge - bold.widthOfTextAtSize("INVOICE", 16),
    y: TOP_Y,
    size: 16,
    font: bold,
    color: INK,
  });
  const numberWidth = bold.widthOfTextAtSize(invoice.invoiceNumber, 10);
  page.drawText(invoice.invoiceNumber, {
    x: rightEdge - numberWidth,
    y: TOP_Y - 16,
    size: 10,
    font: bold,
    color: INK,
  });
  const statusLabel = invoice.removedAt
    ? "CANCELLED / VOIDED"
    : invoice.invoiceStatus.replaceAll("_", " ").toUpperCase();
  page.drawText(statusLabel, {
    x: rightEdge - regular.widthOfTextAtSize(statusLabel, 8),
    y: TOP_Y - 28,
    size: 8,
    font: regular,
    color: invoice.removedAt ? VOID_RED : MUTED,
  });

  draw.y = Math.min(draw.y, TOP_Y - 54);
  page.drawLine({
    start: { x: MARGIN_X, y: draw.y },
    end: { x: rightEdge, y: draw.y },
    thickness: 1,
    color: LINE,
  });
  draw.y -= 14;

  if (invoice.removedAt) {
    page.drawText("CANCELLED / VOIDED", {
      x: MARGIN_X,
      y: draw.y,
      size: 9,
      font: bold,
      color: VOID_RED,
    });
    draw.y -= 11;
    if (invoice.removalReason) {
      for (const part of wrap(`Reason: ${invoice.removalReason}`, regular, 7.5, 500)) {
        page.drawText(part, { x: MARGIN_X, y: draw.y, size: 7.5, font: regular, color: VOID_RED });
        draw.y -= 10;
      }
    }
    draw.y -= 4;
  }

  page.drawText("BILL TO", {
    x: MARGIN_X,
    y: draw.y,
    size: 7,
    font: bold,
    color: MUTED,
  });
  draw.y -= 11;
  page.drawText(invoice.tenantName, {
    x: MARGIN_X,
    y: draw.y,
    size: 10,
    font: bold,
    color: INK,
  });
  const billToY = draw.y;
  draw.y -= 11;
  const billToDetails = [
    invoice.tenantIdentityNumber ? `ID: ${invoice.tenantIdentityNumber}` : null,
    invoice.tenantPhone ? `Tel: ${invoice.tenantPhone}` : null,
    [invoice.propertyCode, invoice.propertyName, invoice.roomName].filter(Boolean).join(" / "),
    invoice.propertyAddress,
  ].filter((value): value is string => Boolean(value));
  for (const line of billToDetails) {
    for (const part of wrap(line, regular, 7.5, 280)) {
      page.drawText(part, { x: MARGIN_X, y: draw.y, size: 7.5, font: regular, color: MUTED });
      draw.y -= 10;
    }
  }

  const meta: Array<[string, string]> = [
    ["Invoice Date", invoiceDate(invoice.invoiceDate)],
    ["Period", invoiceMonth(invoice.billMonth)],
    ["Due Date", invoiceDate(invoice.dueDate)],
    ["Terms", "Due on date shown"],
  ];
  let metaY = billToY;
  const metaLabelX = 360;
  const metaValueX = rightEdge;
  for (const [label, value] of meta) {
    page.drawText(label, { x: metaLabelX, y: metaY, size: 7.5, font: bold, color: MUTED });
    page.drawText(value, {
      x: metaValueX - regular.widthOfTextAtSize(value, 7.5),
      y: metaY,
      size: 7.5,
      font: regular,
      color: INK,
    });
    metaY -= 11;
  }
  draw.y = Math.min(draw.y, metaY) - 6;

  const lines = invoiceLines(invoice);
  const colItem = MARGIN_X + 4;
  const colDesc = MARGIN_X + 28;
  const colQty = 400;
  const colUom = 440;
  const colTotal = rightEdge - 6;
  const descWidth = 360;

  page.drawRectangle({
    x: MARGIN_X,
    y: draw.y - 4,
    width: PAGE_WIDTH - MARGIN_X * 2,
    height: 16,
    color: INK,
  });
  const headerLabels: Array<[string, number, "left" | "right"]> = [
    ["NO", colItem, "left"],
    ["DESCRIPTION", colDesc, "left"],
    ["QTY", colQty, "left"],
    ["UOM", colUom, "left"],
    ["TOTAL", colTotal, "right"],
  ];
  for (const [label, x, align] of headerLabels) {
    const width = bold.widthOfTextAtSize(label, 7);
    page.drawText(label, {
      x: align === "right" ? x - width : x,
      y: draw.y,
      size: 7,
      font: bold,
      color: rgb(1, 1, 1),
    });
  }
  draw.y -= 16;

  const bodyStart = draw.y;
  const estimateRowHeight = (line: InvoiceLine, fontSize: number) =>
    Math.max(fontSize + 6, wrap(line.description, regular, fontSize, descWidth).length * (fontSize + 2) + 6);
  let fontSize = 8;
  let needed = lines.reduce((sum, line) => sum + estimateRowHeight(line, fontSize), 0);
  const available = Math.max(40, bodyStart - FOOTER_TOP - 72);
  if (needed > available) {
    fontSize = 7;
    needed = lines.reduce((sum, line) => sum + estimateRowHeight(line, fontSize), 0);
  }
  if (needed > available) {
    fontSize = 6.5;
  }

  for (const line of lines) {
    const descLines = wrap(line.description, regular, fontSize, descWidth);
    const rowHeight = Math.max(fontSize + 6, descLines.length * (fontSize + 2) + 6);
    page.drawText(line.item, { x: colItem, y: draw.y, size: fontSize, font: regular, color: INK });
    descLines.forEach((part, index) => {
      page.drawText(part, {
        x: colDesc,
        y: draw.y - index * (fontSize + 2),
        size: fontSize,
        font: regular,
        color: line.credit ? CREDIT : INK,
      });
    });
    page.drawText(line.qty, { x: colQty, y: draw.y, size: fontSize, font: regular, color: INK });
    page.drawText(line.uom, { x: colUom, y: draw.y, size: fontSize, font: regular, color: INK });
    page.drawText(line.total, {
      x: colTotal - regular.widthOfTextAtSize(line.total, fontSize),
      y: draw.y,
      size: fontSize,
      font: regular,
      color: INK,
    });
    draw.y -= rowHeight;
    page.drawLine({
      start: { x: MARGIN_X, y: draw.y + 4 },
      end: { x: rightEdge, y: draw.y + 4 },
      thickness: 0.4,
      color: LIGHT,
    });
  }

  draw.y = Math.max(draw.y - 8, FOOTER_TOP + 54);
  const words = ringgitInWords(invoice.invoiceTotal);
  page.drawText("AMOUNT IN WORDS", {
    x: MARGIN_X,
    y: draw.y,
    size: 7,
    font: bold,
    color: MUTED,
  });
  const totals = [
    ["Amount Payable", money.format(invoice.invoiceTotal)],
    ["Paid", money.format(invoice.invoicePaidAmount)],
    ["Outstanding", money.format(invoice.outstanding)],
  ] as const;
  let totalY = draw.y;
  for (const [label, value] of totals) {
    const isOutstanding = label === "Outstanding";
    const font = isOutstanding ? bold : regular;
    page.drawText(label, { x: 360, y: totalY, size: isOutstanding ? 9 : 8, font, color: INK });
    page.drawText(value, {
      x: rightEdge - font.widthOfTextAtSize(value, isOutstanding ? 9 : 8),
      y: totalY,
      size: isOutstanding ? 9 : 8,
      font,
      color: INK,
    });
    totalY -= isOutstanding ? 13 : 12;
  }
  draw.y -= 11;
  for (const part of wrap(words, regular, 8, 300)) {
    page.drawText(part, { x: MARGIN_X, y: draw.y, size: 8, font: regular, color: INK });
    draw.y -= 11;
  }

  // Payment and signature stay in a fixed footer so the invoice never flows onto a second page.
  page.drawLine({
    start: { x: MARGIN_X, y: FOOTER_TOP + 8 },
    end: { x: rightEdge, y: FOOTER_TOP + 8 },
    thickness: 0.7,
    color: LINE,
  });
  let payY = FOOTER_TOP - 6;
  page.drawText("PAYMENT DETAILS", {
    x: MARGIN_X,
    y: payY,
    size: 7,
    font: bold,
    color: MUTED,
  });
  payY -= 11;
  page.drawText("Public Bank Berhad", { x: MARGIN_X, y: payY, size: 8, font: regular, color: INK });
  payY -= 11;
  page.drawText("Account No: 3247421720", { x: MARGIN_X, y: payY, size: 8, font: regular, color: INK });
  payY -= 12;
  for (const part of wrap(
    "Please include the invoice number as the payment reference. Payments are reflected only after verification by DEKEZ.",
    regular,
    7,
    330,
  )) {
    page.drawText(part, { x: MARGIN_X, y: payY, size: 7, font: regular, color: MUTED });
    payY -= 9;
  }
  if (invoice.notes) {
    payY -= 2;
    for (const part of wrap(`Notes: ${invoice.notes}`, regular, 7, 330).slice(0, 3)) {
      page.drawText(part, { x: MARGIN_X, y: payY, size: 7, font: regular, color: MUTED });
      payY -= 9;
    }
  }

  try {
    const signatureBytes = await readFile(
      path.join(process.cwd(), "public/dekez-authorised-signature.png"),
    );
    const signature = await pdf.embedPng(signatureBytes);
    const signatureWidth = 96;
    const signatureHeight = Math.min(
      36,
      (signature.height / signature.width) * signatureWidth,
    );
    page.drawImage(signature, {
      x: rightEdge - signatureWidth,
      y: 46,
      width: signatureWidth,
      height: signatureHeight,
    });
  } catch {
    page.drawText("DEKEZ SDN BHD", {
      x: rightEdge - bold.widthOfTextAtSize("DEKEZ SDN BHD", 9),
      y: 64,
      size: 9,
      font: bold,
      color: INK,
    });
  }
  page.drawLine({
    start: { x: rightEdge - 120, y: 42 },
    end: { x: rightEdge, y: 42 },
    thickness: 0.6,
    color: LINE,
  });
  page.drawText("Authorised Signature", {
    x: rightEdge - regular.widthOfTextAtSize("Authorised Signature", 7.5),
    y: 32,
    size: 7.5,
    font: regular,
    color: MUTED,
  });

  return pdf.save();
}
