import type { ReactNode } from "react";
import Link from "next/link";

import { DEAL_STAGE_LABELS } from "@/app/(app)/deals/schema";
import { Facts } from "@/components/kit/facts";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { Timeline } from "@/components/timeline/timeline";
import { formatDateShort, formatMoney, formatMoneyExact } from "@/lib/format";
import { PROJECT_RISK_SEVERITY_LABELS, PROJECT_TYPE_LABELS } from "@/lib/projects/labels";
import type { ProjectDetail } from "@/lib/projects/queries";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, quoteStatus } from "@/lib/quotes/status";
import type { TimelineItem } from "@/lib/timeline/queries";

import { DueDate } from "./due-date";
import { SEVERITY_TONE } from "./tones";

const QUOTES_SHOWN = 5;

/** What the project is for, where it came from, and what comes next. */
export function OverviewPanel({ detail, latest }: { detail: ProjectDetail; latest: TimelineItem[] }) {
  const { project, organization, deal, quotes, contract, templateName, milestones, risks } = detail;
  const tab = (name: string) => `/projects/${project.id}?tab=${name}`;
  const nextMilestones = milestones.filter((m) => !m.completedAt).slice(0, 3);
  const blockers = risks.filter((r) => r.kind === "blocker" && r.status !== "resolved");
  const type = PROJECT_TYPE_LABELS[project.projectType as keyof typeof PROJECT_TYPE_LABELS];

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="grid gap-4">
        <Section title="What it is for">
          <Text empty="No description yet.">{project.description}</Text>
        </Section>
        <Section title="What success looks like">
          <Text empty="Not written down yet. Agree it with the client before the work starts.">
            {project.successCriteria}
          </Text>
        </Section>
        {project.notes ? (
          <Section title="Good to know">
            <Text>{project.notes}</Text>
          </Section>
        ) : null}
        <Section title="Latest activity" action={<MoreLink href={tab("activity")}>All activity</MoreLink>}>
          <Timeline initial={{ items: latest, nextCursor: null }} subject={{ type: "project", id: project.id }} />
        </Section>
      </div>

      <div className="grid gap-4">
        <Section title="Next milestones" action={<MoreLink href={tab("milestones")}>All</MoreLink>}>
          {nextMilestones.length > 0 ? (
            <ul className="grid gap-2">
              {nextMilestones.map((m) => (
                <li key={m.id}>
                  <p className="font-medium break-words">{m.name}</p>
                  <DueDate date={m.dueDate} none="No due date" className="text-[13px]" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-3">{milestones.length > 0 ? "All reached." : "None set."}</p>
          )}
        </Section>
        <Section title="Open blockers" action={<MoreLink href={tab("risks")}>All</MoreLink>}>
          {blockers.length > 0 ? (
            <ul className="grid gap-2">
              {blockers.map((b) => (
                <li key={b.id} className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words">{b.title}</span>
                  <Pill tone={SEVERITY_TONE[b.severity]}>{PROJECT_RISK_SEVERITY_LABELS[b.severity]}</Pill>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-3">Nothing is in the way.</p>
          )}
        </Section>
        <Section title="About">
          <Facts
            items={[
              organization && {
                label: "Company",
                value: (
                  <Link href={`/organizations/${organization.id}`} className="link">
                    {organization.name}
                  </Link>
                ),
              },
              deal && {
                label: "Deal",
                value: (
                  <>
                    <Link href={`/deals/${deal.id}`} className="link">
                      {deal.name}
                    </Link>
                    <span className="t-num block text-ink-3">
                      {DEAL_STAGE_LABELS[deal.stage]}
                      {deal.valuePence === null ? "" : `, ${formatMoney(deal.valuePence, deal.currency)}`}
                    </span>
                  </>
                ),
              },
              contract && {
                label: "Contract",
                value: (
                  <>
                    <Link href="/renewals" className="link">
                      {contract.name}
                    </Link>
                    <span className="t-num block text-ink-3">Ends {formatDateShort(contract.endDate)}</span>
                  </>
                ),
              },
              { label: "Type", value: type },
              { label: "Template", value: templateName },
              project.completedAt && { label: "Completed", value: formatDateShort(project.completedAt) },
              { label: "Created", value: formatDateShort(project.createdAt) },
            ]}
          />
        </Section>
        {quotes.length > 0 ? (
          <Section title="Quotes for this deal">
            <ul className="grid gap-2">
              {quotes.slice(0, QUOTES_SHOWN).map((quote) => {
                const status = quoteStatus(quote);
                return (
                  <li key={quote.id} className="flex items-center justify-between gap-2">
                    <Link href={`/quotes/${quote.id}`} className="link t-num">
                      {quote.quoteNumber}
                    </Link>
                    <span className="flex items-center gap-2">
                      <span className="t-num">{formatMoneyExact(quote.totalPence, quote.currency)}</span>
                      <Pill tone={QUOTE_STATUS_TONE[status]}>{QUOTE_STATUS_LABEL[status]}</Pill>
                    </span>
                  </li>
                );
              })}
            </ul>
            {quotes.length > QUOTES_SHOWN && deal ? (
              <p className="mt-2 text-[13px]">
                <Link href={`/deals/${deal.id}`} className="link">
                  All {quotes.length} on the deal
                </Link>
              </p>
            ) : null}
          </Section>
        ) : null}
      </div>
    </div>
  );
}

const MoreLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="link text-[13px]">
    {children}
  </Link>
);

function Text({ children, empty }: { children: string | null; empty?: string }) {
  if (!children) return <p className="text-ink-3">{empty}</p>;
  return <p className="break-words whitespace-pre-wrap">{children}</p>;
}
