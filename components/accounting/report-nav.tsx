import Link from "next/link";

type Item = { key: string; label: string; href?: string };
const groups: { title: string; items: Item[] }[] = [
  { title: "Financial reports", items: [
    { key: "profit-loss", label: "Profit & Loss" }, { key: "balance-sheet", label: "Balance Sheet" }, { key: "trial-balance", label: "Trial Balance" } ] },
  { title: "Ledger", items: [
    { key: "general-ledger", label: "General Ledger", href: "/reports/general-ledger" },
    { key: "vouchers", label: "Vouchers (PV / RV / JV)", href: "/reports/vouchers" },
    { key: "ar-aging", label: "AR Aging", href: "/reports/ar-aging" } ] },
  { title: "Daily work", items: [
    { key: "bank", label: "Bank Reconciliation" }, { key: "journal", label: "Journal Entries" }, { key: "ledger", label: "Chart of Accounts" } ] },
];

export function ReportNav({ active, month, property, statement }: { active: string; month: string; property: string; statement?: string }) {
  const href = (item: Item) => {
    if (item.href) return item.href;
    const search = new URLSearchParams({ tab: item.key, month });
    if (property) search.set("property", property);
    if (item.key === "bank" && statement) search.set("statement", statement);
    return `/reports?${search}`;
  };
  return (
    <aside className="rounded-lg border border-[#e8e1d5] bg-[#fffdf8] p-3 print:hidden lg:self-start">
      <Link href={`/reports?tab=overview&month=${month}`} className={`mb-2 block rounded-md px-3 py-2 text-sm font-semibold ${active === "overview" ? "bg-[#f6edd9] text-[#8a641d]" : "text-gray-900 hover:bg-[#f6edd9]"}`}>Accounts &amp; Reports</Link>
      {groups.map((group) => (
        <nav key={group.title} className="mt-4" aria-label={group.title}>
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#9a6b19]">{group.title}</p>
          {group.items.map((item) => (
            <Link key={item.key} href={href(item)} aria-current={active === item.key ? "page" : undefined}
              className={`block rounded-md px-3 py-2 text-sm ${active === item.key ? "bg-[#f6edd9] font-semibold text-[#8a641d]" : "text-gray-800 hover:bg-[#f6edd9]"}`}>{item.label}</Link>
          ))}
        </nav>
      ))}
    </aside>
  );
}
