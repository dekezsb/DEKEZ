import type { FinancialStatement } from "@/lib/accounting/financial-statement";
import { statementAmount } from "@/lib/accounting/financial-statement";

/** AutoCount-style printed statement shown on screen: white paper, black text.
 *  The same FinancialStatement model feeds the PDF, so screen and PDF always agree. */
export function FinancialStatementView({ company, registration, statement }: { company: string; registration?: string; statement: FinancialStatement }) {
  const n = statement.columns.length;
  const grid = { gridTemplateColumns: `minmax(0,1fr) repeat(${n}, 8.5rem)` } as const;
  const heads = Math.max(...statement.columns.map((c) => c.heads.length));
  return (
    <article className="mx-auto w-full max-w-4xl overflow-x-auto bg-white px-6 py-8 text-black shadow-sm ring-1 ring-black/10 sm:px-12 print:max-w-none print:shadow-none print:ring-0" data-financial-statement>
      <div className="min-w-[34rem]">
        <header className="text-center">
          <h2 className="text-xl font-bold tracking-wide">{company}</h2>
          {registration ? <p className="text-xs">(Co. No. {registration})</p> : null}
          <p className="mt-5 text-base font-bold">{statement.title}</p>
          {statement.subtitles.map((s) => <p className="text-sm" key={s}>{s}</p>)}
        </header>
        <div className="mt-6 border-b-2 border-black pb-1">
          {Array.from({ length: heads }, (_, r) => (
            <div className="grid text-right text-xs" key={r} style={grid}>
              <span />
              {statement.columns.map((c, i) => <span className={r === 0 ? "font-bold" : ""} key={i}>{c.heads[r] ?? ""}</span>)}
            </div>
          ))}
        </div>
        <div className="mt-2 text-sm">
          {statement.lines.map((line, i) => {
            if (line.kind === "gap") return <div className="h-3" key={i} />;
            if (line.kind === "heading") return <h3 className="mt-4 mb-1 text-[0.95rem] font-bold" key={i}>{line.label}</h3>;
            const strong = line.kind !== "line";
            return (
              <div className={`grid items-baseline py-[3px] ${strong ? "font-bold" : ""}`} key={i} style={grid}>
                <span className={line.kind === "line" ? "pl-6" : "pl-2"}>{line.kind === "line" && line.code && line.code !== "-" ? <span className="mr-3 font-mono text-xs">{line.code}</span> : null}{line.label}</span>
                {line.values.map((value, c) => (
                  <span className="text-right tabular-nums" key={c}>
                    <span className={`inline-block min-w-[6.5rem] px-1 ${line.kind === "subtotal" ? "border-t border-black" : ""} ${line.kind === "final" ? "border-t border-black border-b-[3px] border-double" : ""}`}>{statementAmount(value)}</span>
                  </span>
                ))}
              </div>
            );
          })}
        </div>
        {statement.notes.length ? <div className="mt-8 space-y-1 text-[0.7rem] text-neutral-700">{statement.notes.map((note) => <p key={note}>{note}</p>)}</div> : null}
      </div>
    </article>
  );
}
