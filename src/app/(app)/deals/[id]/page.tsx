import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText, Mail, Pencil, Trash2 } from "lucide-react";

import { SunMark } from "@/components/brand/sun-mark";
import { AcceptedValueButton } from "@/components/deals/accepted-value";
import { DealPeople } from "@/components/deals/deal-people";
import { DealField } from "@/components/deals/inline-field";
import { days, DealMarks } from "@/components/deals/marks";
import { NextStep } from "@/components/deals/next-step";
import { StagePath } from "@/components/deals/stage-path";
import { ComposeButton } from "@/components/email/compose-button";
import { RecordEmails } from "@/components/email/record-emails";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Facts } from "@/components/kit/facts";
import { Page, Section } from "@/components/kit/page";
import { Pill, Tag } from "@/components/kit/pill";
import { Topbar } from "@/components/nav/topbar";
import { RecordTasks } from "@/components/tasks/record-tasks";
import { RecordTimeline } from "@/components/timeline/record-timeline";
import { requireUser } from "@/lib/auth";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { customText, customValues } from "@/lib/crm/custom-fields-values";
import { LEAD_SOURCES, term } from "@/lib/crm/vocabulary";
import { businessDateString } from "@/lib/dates/business";
import { formatDay } from "@/lib/dates/calendar";
import { getDeal, getDealLinks, getDealPeople } from "@/lib/deals/detail";
import { dealHealth, lastTouch } from "@/lib/deals/health";
import { moneyInput } from "@/lib/deals/totals";
import { isClosed } from "@/lib/deals/transition";
import { dealWeight, weightedPence } from "@/lib/deals/weights";
import { formatDateShort, formatMoney, formatMoneyExact } from "@/lib/format";
import { idParam, isUuid } from "@/lib/ids";
import { PROJECT_STATUS_LABELS } from "@/lib/projects/labels";
import { acceptedInstead } from "@/lib/quotes/accepted";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, quoteStatus } from "@/lib/quotes/status";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { CONTRACT_STATUS } from "../../renewals/schema";
import { deleteDeal } from "../actions";
import { DEAL_STAGE_LABELS, DEAL_TYPE_LABELS } from "../schema";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const workspace = await requireCurrentWorkspace();
  const deal = isUuid(id) ? await getDeal(workspace.id, id) : null;
  return { title: deal?.name ?? "Deal" };
}


