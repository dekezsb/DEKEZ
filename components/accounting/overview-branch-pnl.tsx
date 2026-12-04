import { Button } from "@/components/ui/button";
import { PnlPeriodFields } from "@/components/accounting/pnl-period-fields";
import { OutletProfitTable } from "@/components/accounting/outlet-profit-table";
import type { ProfitLossReport } from "@/lib/accounting/report-data";
import type { ReportCompany } from "@/lib/accounting/financial-report-export";

const field = "mt-1 h-10 w-full rounded-md border border-[#e8e1d5] bg-white px-3 text-sm";

/**
 * "All outlets · profit & loss comparison" on the Accounting Overview: a period
 * and branch filter above the existing OutletProfitTable (unchanged, with its own
 * Export PDF and Download outlet comparison buttons), so the boss presses View and
 * reads each branch's earnings without opening the Profit & Loss tab.
 */
export function OverviewBranchPnl({
  company, report, error, outlets, month, scope, fyOptions, branchId, startDate, endDate, hidden,
}: {
  company: ReportCompany;
  report: ProfitLossReport | null;
  error?: string;
  /** Every branch of the company, used for the filter list. */
  outlets: { id: string; name: string }[];
  month: string;
  scope: "monthly" | "yearly";
  fyOptions: { month: string; label: string }[];
  branchId: string;
  startDate: string;
  endDate: string;
  /** Overview filters carried through so pressing View keeps them. */
  hidden: Record<string, string>;
}) {
  const shown = branchId ? outlets.filter((outlet) => outlet.id === branchId) : outlets;
  return (
    <section aria-label="Branch profit and loss" className="rounded-lg border border-[#e8e1d5] bg-[#fffdf8] p-4">
      <form className="mb-3 print:hidden" method="get">
        {Object.entries(hidden).map(([name, value]) => <input key={name} name={name} type="hidden" value={value} />)}
        <PnlPeriodFields key={`${scope}-${month}`} fyOptions={fyOptions} month={month} period={scope} periods={["monthly", "yearly"]} prefix="b" showComparison={false}>
          <label className="min-w-[12rem] text-xs font-medium text-gray-600">Branch
            <select className={field} defaultValue={branchId} name="bbranch">
              <option value="">All branches</option>
              {outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
            </select>
          </label>
          <Button className="whitespace-nowrap" type="submit">View</Button>
        </PnlPeriodFields>
      </form>
      {error || !report
        ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error ?? "Branch Profit & Loss could not be loaded."} Please press View to try again.</p>
        : <OutletProfitTable company={company} report={report} outlets={shown} startDate={startDate} endDate={endDate} />}
    </section>
  );
}
