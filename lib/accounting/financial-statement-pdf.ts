import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { FinancialReportExport } from "./financial-report-export";
import { statementAmount, type StatementLine } from "./financial-statement";

// AutoCount-style printed statement: white paper, black text, centred heading,
// right-aligned amount columns, single rule above subtotals, double rule under finals.
export async function financialStatementPdf(report: FinancialReportExport, generatedAt: Date, unicodeFont?: Uint8Array) {
  const statement = report.statement;
  if (!statement) throw new Error("This report has no printed statement layout.");
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  pdf.registerFontkit(fontkit);
  const unicode = unicodeFont ? await pdf.embedFont(unicodeFont, { subset: false }) : null;
  const fontFor = (text: string, strong: boolean): PDFFont => (/[^\x20-\x7e]/.test(text) ? unicode ?? regular : strong ? bold : regular);
  const clean = (text: string) => text.replace(/\r/g, "").replace(/\t/g, " ").replace(/[\u2010-\u2015]/g, "-").replace(/\u2212/g, "-");
  const W = 595.28, H = 841.89, M = 40, bottom = 70;
  const colW = 92, amountsW = colW * statement.columns.length;
  const labelRight = W - M - amountsW - 8;
  const draft = report.warnings.length > 0;
  let page!: PDFPage, y = 0;
  const width = (t: string, size: number, strong: boolean) => fontFor(t, strong).widthOfTextAtSize(t, size);
  const text = (t: string, x: number, size = 9, strong = false) => { const v = clean(t); page.drawText(v, { x, y, size, font: fontFor(v, strong), color: rgb(0, 0, 0) }); };
  const centred = (t: string, size: number, strong = false) => { const v = clean(t); text(v, (W - width(v, size, strong)) / 2, size, strong); };
  const right = (t: string, xRight: number, size = 9, strong = false) => { const v = clean(t); text(v, xRight - width(v, size, strong), size, strong); };
  const hline = (x1: number, x2: number, yy: number, th = 0.6) => page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: th, color: rgb(0, 0, 0) });
  const colRight = (i: number) => W - M - amountsW + colW * (i + 1) - 6;
  const wrap = (t: string, max: number, size: number, strong: boolean) => {
    const out: string[] = []; let line = "";
    for (const word of clean(t).split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (width(next, size, strong) <= max) { line = next; continue; }
      if (line) out.push(line); line = "";
      for (const ch of word) { if (line && width(line + ch, size, strong) > max) { out.push(line); line = ""; } line += ch; }
    }
    out.push(line); return out;
  };

  function header(first: boolean) {
    page = pdf.addPage([W, H]); y = H - 40;
    const stamp = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kuala_Lumpur" }).format(generatedAt).replace(",", "");
    right(`Printed: ${stamp}`, W - M, 7);
    y -= 28;
    centred(report.company.name, 15, true);
    if (report.company.registration) { y -= 12; centred(`(Co. No. ${report.company.registration})`, 8); }
    y -= 24; centred(statement!.title, 11.5, true);
    for (const sub of statement!.subtitles) { y -= 14; centred(sub, 9); }
    if (draft) { y -= 14; centred("DRAFT - REVIEW REQUIRED / NOT FINAL", 9, true); }
    y -= 26;
    const rows = Math.max(...statement!.columns.map((c) => c.heads.length));
    for (let r = 0; r < rows; r++) {
      statement!.columns.forEach((c, i) => { if (c.heads[r]) right(c.heads[r], colRight(i), 8.5, r === 0); });
      y -= 12;
    }
    hline(M, W - M, y + 5, 0.8); y -= 12;
    void first;
  }
  const need = (h: number) => { if (y - h < bottom) header(false); };

  header(true);
  for (const warning of report.warnings) for (const line of wrap(warning, W - 2 * M, 8, true)) { need(12); text(line, M, 8, true); y -= 11; }
  if (draft) y -= 6;

  const lines = statement.lines;
  const underlineTop = (i: number, values: number[]) => values.forEach((_, c) => hline(W - M - amountsW + colW * c + 14, W - M - amountsW + colW * (c + 1) - 4, y + 10));
  lines.forEach((line: StatementLine, index) => {
    if (line.kind === "gap") { y -= 8; return; }
    if (line.kind === "heading") {
      // keep a heading together with its first account line
      need(40); y -= 6; text(line.label, M + 2, 10.5, true); y -= 17; return;
    }
    const strong = line.kind === "final" || line.kind === "subtotal";
    const indent = line.kind === "line" ? 22 : 10;
    const code = line.kind === "line" && line.code && line.code !== "-" ? `${line.code}  ` : "";
    const label = `${code}${line.label}`;
    const parts = wrap(label, labelRight - M - indent, 9, strong);
    const h = parts.length * 12 + (strong ? 6 : 2);
    need(h + (line.kind === "final" ? 6 : 0));
    parts.forEach((part, j) => { text(part, M + indent, 9, strong); if (j < parts.length - 1) y -= 12; });
    if ("values" in line) {
      line.values.forEach((val, i) => right(statementAmount(val), colRight(i), 9, strong));
      if (line.kind === "subtotal" || line.kind === "final") underlineTop(index, line.values);
      if (line.kind === "final") { hline(W - M - amountsW + 14, W - M - 10, y - 2.5, 0.6); hline(W - M - amountsW + 14, W - M - 10, y - 5, 0.6); }
    }
    y -= strong ? 18 : 14;
  });

  if (statement.notes.length) {
    need(40); y -= 16;
    for (const note of statement.notes) for (const line of wrap(note, W - 2 * M, 7.5, false)) { need(10); text(line, M, 7.5); y -= 10; }
  }
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    page = p; y = 38;
    centred(String(i + 1), 8);
    y = 24; centred("System generated report. Prepared for audit / review purposes.", 7);
    void i;
  });
  pdf.setTitle(`${report.title}${draft ? " - DRAFT" : ""}`);
  pdf.setAuthor(report.company.name);
  pdf.setSubject(`${statement.title}; ${report.scope}`);
  pdf.setCreationDate(generatedAt);
  return { bytes: await pdf.save(), pages: pages.length };
}
