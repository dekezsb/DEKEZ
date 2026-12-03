// Dekez financial year runs 1 July to 30 June (NOT calendar year).
// July-December -> FY starts 1 July that year; January-June -> FY starts 1 July previous year.
export function financialYearStart(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return `${month >= 7 ? year : year - 1}-07-01`;
}
export function financialYearEnd(date: string): string {
  return `${Number(financialYearStart(date).slice(0, 4)) + 1}-06-30`;
}
/** Financial year ended 30 June {n}; returns n. */
export function financialYearEndingYear(date: string): number {
  return Number(financialYearEnd(date).slice(0, 4));
}
export function financialYearLabel(date: string): string {
  return `Year ended 30 June ${financialYearEndingYear(date)}`;
}
export function financialYearOptions(date: string, back = 4, forward = 1, selected?: string) {
  const current = financialYearEndingYear(date);
  const out: { endYear: number; label: string; from: string; to: string; month: string }[] = [];
  for (let y = current + forward; y >= current - back; y--) out.push({ endYear: y, label: `Year ended 30 June ${y}`, from: `${y - 1}-07-01`, to: `${y}-06-30`, month: `${y}-06` });
  if (selected) { const m = financialYearEnd(selected).slice(0, 7); if (!out.some((o) => o.month === m)) { const y = Number(m.slice(0, 4)); out.push({ endYear: y, label: `Year ended 30 June ${y}`, from: `${y - 1}-07-01`, to: `${y}-06-30`, month: m }); out.sort((a, b) => b.endYear - a.endYear); } }
  return out;
}
/** Criteria-bar date: 01/07/2025 */
export function formatDayMonthYear(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  return date.split("-").reverse().join("/");
}
