"use client";

import { Button } from "@/components/ui/button";

/** Criteria-bar shortcuts. "Print / PDF" opens the browser print dialog (Save as PDF);
 *  "Excel" triggers the first CSV download button already on the report. */
export function ReportActionButton({ label, target }: { label: string; target: "print" | "excel" }) {
  function run() {
    if (target === "print") { window.print(); return; }
    const csv = Array.from(document.querySelectorAll("button")).find((b) => /csv/i.test(b.textContent ?? ""));
    if (csv) csv.click(); else window.alert("This report has no Excel/CSV export. Open Profit & Loss, Balance Sheet, Trial Balance or Journal Entries.");
  }
  return <Button type="button" variant="outline" className="whitespace-nowrap" onClick={run}>{label}</Button>;
}
