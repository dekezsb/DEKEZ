"use client";

import { useState } from "react";
import { accountLedger, balanceComparison, type BalanceDetail, type BalanceSnapshot } from "@/lib/accounting/balance-breakdown";
import { CsvDownloadButton } from "./csv-download-button";
import { FinancialPdfButton } from "./financial-pdf-button";
import { FinancialStatementView } from "./financial-statement-view";
import { balanceSheetExport, type ReportCompany } from "@/lib/accounting/financial-report-export";

const money = (n: number) => new Intl.NumberFormat("en-MY", {style: "currency", currency: "MYR"}).format(n);
const dateLabel = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {day: "2-digit", month: "short", year: "numeric", timeZone: "UTC"});

function SupportingRows({details, date, amount, section}: {details: BalanceDetail[]; date: string; amount: number; section: "Assets" | "Liabilities" | "Equity"}) {
  const [from, setFrom] = useState(date.slice(0, 7) + "-01");
  const ledger = accountLedger(details, section, from, date);
  const csv = [["Account transaction ledger", "As at", date], ["Opening balance", ledger.opening.toFixed(2)], ["Date", "Reference", "Description", "Outlet", "Record type", "Debit RM", "Credit RM", "Other balance support RM", "Running balance RM"], ...ledger.rows.map((line) => [line.date, line.reference, line.description, line.propertyName, line.kind, line.debit?.toFixed(2) ?? "", line.credit?.toFixed(2) ?? "", line.debit === null ? line.amount.toFixed(2) : "", line.runningBalance.toFixed(2)]), ["Closing balance", ledger.closing.toFixed(2)]];
  return <div className="min-w-0 rounded-md border bg-white p-4">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h4 className="font-semibold">Account transactions · as at {dateLabel(date)}</h4><CsvDownloadButton fileName={`account-ledger-${date}.csv`} label="Download transaction ledger" rows={csv} /></div>
    <div className="mb-3 flex flex-wrap items-center gap-3 text-sm"><label>From <input type="date" className="rounded border px-2 py-1" value={from} max={date} onChange={(e) => { if (e.target.value && e.target.value <= date) setFrom(e.target.value); }} /></label><button type="button" className="rounded border px-3 py-1 text-blue-800" onClick={() => setFrom(details.reduce((earliest, line) => line.date < earliest ? line.date : earliest, date))}>Show all available transactions</button><span>To {dateLabel(date)}</span></div>
    <p className="mb-3 text-xs text-slate-600">Opening is carried forward from available supporting records before the selected date. Balance summaries are marked separately and are not invented debit/credit postings. Bank movements are statement entries, not proof of accounting verification.</p>
    <div className="max-h-[36rem] overflow-auto"><table className="w-full min-w-[60rem] text-left text-xs">
      <thead className="sticky top-0 bg-slate-100"><tr>{["Date", "Voucher / reference", "Description / source", "Outlet", "Debit", "Credit", "Other balance support", "Running balance"].map((title) => <th key={title} className="p-2">{title}</th>)}</tr></thead>
      <tbody><tr className="bg-blue-50 font-semibold"><td className="p-2" colSpan={7}>Opening balance from available records</td><td className="p-2 text-right">{money(ledger.opening)}</td></tr>{ledger.rows.map((line) => <tr key={line.id} className="border-t"><td className="whitespace-nowrap p-2">{dateLabel(line.date)}</td><td className="break-all p-2">{line.sourceHref ? <a className="text-blue-800 underline" href={line.sourceHref} target="_blank" rel="noreferrer">{line.reference} · Open source</a> : line.reference}</td><td className="p-2">{line.description}<div className="text-slate-500">{line.kind} · {line.source}</div></td><td className="p-2">{line.propertyName}</td><td className="p-2 text-right">{line.debit === null ? "—" : money(line.debit)}</td><td className="p-2 text-right">{line.credit === null ? "—" : money(line.credit)}</td><td className="p-2 text-right">{line.debit === null ? money(line.amount) : "—"}</td><td className="whitespace-nowrap p-2 text-right font-semibold">{money(line.runningBalance)}</td></tr>)}</tbody>
      <tfoot><tr className="border-t bg-slate-100 font-semibold"><td className="p-2" colSpan={4}>Closing balance · {ledger.rows.length} records</td><td className="p-2 text-right">{money(ledger.debit)}</td><td className="p-2 text-right">{money(ledger.credit)}</td><td className="p-2 text-right">{money(ledger.balanceSupport)}</td><td className="p-2 text-right">{money(ledger.closing)}</td></tr></tfoot>
    </table>{!ledger.rows.length ? <p className="p-3 text-sm">No transactions in this date range. Choose “Show all available transactions” to see earlier records.</p> : null}</div>
    <p className="mt-3 text-sm">Balance Sheet total: {money(amount)} · Ledger closing: {money(ledger.closing)} · Difference: {money(amount - ledger.closing)}</p>
  </div>;
}

