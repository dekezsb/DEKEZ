"use client";

import { useState, type ReactNode } from "react";
import { financialYearEnd, formatDayMonthYear } from "@/lib/accounting/financial-year";

const field = "mt-1 flex h-10 w-full items-center rounded-md border border-[#e8e1d5] bg-white px-3 text-sm";
const compactDate = "mt-1 flex h-10 w-[9.5rem] shrink-0 items-center rounded-md border border-[#e8e1d5] bg-white px-3 text-sm text-gray-900";

export type ReportPeriodKey = "monthly" | "yearly" | "six-months" | "custom";
const periodLabels: Record<ReportPeriodKey, string> = {
  monthly: "Monthly",
  yearly: "Yearly",
  "six-months": "Six months",
  custom: "Custom months",
};

/** Monthly / Yearly (and optional extra periods) as visible buttons. Yearly is always the
 *  Dekez financial year, 1 July to 30 June. */
export function PeriodChoice({ name, value, periods, onChange }: {
  name: string; value: string; periods: ReportPeriodKey[]; onChange: (value: ReportPeriodKey) => void;
}) {
  return (
    <fieldset className="flex flex-wrap items-center gap-2">
      <legend className="sr-only">Report period</legend>
      {periods.map((key) => (
        <label className={`cursor-pointer rounded-md border px-4 py-2 text-sm font-semibold ${value === key ? "border-[#b8892c] bg-[#f6edd9] text-[#8a641d]" : "border-[#e8e1d5] bg-white text-gray-700 hover:bg-[#f6edd9]"}`} key={key}>
          <input checked={value === key} className="sr-only" name={name} onChange={() => onChange(key)} type="radio" value={key} />{periodLabels[key]}
        </label>
      ))}
    </fieldset>
  );
}

export function PnlPeriodFields({
  period, month, from, to, comparison, view: initialMode = "single", fyOptions = [], children,
  periods = ["monthly", "yearly", "six-months", "custom"], showComparison = true, prefix = "",
}: {
  period: string; month: string; from?: string; to?: string; comparison?: string; view?: "single" | "comparison";
  fyOptions?: { month: string; label: string }[]; fyFrom?: string; fyTo?: string;
  children?: ReactNode;
  /** Which period buttons to show. Overview and Trial Balance use Monthly / Yearly only. */
  periods?: ReportPeriodKey[];
  /** One year or this-year-vs-last-year choice (Profit & Loss, Balance Sheet only). */
  showComparison?: boolean;
  /** Prefix for the submitted field names (e.g. "b" gives bperiod / bmonth). */
  prefix?: string;
}) {
  const [view, setView] = useState<ReportPeriodKey>((periods as string[]).includes(period) ? period as ReportPeriodKey : periods[0]);
  const [mode, setMode] = useState<"single" | "comparison">(initialMode);
  const [monthValue, setMonthValue] = useState(month);
  const fyOf = (value: string) => financialYearEnd(`${value}-01`).slice(0, 7);
  const [fyMonth, setFyMonth] = useState(fyOf(month));
  const options = fyOptions.some((option) => option.month === fyMonth)
    ? fyOptions
    : [...fyOptions, { month: fyMonth, label: `Year ended 30 June ${fyMonth.slice(0, 4)}` }].sort((a, b) => b.month.localeCompare(a.month));
  const fyEndYear = Number(fyMonth.slice(0, 4));
  const n = (key: string) => `${prefix}${key}`;
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="text-xs font-medium text-gray-600">Period
          <div className="mt-1 flex h-10 items-center"><PeriodChoice name={n("period")} onChange={setView} periods={periods} value={view} /></div>
        </div>
        {view === "yearly" ? (
          <>
            <label className="min-w-[15rem] text-xs font-medium text-gray-600">Financial year (1 Jul – 30 Jun)
              <select className={field} name={n("month")} onChange={(event) => { setFyMonth(event.target.value); setMonthValue(event.target.value); }} value={fyMonth}>
                {options.map((option) => <option key={option.month} value={option.month}>{option.label}</option>)}
              </select>
            </label>
            <div className="text-xs font-medium text-gray-600">From<div className={compactDate}>{formatDayMonthYear(`${fyEndYear - 1}-07-01`)}</div></div>
            <div className="text-xs font-medium text-gray-600">To<div className={compactDate}>{formatDayMonthYear(`${fyEndYear}-06-30`)}</div></div>
          </>
        ) : view === "custom" ? (
          <>
            <input name={n("month")} type="hidden" value={monthValue} />
            <label className="text-xs font-medium text-gray-600">From month<input className={field} defaultValue={from || month} name="from" type="month" required /></label>
            <label className="text-xs font-medium text-gray-600">To month<input className={field} defaultValue={to || month} name="to" type="month" required /></label>
          </>
        ) : (
          <label className="text-xs font-medium text-gray-600">{view === "six-months" ? "Six months ending" : "Month"}
            <input className={field} name={n("month")} onChange={(event) => { setMonthValue(event.target.value); if (event.target.value) setFyMonth(fyOf(event.target.value)); }} required type="month" value={monthValue} />
          </label>
        )}
        {children}
      </div>
      {showComparison ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#e8e1d5] pt-3">
          <fieldset className="flex flex-wrap items-center gap-2">
            <legend className="sr-only">Report type</legend>
            <span className="text-xs font-semibold text-gray-700">Report type</span>
            {([["single", "One year"], ["comparison", "Comparison (this year vs last year)"]] as const).map(([value, label]) => (
              <label className={`cursor-pointer rounded-md border px-3 py-2 text-sm font-medium ${mode === value ? "border-[#b8892c] bg-[#f6edd9] text-[#8a641d]" : "border-[#e8e1d5] bg-white text-gray-700 hover:bg-[#f6edd9]"}`} key={value}>
                <input checked={mode === value} className="sr-only" name="view" onChange={() => setMode(value)} type="radio" value={value} />{label}
              </label>
            ))}
          </fieldset>
          {mode === "comparison" ? (
            <label className="text-xs font-medium text-gray-600">Compare with{" "}
              <select className="ml-1 h-9 rounded-md border border-[#e8e1d5] bg-white px-2 text-sm text-gray-800" defaultValue={comparison ?? "previous"} name="comparison">
                <option value="previous">Previous equal-length period</option>
                <option value="last-year">Same period last year</option>
              </select>
            </label>
          ) : <input name="comparison" type="hidden" value={comparison ?? "previous"} />}
        </div>
      ) : null}
    </>
  );
}
