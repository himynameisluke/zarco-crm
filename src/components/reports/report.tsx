import Link from "next/link";
import type { ReactNode } from "react";

import { Section, TableWrap } from "@/components/kit/page";
import { cn } from "@/lib/utils";

type Cell = ReactNode;

type ReportProps = {
  title: string;
  /** One sentence that says what the chart shows, with the figures in it. */
  summary: ReactNode;
  /** The chart. Left out when there is nothing to draw: `summary` then says why. */
  children?: ReactNode;
  /** The same figures as rows. The first column is words and the rest are numbers. */
  table?: { head: string[]; rows: Cell[][]; foot?: Cell[] };
  link?: { href: string; label: string };
  className?: string;
};

/** One report: what it says, the chart, the figures behind it, and the way to the deals. */
export function Report({ title, summary, children, table, link, className }: ReportProps) {
  const cell = (i: number) => (i === 0 ? "text-left" : "t-num text-right whitespace-nowrap");
  return (
    <Section
      title={title}
      className={className}
      action={
        link ? (
          <Link href={link.href} className="link text-[13px]">
            {link.label}
          </Link>
        ) : null
      }
    >
      <p className="pb-3 text-[13.5px] text-ink-2">{summary}</p>
      {children}
      {children && table ? (
        <details className="mt-3 border-t border-line-soft pt-2">
          <summary className="text-[13px] text-ink-3 pointer-coarse:py-2">Show the figures</summary>
          <TableWrap className="mt-2 rounded-md border border-line-soft">
            <table className="tbl">
              <caption className="sr-only">{title}</caption>
              <thead>
                <tr>
                  {table.head.map((h, i) => (
                    <th key={h} scope="col" className={cell(i)}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((c, i) => (
                      <td key={i} className={cell(i)}>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {table.foot ? (
                <tfoot>
                  <tr>
                    {table.foot.map((c, i) => (
                      <td key={i} className={cn(cell(i), "px-3.5 py-2 font-semibold")}>
                        {c}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </TableWrap>
        </details>
      ) : null}
    </Section>
  );
}
