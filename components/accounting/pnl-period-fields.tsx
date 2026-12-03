"use client";

import { useState, type ReactNode } from "react";
import { formatDayMonthYear } from "@/lib/accounting/financial-year";

const field = "mt-1 flex h-10 w-full items-center rounded-md border border-[#e8e1d5] bg-white px-3 text-sm";
const compactDate = "mt-1 flex h-10 w-[9.5rem] shrink-0 items-center rounded-md border border-[#e8e1d5] bg-white px-3 text-sm text-gray-900";

const periodOptions = (
  <>
    <option value="monthly">Monthly</option>
    <option value="six-months">Six months</option>
    <option value="yearly">Financial year (1 Jul – 30 Jun)</option>
    <option value="custom">Custom months</option>
  </>
);

export function PnlPeriodFields({
  period, month, from, to, comparison, view: initialMode = "single", fyOptions = [], fyFrom, fyTo, children,
}: {
  period: string; month: string; from?: string; to?: string; comparison: string; view?: "single" | "comparison";
  fyOptions?: { month: string; label: string }[]; fyFrom?: string; fyTo?: string;
  children?: ReactNode;
}) {
  const [view, setView] = useState(period);
  const [mode, setMode] = useState<"single" | "comparison">(initialMode);
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        {view === "yearly" ? (
          <>
            <input name="period" type="hidden" value="yearly" />
            <label className="min-w-[15rem] text-xs font-medium text-gray-600">Financial year
              <select className={field} defaultValue={fyTo ? fyTo.slice(0, 7) : month} name="month">
                {fyOptions.map((option) => <option key={option.month} value={option.month}>{option.label}</option>)}
              </select>
            </label>
            <div className="text-xs font-medium text-gray-600">From<div className={compactDate}>{fyFrom ? formatDayMonthYear(fyFrom) : ""}</div></div>
            <div className="text-xs font-medium text-gray-600">To<div className={compactDate}>{fyTo ? formatDayMonthYear(fyTo) : ""}</div></div>
          </>
        ) : view === "custom" ? (
          <>
            <label className="min-w-[11rem] text-xs font-medium text-gray-600">Period
              <select className={field} name="period" value={view} onChange={(event) => setView(event.target.value)}>{periodOptions}</select>
            </label>
            <input name="month" type="hidden" value={month} />
            <label className="text-xs font-medium text-gray-600">From month<input className={field} defaultValue={from || month} name="from" type="month" required /></label>
            <label className="text-xs font-medium text-gray-600">To month<input className={field} defaultValue={to || month} name="to" type="month" required /></label>
          </>
        ) : (
          <>
            <label className="min-w-[11rem] text-xs font-medium text-gray-600">Period
              <select className={field} name="period" value={view} onChange={(event) => setView(event.target.value)}>{periodOptions}</select>
            </label>
            <label className="text-xs font-medium text-gray-600">{view === "six-months" ? "Six months ending" : "Reporting month"}<input className={field} defaultValue={month} name="month" type="month" required /></label>
          </>
        )}
        {children}
      </div>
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
            <select className="ml-1 h-9 rounded-md border border-[#e8e1d5] bg-white px-2 text-sm text-gray-800" defaultValue={comparison} name="comparison">
              <option value="previous">Previous equal-length period</option>
              <option value="last-year">Same period last year</option>
            </select>
          </label>
        ) : <input name="comparison" type="hidden" value={comparison} />}
        {view === "yearly" ? (
          <label className="text-xs font-medium text-gray-600">Other period{" "}
            <select className="ml-1 h-9 rounded-md border border-[#e8e1d5] bg-white px-2 text-sm text-gray-800" value="yearly" onChange={(event) => setView(event.target.value)}>
              <option value="yearly">Financial year</option>
              <option value="monthly">Monthly</option>
              <option value="six-months">Six months</option>
              <option value="custom">Custom months</option>
            </select>
          </label>
        ) : null}
      </div>
    </>
  );
}
