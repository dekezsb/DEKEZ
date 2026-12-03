import type { ProfitLossReport, ProfitLossRow } from "./report-data";
import { profitLossGroups } from "./profit-loss-groups";

// Presentation model for AutoCount-style printed statements. Pure formatting of
// figures already calculated elsewhere; no database access and no accounting rules.
export type StatementColumn = { heads: string[] };
export type StatementLine =
  | { kind: "heading"; label: string }
  | { kind: "line"; label: string; code?: string; values: number[] }
  | { kind: "subtotal"; label: string; values: number[] }
  | { kind: "final"; label: string; values: number[] }
  | { kind: "gap" };
export type FinancialStatement = {
  title: string;          // e.g. BALANCE SHEET AS AT 30/06/2026
  subtitles: string[];    // e.g. For the financial year 1 July 2025 to 30 June 2026
  columns: StatementColumn[];
  lines: StatementLine[];
  notes: string[];
};

import { financialYearEnd, financialYearStart } from "./financial-year";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function slashDate(iso: string): string { return iso.split("-").reverse().join("/"); }
export function longDate(iso: string): string { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; }

export function periodLine(start: string, end: string, label = "For the"): string {
  const full = start === financialYearStart(end) && end === financialYearEnd(end);
  return `${label} ${full ? "year" : "period"} ${longDate(start)} to ${longDate(end)}`;
}

/** AutoCount style: 1,250.00 and (1,250.00) for negatives, no currency prefix. */
export function statementAmount(value: number): string {
  if (!Number.isFinite(value)) throw new Error("Report contains an invalid amount. Refresh the report before exporting.");
  const text = Math.abs(value).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value < -0.004 ? `(${text})` : text;
}

function twoColumns(date: string, priorDate: string): StatementColumn[] {
  return [{ heads: ["Year-To-Date", slashDate(date), "RM"] }, { heads: ["Last Year", slashDate(priorDate), "RM"] }];
}

export function balanceSheetStatement(input: {
  date: string; priorDate: string; financialYearStart: string;
  rows: { code: string; label: string; section: string; amount: number; priorAmount: number }[];
  totals: { section: string; amount: number; priorAmount: number }[];
  difference: number; priorDifference: number; notes?: string[]; comparison?: boolean;
}): FinancialStatement {
  const cmp = input.comparison !== false;
  const pick = (values: number[]) => (cmp ? values : values.slice(0, 1));
  const lines: StatementLine[] = [];
  for (const total of input.totals) {
    lines.push({ kind: "heading", label: total.section.toUpperCase() });
    const rows = input.rows.filter((row) => row.section === total.section);
    for (const row of rows) lines.push({ kind: "line", code: row.code, label: row.label, values: pick([row.amount, row.priorAmount]) });
    if (!rows.length) lines.push({ kind: "line", label: "No balance recorded", values: [] });
    lines.push({ kind: "subtotal", label: `TOTAL ${total.section.toUpperCase()}`, values: pick([total.amount, total.priorAmount]) });
    lines.push({ kind: "gap" });
  }
  const le = (key: "amount" | "priorAmount") => input.totals.filter((row) => row.section !== "Assets").reduce((sum, row) => sum + row[key], 0);
  lines.push({ kind: "final", label: "TOTAL LIABILITIES AND EQUITY", values: pick([le("amount"), le("priorAmount")]) });
  if (Math.abs(input.difference) >= 0.005 || (cmp && Math.abs(input.priorDifference) >= 0.005)) {
    lines.push({ kind: "gap" });
    lines.push({ kind: "line", label: "UNEXPLAINED DIFFERENCE (Assets less Liabilities and Equity)", values: pick([input.difference, input.priorDifference]) });
  }
  return {
    title: `BALANCE SHEET AS AT ${slashDate(input.date)}`,
    subtitles: [`For the financial year ${longDate(input.financialYearStart)} to ${longDate(input.date)}`],
    columns: cmp ? twoColumns(input.date, input.priorDate) : [twoColumns(input.date, input.priorDate)[0]], lines, notes: input.notes ?? [],
  };
}