export function BalanceSheetComparison({current, prior, scope, company, initialShowZero = false, comparison = false}: {current: BalanceSnapshot; prior: BalanceSnapshot; scope: string; company: ReportCompany; initialShowZero?: boolean; comparison?: boolean}) {
  const [showZero, setShowZero] = useState(initialShowZero);
  const [search, setSearch] = useState("");
  const rows = balanceComparison(current, prior);
  const sections = ["Assets", "Liabilities", "Equity"] as const;
  const total = (section: string, key: "amount" | "priorAmount") => rows.filter((row) => row.section === section).reduce((sum, row) => sum + Math.round(row[key] * 100), 0) / 100;
  const difference = (key: "amount" | "priorAmount") => total("Assets", key) - total("Liabilities", key) - total("Equity", key);
  const visibleRows = rows.filter((row) => (showZero || row.amount || row.priorAmount) && `${row.code} ${row.label}`.toLowerCase().includes(search.toLowerCase()));
  const statementRows = rows.filter((row) => showZero || row.amount || row.priorAmount);
  const pdfReport = balanceSheetExport({
    company, date: current.date, priorDate: prior.date, scope, rows: statementRows,
    totals: sections.map((section) => ({ section, amount: total(section, "amount"), priorAmount: total(section, "priorAmount") })),
    difference: difference("amount"), priorDifference: difference("priorAmount"), search: "", showZero, comparison,
  });
  const csv = [["Balance Sheet comparison", scope], ["Section", "Code", "Account", `As at ${current.date}`, `As at ${prior.date}`, "Change RM"], ...rows.map((row) => [row.section, row.code, row.label, row.amount.toFixed(2), row.priorAmount.toFixed(2), row.change.toFixed(2)]), ...sections.map((section) => [section, "", `Total ${section}`, total(section, "amount").toFixed(2), total(section, "priorAmount").toFixed(2), (total(section, "amount") - total(section, "priorAmount")).toFixed(2)]), ["Control", "", "Unexplained difference", difference("amount").toFixed(2), difference("priorAmount").toFixed(2), ""]];
  const ledgerCsv = [["As at", "Section", "Code", "Account", "Date", "Reference", "Outlet", "Description", "Source", "Balance effect RM"], ...[current, prior].flatMap((snapshot) => snapshot.rows.flatMap((row) => row.details.map((line) => [snapshot.date, row.section, row.code, row.label, line.date, line.reference, line.propertyName, line.description, line.source, line.amount.toFixed(2)])))];
  return <div className="space-y-8">
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden"><FinancialPdfButton report={pdfReport} /><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} />Show zero-balance accounts</label></div>
      {pdfReport.statement ? <FinancialStatementView company={company.name} registration={company.registration} statement={pdfReport.statement} /> : null}
    </div>
    <details className="rounded-lg border bg-white print:hidden">
    <summary className="cursor-pointer px-4 py-3 text-base font-semibold sm:px-6">Working tools · comparison &amp; account drill-down <span className="text-sm font-normal text-slate-500">(click to open)</span></summary>
    <section className="space-y-4 p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-semibold">Comparison &amp; breakdown</h3><p className="text-sm text-slate-600">{scope} · {dateLabel(current.date)} compared with {dateLabel(prior.date)}</p></div><div className="flex flex-wrap gap-2"><CsvDownloadButton fileName={`DEKEZ-balance-comparison-${current.date}.csv`} label="Download comparison" rows={csv} /><CsvDownloadButton fileName={`DEKEZ-balance-ledger-${current.date}.csv`} label="Download supporting records" rows={ledgerCsv} /></div></div>
    <p className="rounded-md bg-blue-50 p-3 text-sm text-blue-950">Click any account row to see both dates’ supporting records. Assets, liabilities and equity are shown separately; income and expenses form current-year profit. These are balances at each date, not the sum of monthly balances.</p>
    <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Historical limitation: invoice and bill outstanding balances use currently recorded settlement status. Comparisons are management reconstructions, not frozen month-end accounts. Bank figures use the latest imported statement available by each date; its actual date is shown in the breakdown. Shared bank balances remain company-level.</p>
    <div className="flex flex-wrap items-center gap-4"><label className="text-sm">Find account<input className="ml-2 rounded border px-3 py-2" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Code or account name" /></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} />Show zero-balance accounts</label></div>
    <div className="overflow-x-auto"><div className="min-w-[48rem]">
    <div className="grid grid-cols-[minmax(12rem,1fr)_9rem_9rem_9rem] gap-3 border-b pb-2 text-right text-xs font-semibold"><span className="text-left">Account · click to expand</span><span>{dateLabel(current.date)}</span><span>{dateLabel(prior.date)}</span><span>Change RM</span></div>
    {sections.map((section) => <div key={section} className="space-y-1"><h3 className="rounded bg-slate-100 px-3 py-2 font-semibold">{section}</h3>{visibleRows.filter((row) => row.section === section).map((row) => <details key={row.key} className="rounded border border-slate-200 open:bg-slate-50"><summary className="grid cursor-pointer grid-cols-[minmax(12rem,1fr)_9rem_9rem_9rem] items-center gap-3 px-3 py-3 text-sm hover:bg-blue-50"><span>▸ {row.code} · {row.label}<span className="block text-xs text-blue-800 underline">View transactions</span></span><strong>{money(row.amount)}</strong><span>{money(row.priorAmount)}</span><span>{money(row.change)}</span></summary><div className="grid gap-3 border-t p-3"><SupportingRows section={row.section} details={row.details} date={current.date} amount={row.amount} /><SupportingRows section={row.section} details={row.priorDetails} date={prior.date} amount={row.priorAmount} /></div></details>)}<div className="grid grid-cols-[minmax(12rem,1fr)_9rem_9rem_9rem] gap-3 px-3 py-2 text-sm font-bold"><span>Total {section}</span><span>{money(total(section, "amount"))}</span><span>{money(total(section, "priorAmount"))}</span><span>{money(total(section, "amount") - total(section, "priorAmount"))}</span></div></div>)}
    </div></div>
    <div className={`rounded border p-4 text-sm ${Math.abs(difference("amount")) < .005 ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50 text-red-950"}`}><strong>Assets − Liabilities − Equity: {money(difference("amount"))}</strong><p>Comparison date difference: {money(difference("priorAmount"))}. Any difference needs investigation of opening balances and supporting records; it is not automatically an expense, income or an approved adjustment.</p></div>
  </section>
    </details>
  </div>;
}
