import type { ReactElement, ReactNode } from "react";
import Link from "next/link";

import { StagePill } from "@/components/deals/marks";
import { Section } from "@/components/kit/page";
import { Pill, type Tone } from "@/components/kit/pill";
import type { getContracts, getDeals, getProjects, getQuotes } from "@/lib/crm/contacts-related";
import { businessDateString } from "@/lib/dates/business";
import { formatDateShort, formatMoney } from "@/lib/format";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, quoteStatus } from "@/lib/quotes/status";
import { endWord } from "@/lib/renewals/rules";

/** A database word as people read it: "not_started" as "Not started". */
const words = (value: string) => `${value[0].toUpperCase()}${value.slice(1)}`.replaceAll("_", " ");

const TONES: Record<string, Tone> = {
  active: "ok", completed: "ok", renewed: "ok", lapsed: "crit", on_hold: "warn", cancelled: "neutral",
};

type RelatedRow = {
  id: string;
  href: string;
  title: string;
  detail?: ReactNode;
  /** The word as the database has it, or the pill that kind of record has everywhere else. */
  status: string | ReactElement;
  value?: string | null;
};

type RelatedProps = { title: string; rows: RelatedRow[]; total: number; action?: ReactNode };

/** Records linked to the one on the page. Renders nothing when there are none and no way to add one. */
function Related({ title, rows, total, action }: RelatedProps) {
  if (rows.length === 0 && !action) return null;
  return (
    <Section title={title} action={action} flush={rows.length > 0}>
      {rows.length === 0 ? <p className="text-[13.5px] text-ink-3">None yet.</p> : null}
      <ul className="divide-y divide-line-soft empty:hidden">
        {rows.map((row) => (
          <li key={row.id} className="relative flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-canvas">
            <div className="min-w-0">
              <Link href={row.href} className="block truncate text-[13.5px] font-medium after:absolute after:inset-0">
                {row.title}
              </Link>
              {row.detail ? <p className="truncate text-[12.5px] text-ink-3">{row.detail}</p> : null}
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
              {row.value ? <span className="t-num text-[13.5px]">{row.value}</span> : null}
              {typeof row.status === "string" ? (
                <Pill tone={TONES[row.status] ?? "info"}>{words(row.status)}</Pill>
              ) : (
                row.status
              )}
            </div>
          </li>
        ))}
      </ul>
      {total > rows.length ? (
        <p className="px-4 py-2.5 text-[12.5px] text-ink-3">
          Showing {rows.length} of {total}.
        </p>
      ) : null}
    </Section>
  );
}

type Rows<F extends (...args: never[]) => Promise<unknown>> = Awaited<ReturnType<F>>;

export function RelatedDeals({ deals, action }: { deals: Rows<typeof getDeals>; action?: ReactNode }) {
  return (
    <Related
      title="Deals"
      action={action}
      total={deals[0]?.total ?? 0}
      rows={deals.map((d) => ({
        id: d.id,
        href: `/deals/${d.id}`,
        title: d.name,
        status: <StagePill stage={d.stage} />,
        value: d.valuePence === null ? null : formatMoney(d.valuePence, d.currency),
      }))}
    />
  );
}

export function RelatedQuotes({ quotes }: { quotes: Rows<typeof getQuotes> }) {
  return (
    <Related
      title="Quotes"
      total={quotes[0]?.total ?? 0}
      rows={quotes.map((q) => {
        const status = quoteStatus(q);
        return {
          id: q.id,
          href: `/quotes/${q.id}`,
          title: q.quoteNumber,
          detail: `${q.dealName}, ${formatDateShort(q.createdAt)}`,
          status: <Pill tone={QUOTE_STATUS_TONE[status]}>{QUOTE_STATUS_LABEL[status]}</Pill>,
          value: formatMoney(q.totalPence, q.currency),
        };
      })}
    />
  );
}

export function RelatedContracts({ contracts }: { contracts: Rows<typeof getContracts> }) {
  return (
    <Related
      title="Contracts"
      total={contracts[0]?.total ?? 0}
      rows={contracts.map((c) => ({
        id: c.id,
        href: `/renewals/${c.id}`,
        title: c.name,
        detail: `${endWord(c, businessDateString())} ${formatDateShort(c.endDate)}`,
        status: c.status,
        value: c.valuePence === null ? null : `${formatMoney(c.valuePence, c.currency)} ${c.billingPeriod.replace("_", " ")}`,
      }))}
    />
  );
}

export function RelatedProjects({ projects }: { projects: Rows<typeof getProjects> }) {
  return (
    <Related
      title="Projects"
      total={projects[0]?.total ?? 0}
      rows={projects.map((p) => ({
        id: p.id,
        href: `/projects/${p.id}`,
        title: p.name,
        detail: p.health === "on_track" ? null : words(p.health),
        status: p.status,
      }))}
    />
  );
}