const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default async function DealPage({ params }: Props) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const deal = await getDeal(workspace.id, id);
  if (!deal) notFound();

  const [people, links, members, settings, fields] = await Promise.all([
    getDealPeople(workspace.id, deal),
    getDealLinks(workspace.id, id),
    getWorkspaceMembers(workspace.id),
    getWorkspaceSettings(workspace.id),
    getCustomFields(workspace.id, "deal"),
  ]);

  const now = new Date();
  const lastTouchAt = lastTouch(deal.createdAt, deal.stageChangedAt, deal.lastActivityAt, links.lastActivityAt);
  const health = dealHealth({ ...deal, lastTouchAt }, now, settings.staleDealDays);
  const closed = isClosed(deal.stage);
  const won = deal.stage === "won";
  const main = people.find((p) => p.main) ?? people[0];
  const owner = members.find((m) => m.id === deal.ownerId);
  const newProject = `/projects/new?dealId=${id}${deal.organizationId ? `&organizationId=${deal.organizationId}` : ""}`;
  const accepted = acceptedInstead(deal, links.quotes);
  const renewals = [...links.renewing, ...links.renewed];
  const chance = Math.round(dealWeight(deal) * 100);

  const deleted = [
    links.activityCount > 0 && plural(links.activityCount, "timeline entry", "timeline entries"),
    links.taskCount > 0 && plural(links.taskCount, "task", "tasks"),
  ].filter((what) => what !== false);

  return (
    <>
      <Topbar
        crumbs={[{ label: "Deals", href: "/deals" }, { label: deal.name }]}
        actions={
          <>
            <ComposeButton
              to={main?.email ? { contactId: main.id, name: main.name, email: main.email } : null}
              dealId={id}
              subject={deal.name}
              className="btn"
            >
              <Mail size={15} aria-hidden />
              Email
            </ComposeButton>
            <Link href={`/deals/${id}/edit`} className="btn">
              <Pencil size={14} aria-hidden />
              Edit
            </Link>
            <ConfirmButton
              action={deleteDeal.bind(null, id)}
              title={`Delete ${deal.name}?`}
              description={
                links.quotes.length > 0
                  ? `It has ${plural(links.quotes.length, "quote", "quotes")}, which have to be deleted first. If the deal is off, mark it as lost instead.`
                  : `${deleted.length > 0 ? `This also deletes ${deleted.join(" and ")}. ` : ""}${links.projects.length + links.contracts.length > 0 ? "What came of it stays, but will no longer say where it came from. " : ""}It cannot be undone. If the deal is off, mark it as lost instead.`
              }
              confirmLabel="Delete deal"
              className="btn btn-ghost btn-icon"
              ariaLabel="Delete deal"
            >
              <Trash2 size={15} aria-hidden />
            </ConfirmButton>
            {closed ? null : (
              <Link href={`/quotes/new?dealId=${id}`} className="btn btn-primary">
                <FileText size={15} aria-hidden />
                New quote
              </Link>
            )}
          </>
        }
      />
      <Page>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-5">
            <div className="card space-y-3 p-4">
              {/* The bar at the top has no room for a whole name on a phone. */}
              <p className="font-semibold [overflow-wrap:anywhere] sm:hidden">{deal.name}</p>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="t-num text-[24px] leading-8 font-semibold">
                  {deal.valuePence === null ? "No value yet" : formatMoney(deal.valuePence, deal.currency)}
                </p>
                <p className="text-ink-3">
                  {deal.organizationId && deal.organizationName ? (
                    <Link href={`/organizations/${deal.organizationId}`} className="link">
                      {deal.organizationName}
                    </Link>
                  ) : (
                    "No company"
                  )}
                </p>
                <DealMarks health={health} />
              </div>
              {accepted ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13.5px] text-ink-2">
                  <p>
                    The client accepted {accepted.totals.map((t) => formatMoneyExact(t.pence, t.currency)).join(" and ")} before
                    VAT.
                  </p>
                  {accepted.use ? (
                    <AcceptedValueButton
                      dealId={id}
                      was={{ valuePence: deal.valuePence, currency: deal.currency }}
                      accepted={accepted.use}
                    />
                  ) : null}
                </div>
              ) : null}
              <StagePath
                deal={{
                  id,
                  name: deal.name,
                  stage: deal.stage,
                  valuePence: deal.valuePence,
                  closeDate: deal.closeDate,
                }}
              />
              <p className="text-[13px] text-ink-3">
                {closed
                  ? `${DEAL_STAGE_LABELS[deal.stage]} on ${formatDay(deal.closeDate ?? businessDateString(deal.stageChangedAt))}.${deal.lostReason ? ` ${deal.lostReason}` : ""}`
                  : `${days(health.daysInStage)} in ${DEAL_STAGE_LABELS[deal.stage]}. ${
                      health.quietDays > 0 ? `Last activity ${days(health.quietDays)} ago.` : "Active today."
                    }`}
              </p>
            </div>

            {won ? (
              <section className="card flex flex-wrap items-center gap-4 border-petal bg-petal-soft p-4">
                <SunMark size={40} />
                <div className="min-w-0 flex-1">
                  <h2 className="text-[15px] font-semibold">Won. Well done.</h2>
                  <p className="text-[13.5px] text-ink-2">
                    {links.renewing.length > 0
                      ? `Renew ${links.renewing.length === 1 ? "the contract" : "the contracts"} to start the new term.`
                      : links.renewed.length > 0
                        ? "The contract has been renewed."
                        : links.projects.length > 0 && links.contracts.length > 0
                          ? "The project and the contract are both set up."
                          : "Here is what usually comes next."}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {links.renewing.map((c, i) => (
                    <Link
                      key={c.id}
                      href={`/renewals/${c.id}?renew=1`}
                      className={`btn max-w-full ${i === 0 ? "btn-primary" : ""}`}
                    >
                      <span className="truncate">Renew {c.name}</span>
                    </Link>
                  ))}
                  {links.projects.length === 0 ? (
                    <Link href={newProject} className={`btn ${renewals.length === 0 ? "btn-primary" : ""}`}>
                      Start a project
                    </Link>
                  ) : null}
                  {links.contracts.length + renewals.length === 0 ? (
                    <Link href={`/renewals/new?dealId=${id}`} className="btn">
                      Track a contract
                    </Link>
                  ) : null}
                </div>
              </section>
            ) : null}

            {closed ? null : (
              <div className="card p-4">
                <h2 className="sr-only">Next step</h2>
                <NextStep
                  key={`${deal.nextStep}|${deal.nextStepDate}`}
                  dealId={id}
                  nextStep={deal.nextStep}
                  nextStepDate={deal.nextStepDate}
                  due={health.stepDue}
                />
              </div>
            )}

            {deal.description ? (
              <Section title="About this deal">
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{deal.description}</p>
              </Section>
            ) : null}

            <RecordTasks workspaceId={workspace.id} subject={{ type: "deal", id }} />
            <RecordEmails workspaceId={workspace.id} userId={workspace.userId} subject={{ type: "deal", id }} />
            <RecordTimeline workspaceId={workspace.id} subject={{ type: "deal", id }} />
          </div>

          <div className="min-w-0 space-y-5">
            <Section title="Details">
              <Facts
                items={[
                  {
                    label: "Value",
                    value: (
                      <DealField
                        dealId={id}
                        field="value"
                        label="Value"
                        value={moneyInput(deal.valuePence)}
                        placeholder="12500"
                        hint={deal.currency === "GBP" ? undefined : `In ${deal.currency}`}
                      >
                        {deal.valuePence === null ? "Add a value" : formatMoney(deal.valuePence, deal.currency)}
                      </DealField>
                    ),
                  },
                  closed
                    ? null
                    : {
                        label: "Chance",
                        value: (
                          <DealField
                            dealId={id}
                            field="probability"
                            label="Chance of winning"
                            value={deal.probability === null ? "" : String(deal.probability)}
                            placeholder={String(chance)}
                            hint="Per cent. Leave it empty to go by the stage."
                          >
                            {chance}%{" "}
                            <span className="text-ink-3">{deal.probability === null ? "from the stage" : "set by hand"}</span>
                          </DealField>
                        ),
                      },
                  closed || !deal.valuePence
                    ? null
                    : { label: "Weighted", value: formatMoney(weightedPence(deal), deal.currency) },
                  {
                    label: closed ? "Closed" : "Expected close",
                    value: (
                      <DealField
                        dealId={id}
                        field="closeDate"
                        label={closed ? "Day it closed" : "Expected close"}
                        type="date"
                        value={deal.closeDate ?? ""}
                      >
                        {deal.closeDate ? formatDay(deal.closeDate) : "Add a date"}
                      </DealField>
                    ),
                  },
                  closed && deal.expectedCloseDate
                    ? { label: "Was expected", value: formatDay(deal.expectedCloseDate) }
                    : null,
                  {
                    label: "Owner",
                    value: (
                      <DealField
                        dealId={id}
                        field="ownerId"
                        label="Owner"
                        value={owner?.id ?? ""}
                        options={members.map((m) => ({ value: m.id, label: m.name }))}
                      >
                        {owner?.name ?? (deal.ownerId ? "Someone who has left" : "Nobody")}
                      </DealField>
                    ),
                  },
                  { label: "Type", value: DEAL_TYPE_LABELS[deal.type] },
                  deal.leadSource ? { label: "Source", value: term(LEAD_SOURCES, deal.leadSource).label } : null,
                  deal.tags.length > 0
                    ? {
                        label: "Tags",
                        value: (
                          <span className="flex flex-wrap gap-1">
                            {deal.tags.map((t) => (
                              <Tag key={t}>{t}</Tag>
                            ))}
                          </span>
                        ),
                      }
                    : null,
                  ...fields.map((field) => ({ label: field.label, value: customText(field, customValues(deal.custom)[field.key]) })),
                  { label: "Added", value: formatDateShort(deal.createdAt) },
                ]}
              />
            </Section>

            <Section title="People" className="overflow-visible">
              <DealPeople dealId={id} organizationId={deal.organizationId} people={people} />
            </Section>

            <Section
              title="Quotes"
              flush
              action={
                closed ? null : (
                  <Link href={`/quotes/new?dealId=${id}`} className="link text-[13px]">
                    New quote
                  </Link>
                )
              }
            >
              {links.quotes.length > 0 ? (
                <ul className="divide-y divide-line-soft border-t border-line-soft">
                  {links.quotes.map((q) => {
                    const state = quoteStatus(q);
                    return (
                      <li key={q.id} className="relative flex items-center gap-3 px-4 py-2.5 hover:bg-canvas">
                        <div className="min-w-0 flex-1">
                          <Link href={`/quotes/${q.id}`} className="font-semibold after:absolute after:inset-0">
                            {q.quoteNumber}
                          </Link>
                          <p className="text-[12.5px] text-ink-3">
                            {q.viewedAt
                              ? `Opened ${formatDateShort(q.viewedAt)}`
                              : q.sentAt
                                ? `Sent ${formatDateShort(q.sentAt)}`
                                : "Not sent"}
                          </p>
                        </div>
                        <span className="text-right">
                          <span className="t-num block">{formatMoney(q.totalPence, q.currency)}</span>
                          {q.totalPence > q.subtotalPence ? (
                            <span className="block text-[12.5px] text-ink-3">with VAT</span>
                          ) : null}
                        </span>
                        <Pill tone={QUOTE_STATUS_TONE[state]}>{QUOTE_STATUS_LABEL[state]}</Pill>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="px-4 pb-4 text-[13.5px] text-ink-3">No quotes yet.</p>
              )}
            </Section>

            {links.renewing.length > 0 ? (
              <Section title="What it renews">
                <ul className="space-y-2 text-[13.5px]">
                  {links.renewing.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-3">
                      <Link href={`/renewals/${c.id}`} className="link min-w-0 truncate">
                        {c.name}
                      </Link>
                      <span className="shrink-0 text-ink-3">
                        {c.endDate < businessDateString() ? "Ended" : "Ends"} {formatDay(c.endDate)}
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}

            {links.projects.length + links.contracts.length + links.renewed.length > 0 ? (
              <Section title="What came of it">
                <ul className="space-y-2 text-[13.5px]">
                  {links.projects.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3">
                      <Link href={`/projects/${p.id}`} className="link min-w-0 truncate">
                        {p.name}
                      </Link>
                      <span className="shrink-0 text-ink-3">{PROJECT_STATUS_LABELS[p.status]}</span>
                    </li>
                  ))}
                  {links.contracts.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-3">
                      <Link href={`/renewals/${c.id}`} className="link min-w-0 truncate">
                        {c.name}
                      </Link>
                      <span className="shrink-0 text-ink-3">{CONTRACT_STATUS[c.status].label}</span>
                    </li>
                  ))}
                  {links.renewed.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-3">
                      <Link href={`/renewals/${c.id}`} className="link min-w-0 truncate">
                        {c.name}
                      </Link>
                      <span className="shrink-0 text-ink-3">Renewed by this deal</span>
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}
          </div>
        </div>
      </Page>
    </>
  );
}