export function profitLossStatement(input: {
  report: ProfitLossReport; prior?: ProfitLossReport; startDate: string; endDate: string;
  priorStartDate?: string; priorEndDate?: string; isOtherIncome: (row: ProfitLossRow) => boolean; notes?: string[];
}): FinancialStatement {
  const { report, prior } = input;
  const priorAmount = (rows: ProfitLossRow[] | undefined, key: string) => rows?.find((row) => row.key === key)?.amount ?? 0;
  const withPrior = (rows: ProfitLossRow[], priorRows: ProfitLossRow[] | undefined): StatementLine[] =>
    rows.map((row) => ({ kind: "line", label: row.label, values: prior ? [row.amount, priorAmount(priorRows, row.key)] : [row.amount] }));
  const otherIncome = report.revenue.filter(input.isOtherIncome);
  const revenue = report.revenue.filter((row) => !otherIncome.includes(row));
  const g = profitLossGroups(report);
  const pg = prior ? profitLossGroups(prior) : null;
  const pOther = prior?.revenue.filter(input.isOtherIncome);
  const pRevenue = prior?.revenue.filter((row) => !pOther!.includes(row));
  const v = (current: number, before: number | undefined) => (prior ? [current, before ?? 0] : [current]);
  const section = (label: string, rows: ProfitLossRow[], priorRows: ProfitLossRow[] | undefined, total: number, priorTotal: number | undefined): StatementLine[] =>
    rows.length ? [{ kind: "heading", label }, ...withPrior(rows, priorRows), { kind: "subtotal", label: `TOTAL ${label}`, values: v(total, priorTotal) }, { kind: "gap" }] : [];
  const lines: StatementLine[] = [
    { kind: "heading", label: "REVENUE / INCOME" }, ...withPrior(revenue, pRevenue),
    ...(otherIncome.length ? [{ kind: "heading", label: "OTHER INCOME" } as StatementLine, ...withPrior(otherIncome, pOther)] : []),
    { kind: "subtotal", label: "TOTAL REVENUE / INCOME", values: v(report.totalRevenue, prior?.totalRevenue) },
    { kind: "gap" },
    ...section("UTILITIES", g.utilities, pg?.utilities, g.totalUtilities, pg?.totalUtilities),
    ...section("OPERATING EXPENSES", g.operating, pg?.operating, g.totalOperating, pg?.totalOperating),
    { kind: "subtotal", label: "TOTAL EXPENSES", values: v(g.totalExpenses, pg?.totalExpenses) }, { kind: "gap" },
    { kind: "final", label: "NET PROFIT / (LOSS)", values: v(report.netProfit, prior?.netProfit) },
  ];
  const head = (label: string) => ({ heads: [label, "RM"] });
  return {
    title: `PROFIT & LOSS STATEMENT (${slashDate(input.startDate)} ~ ${slashDate(input.endDate)})`,
    subtitles: [periodLine(input.startDate, input.endDate),
      ...(prior && input.priorStartDate && input.priorEndDate ? [`Last Year: ${longDate(input.priorStartDate)} to ${longDate(input.priorEndDate)}`] : [])],
    columns: prior ? [head("Year-To-Date"), head("Last Year")] : [head("Year-To-Date")], lines, notes: input.notes ?? [],
  };
}

export function trialBalanceStatement(input: {
  startDate: string; endDate: string; rows: { code: string; label: string; debit: number; credit: number }[];
  debit: number; credit: number; notes?: string[];
}): FinancialStatement {
  const lines: StatementLine[] = [
    ...input.rows.map((row): StatementLine => ({ kind: "line", code: row.code, label: row.label, values: [row.debit, row.credit] })),
    { kind: "gap" },
    { kind: "final", label: "TOTAL", values: [input.debit, input.credit] },
  ];
  return {
    title: `TRIAL BALANCE AS AT ${slashDate(input.endDate)}`,
    subtitles: [periodLine(input.startDate, input.endDate)],
    columns: [{ heads: ["Debit", "RM"] }, { heads: ["Credit", "RM"] }], lines, notes: input.notes ?? [],
  };
}
