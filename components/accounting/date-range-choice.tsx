"use client";

import { useState } from "react";
import { financialYearEnd, financialYearStart, financialYearOptions, formatDayMonthYear } from "@/lib/accounting/financial-year";

type Mode = "monthly" | "yearly" | "custom" | "all";
const field = "mt-1 flex h-10 items-center rounded-md border border-[#e8e1d5] bg-white px-3 text-sm";
const readonly = "mt-1 flex h-10 w-[9.5rem] items-center rounded-md border border-[#e8e1d5] bg-white px-3 text-sm text-gray-900";

const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const fyOf = (month: string) => ({ start: financialYearStart(`${month}-01`), end: financialYearEnd(`${month}-01`) });

/**
 * Monthly / Yearly choice for the date-based reports (General Ledger, Vouchers, AR Aging).
 * Monthly = the chosen month. Yearly = the Dekez financial year (1 July to 30 June) that
 * contains the chosen month. "Specific dates" keeps the original date inputs.
 * kind "range" submits from/to; kind "asAt" submits one date (month end / 30 June, never later than today,
 * so a point-in-time report is not aged past today).
 */
export function DateRangeChoice({ kind, from, to, asAt, today, allowAll = false, customLabel = "Specific dates", className = "", range }: {
  kind: "range" | "asAt"; from?: string; to?: string; asAt?: string; today: string; allowAll?: boolean; customLabel?: string; className?: string;
  /** The choice last submitted (range param), so Monthly / Yearly is remembered after pressing the button. */
  range?: string;
}) {
  const initial = kind === "asAt" ? (asAt ?? today) : (to || from || today);
  const initialMonth = initial.slice(0, 7);
  const derive = (): Mode => {
    if (kind === "asAt") {
      const v = asAt ?? today;
      const m = v.slice(0, 7);
      if (v === monthEnd(m)) return "monthly";
      if (v === fyOf(m).end) return "yearly";
      return "custom";
    }
    if (!from && !to) return allowAll ? "all" : "custom";
    if (from && to) {
      const m = to.slice(0, 7);
      if (from === `${m}-01` && to === monthEnd(m)) return "monthly";
      if (from === fyOf(m).start && to === fyOf(m).end) return "yearly";
    }
    return "custom";
  };
  const [mode, setMode] = useState<Mode>(range === "monthly" || range === "yearly" || range === "custom" || (allowAll && range === "all") ? range : derive);
  const [month, setMonth] = useState(initialMonth);
  const [fyEndYear, setFyEndYear] = useState(Number(fyOf(initialMonth).end.slice(0, 4)));
  const [cFrom, setCFrom] = useState(from ?? "");
  const [cTo, setCTo] = useState(to ?? "");
  const [cAsAt, setCAsAt] = useState(asAt ?? today);

  const fy = { start: `${fyEndYear - 1}-07-01`, end: `${fyEndYear}-06-30` };
  const capped = (date: string) => (date > today ? today : date);
  let outFrom = "", outTo = "";
  if (mode === "monthly") { outFrom = `${month}-01`; outTo = monthEnd(month); }
  else if (mode === "yearly") { outFrom = fy.start; outTo = fy.end; }
  else if (mode === "custom") { outFrom = cFrom; outTo = cTo; }
  const asAtOut = mode === "monthly" ? capped(monthEnd(month)) : mode === "yearly" ? capped(fy.end) : cAsAt;
  const options = financialYearOptions(`${initialMonth}-01`, 4, 1, `${initialMonth}-01`);
  if (!options.some((o) => o.endYear === fyEndYear)) options.push({ endYear: fyEndYear, label: `Year ended 30 June ${fyEndYear}`, from: fy.start, to: fy.end, month: `${fyEndYear}-06` });
  options.sort((a, b) => b.endYear - a.endYear);

  const modes: [Mode, string][] = [["monthly", "Monthly"], ["yearly", "Yearly"], ["custom", customLabel]];
  if (allowAll) modes.push(["all", "All dates"]);
  return (
    <div className={`flex flex-wrap items-end gap-3 ${className}`}>
      <div className="text-xs font-medium text-gray-600">Period
        <fieldset className="mt-1 flex h-10 flex-wrap items-center gap-2">
          <legend className="sr-only">Report period</legend>
          {modes.map(([key, label]) => (
            <label className={`cursor-pointer rounded-md border px-4 py-2 text-sm font-semibold ${mode === key ? "border-[#b8892c] bg-[#f6edd9] text-[#8a641d]" : "border-[#e8e1d5] bg-white text-gray-700 hover:bg-[#f6edd9]"}`} key={key}>
              <input checked={mode === key} className="sr-only" name="range" onChange={() => setMode(key)} type="radio" value={key} />{label}
            </label>
          ))}
        </fieldset>
      </div>
      {mode === "monthly" ? (
        <label className="text-xs font-medium text-gray-600">Month
          <input className={`${field} w-[11rem]`} onChange={(event) => { if (event.target.value) { setMonth(event.target.value); setFyEndYear(Number(fyOf(event.target.value).end.slice(0, 4))); } }} required type="month" value={month} />
        </label>
      ) : null}
      {mode === "yearly" ? (
        <label className="min-w-[15rem] text-xs font-medium text-gray-600">Financial year (1 Jul – 30 Jun)
          <select className={`${field} w-full`} onChange={(event) => setFyEndYear(Number(event.target.value))} value={fyEndYear}>
            {options.map((o) => <option key={o.endYear} value={o.endYear}>{o.label}</option>)}
          </select>
        </label>
      ) : null}
      {mode === "custom" && kind === "range" ? (
        <>
          <label className="text-xs font-medium text-gray-600">From<input className={`${field} w-[10rem]`} name="from" onChange={(e) => setCFrom(e.target.value)} type="date" value={cFrom} /></label>
          <label className="text-xs font-medium text-gray-600">To<input className={`${field} w-[10rem]`} name="to" onChange={(e) => setCTo(e.target.value)} type="date" value={cTo} /></label>
        </>
      ) : null}
      {mode === "custom" && kind === "asAt" ? (
        <label className="text-xs font-medium text-gray-600">As at<input className={`${field} w-[10rem]`} name="asAt" onChange={(e) => setCAsAt(e.target.value)} required type="date" value={cAsAt} /></label>
      ) : null}
      {kind === "range" && mode !== "custom" && mode !== "all" ? (
        <>
          <input name="from" type="hidden" value={outFrom} /><input name="to" type="hidden" value={outTo} />
          <div className="text-xs font-medium text-gray-600">From<div className={readonly}>{formatDayMonthYear(outFrom)}</div></div>
          <div className="text-xs font-medium text-gray-600">To<div className={readonly}>{formatDayMonthYear(outTo)}</div></div>
        </>
      ) : null}
      {kind === "range" && mode === "all" ? <><input name="from" type="hidden" value="" /><input name="to" type="hidden" value="" /></> : null}
      {kind === "asAt" && mode !== "custom" ? (
        <>
          <input name="asAt" type="hidden" value={asAtOut} />
          <div className="text-xs font-medium text-gray-600">As at<div className={readonly}>{formatDayMonthYear(asAtOut)}</div></div>
          {asAtOut === today && (mode === "monthly" ? monthEnd(month) : fy.end) > today ? <p className="pb-2 text-xs text-gray-500">Period not finished yet, so as at today.</p> : null}
        </>
      ) : null}
    </div>
  );
}
