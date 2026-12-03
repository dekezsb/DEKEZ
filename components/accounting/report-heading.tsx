import { financialYearEnd, financialYearStart } from "@/lib/accounting/financial-year";

const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
function longDate(value: string) {
  const [y, m, d] = value.split("-").map(Number);
  return `${d} ${months[m - 1]} ${y}`;
}

/** "For the year 1 July 2025 to 30 June 2026" for a full financial year, otherwise "For the period ...". */
export function reportPeriodLine(startDate: string, endDate: string) {
  const fullYear = startDate === financialYearStart(endDate) && endDate === financialYearEnd(endDate);
  return `${fullYear ? "For the year" : "For the period"} ${longDate(startDate)} to ${longDate(endDate)}`;
}

/** Printed-style heading shown on screen and in Print / PDF. */
export function ReportHeading({ company, title, startDate, endDate, scope }: { company: string; title: string; startDate: string; endDate: string; scope?: string }) {
  return (
    <header className="rounded-lg border border-[#e8e1d5] bg-[#fffdf8] px-4 py-6 text-center print:border-0 print:bg-white" data-report-heading>
      <h2 className="text-2xl font-bold uppercase tracking-wide text-gray-950">{company}</h2>
      <p className="mt-1 text-xl font-semibold text-gray-950">{title}</p>
      <p className="mt-2 inline-block rounded-md bg-[#f6edd9] px-4 py-1.5 text-lg font-semibold text-[#8a641d] print:bg-transparent print:text-black">{reportPeriodLine(startDate, endDate)}</p>
      {scope ? <p className="mt-2 text-sm text-gray-600">{scope}</p> : null}
    </header>
  );
}
