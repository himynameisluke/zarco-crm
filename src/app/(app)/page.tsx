import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Plus, Video } from "lucide-react";

import { GettingStarted } from "@/components/dashboard/getting-started";
import { MonthFigures, type MonthFigure } from "@/components/dashboard/month";
import { DealMarks } from "@/components/deals/marks";
import { PersonAvatar } from "@/components/kit/avatar";
import { Page, Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { Topbar } from "@/components/nav/topbar";
import { TaskList } from "@/components/tasks/task-list";
import { requireUser } from "@/lib/auth";
import { BUSINESS_TIME_ZONE, businessDateString, businessHour } from "@/lib/dates/business";
import { addMonths, endOfMonth, formatMonth, startOfMonth } from "@/lib/dates/calendar";
import { dealsHref, rangeParam, type DealFilters } from "@/lib/deals/filters";
import { dealHealth, needsAttention } from "@/lib/deals/health";
import { getDeals } from "@/lib/deals/queries";
import { formatTotals, inWhole } from "@/lib/deals/totals";
import { getUpcomingMeetings } from "@/lib/email/calendar";
import { formatAgo, formatMoney } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { getEngagement, getOverdueInvoices, getRepliesWaiting, getSetupSteps } from "@/lib/reports/home";
import { pipeline, results } from "@/lib/reports/metrics";
import { getRecurringRevenue } from "@/lib/reports/recurring";
import { getTaskGroups } from "@/lib/tasks/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

export const metadata: Metadata = { title: "Home" };

const SHOWN = 6;

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TIME_ZONE, hour: "2-digit", minute: "2-digit" });
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

function greeting(now: Date): string {
  const hour = businessHour(now);
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

/** What needs somebody today, then how the month is going. Theirs, or with ?who=all everyone's. */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const everyone = oneParam((await searchParams).who) === "all";
  const who = everyone ? undefined : user.id;

  const [members, settings, allDeals, openTasks, meetings, replies, engagement, recurring, invoices, setup, jar] =
    await Promise.all([
      getWorkspaceMembers(workspace.id),
      getWorkspaceSettings(workspace.id),
      getDeals(workspace.id),
      getTaskGroups({ workspaceId: workspace.id, assignee: who, perGroup: SHOWN }),
      getUpcomingMeetings(workspace.id, who),
      getRepliesWaiting(workspace.id, who, SHOWN),
      getEngagement(workspace.id, who, SHOWN),
      getRecurringRevenue(workspace.id),
      getOverdueInvoices(workspace.id),
      workspace.type === "demo" ? [] : getSetupSteps(workspace.id, user.id),
      cookies(),
    ]);

  const now = new Date();
  const today = businessDateString(now);
  const people = members.map(({ id, name }) => ({ id, name }));
  const firstName = (members.find((m) => m.id === user.id)?.name ?? "").split(" ")[0];

  const { overdue, today: dueToday } = openTasks;
  const urgent = [...overdue.tasks, ...dueToday.tasks];
  const urgentTotal = overdue.total + dueToday.total;
  const tasksHref = everyone ? "/tasks?who=all" : "/tasks";

  const deals = everyone ? allDeals : allDeals.filter((d) => d.ownerId === user.id);
  const owner: DealFilters = everyone ? {} : { owner: "me" };
  const table = (filters: DealFilters) => dealsHref({ ...owner, ...filters }, { view: "table" });
  const needing = deals
    .map((deal) => ({ deal, health: dealHealth(deal, now, settings.staleDealDays) }))
    .filter(({ health }) => needsAttention(health))
    // Late first, then the ones that have been quiet longest.
    .sort(
      (a, b) =>
        Number(b.health.overdue) - Number(a.health.overdue) ||
        Number(b.health.stepDue) - Number(a.health.stepDue) ||
        b.health.quietDays - a.health.quietDays,
    );
  const countOf = (key: "overdue" | "cold" | "noNextStep" | "stepDue") => needing.filter((n) => n.health[key]).length;
  const reasons = [
    { n: countOf("overdue"), label: "past the close date", attention: "overdue" as const },
    { n: countOf("stepDue"), label: "with a next step due", attention: "step-due" as const },
    { n: countOf("cold"), label: "going cold", attention: "cold" as const },
    { n: countOf("noNextStep"), label: "without a next step", attention: "no-step" as const },
  ].filter((r) => r.n > 0);

  const todaysMeetings = meetings.filter((m) => businessDateString(m.startsAt) <= today);

  const month = { from: startOfMonth(today), to: endOfMonth(today) };
  const lastMonth = { from: addMonths(month.from, -1), to: endOfMonth(addMonths(month.from, -1)) };
  const won = results(deals, month).won;
  const wonBefore = results(deals, lastMonth).won;
  const open = pipeline(deals);
  const figures: MonthFigure[] = [
    {
      label: "Won this month",
      value: formatTotals(won.value),
      hint: `${plural(won.count, "deal")}. ${wonBefore.count > 0 ? `${formatTotals(wonBefore.value)} from ${wonBefore.count}` : "None"} in ${formatMonth(lastMonth.from)}.`,
      href: table({ stage: "won", close: rangeParam(month) }),
    },
    {
      label: "Open deals",
      value: formatTotals(open.value),
      hint: `${plural(open.count, "deal")}${open.unpriced ? `, ${open.unpriced} without a value` : ""}`,
      href: table({ stage: "open" }),
    },
    {
      label: "Weighted by chance",
      value: formatTotals(open.weighted),
      hint: "The same deals, each counted by how likely it is",
      href: table({ stage: "open" }),
    },
    {
      label: "Recurring revenue",
      value: `${formatTotals(inWhole(recurring.mrr))} a month`,
      hint: `The whole company's, from ${plural(recurring.activeCount, "contract or licence", "contracts and licences")}${recurring.endingSoon ? `. ${recurring.endingSoon} ending soon.` : ""}`,
      href: "/renewals",
    },
    {
      label: "Overdue invoices",
      value: formatTotals(invoices.owed),
      hint: invoices.count ? `The whole company's, on ${plural(invoices.count, "invoice")}` : "Nothing is late",
      href: "/invoices?view=overdue",
      bad: invoices.count > 0,
    },
  ];

  const steps = setup.filter((s) => !s.adminOnly || workspace.role !== "member");
  const showSetup = steps.some((s) => !s.done) && !jar.get("hide_getting_started");
  const noMailbox = !setup.find((s) => s.key === "mailbox")?.done;

  return (
    <>
      <Topbar
        crumbs={[{ label: firstName ? `${greeting(now)}, ${firstName}` : greeting(now) }]}
        tabs={[
          { id: "mine", label: "Mine", href: "/", active: !everyone },
          { id: "all", label: "Everyone's", href: "/?who=all", active: everyone },
        ]}
        actions={
          <Link href="/deals/new" className="btn btn-primary">
            <Plus size={15} aria-hidden />
            New deal
          </Link>
        }
      />
      <Page>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-5">
            {showSetup ? <GettingStarted steps={steps} /> : null}

            <Section
              title="Tasks for today"
              description={
                urgent.length > 0
                  ? [
                      overdue.total > 0 ? `${overdue.total.toLocaleString("en-GB")} overdue` : null,
                      dueToday.total > 0 ? `${dueToday.total.toLocaleString("en-GB")} due today` : null,
                    ]
                      .filter(Boolean)
                      .join(", ")
                  : undefined
              }
              flush
              action={
                <Link href={tasksHref} className="link text-[13px]">
                  {urgentTotal > SHOWN ? `See all ${urgentTotal.toLocaleString("en-GB")}` : "All tasks"}
                </Link>
              }
            >
              {urgent.length > 0 ? (
                <div className="border-t border-line-soft">
                  <TaskList
                    tasks={urgent.slice(0, SHOWN)}
                    people={people}
                    hideAssignee={!everyone}
                    label="Tasks for today"
                  />
                </div>
              ) : (
                <Quiet>
                  Nothing is due today.
                  {openTasks.total > 0 ? ` ${plural(openTasks.total, "task")} to come after that.` : ""}
                </Quiet>
              )}
            </Section>

            <Section title="Meetings today" flush>
              {todaysMeetings.length > 0 ? (
                <ul className="divide-y divide-line-soft border-t border-line-soft">
                  {todaysMeetings.map((m) => (
                    <li key={m.id} className="flex items-center gap-4 px-4 py-2.5">
                      <p className="t-num shrink-0 font-semibold whitespace-nowrap">
                        {clock.format(m.startsAt)}–{clock.format(m.endsAt)}
                      </p>
                      <div className="min-w-0 flex-1">
                        <Link href={m.href} className="font-semibold [overflow-wrap:anywhere] hover:underline">
                          {m.title}
                        </Link>
                        <p className="truncate text-[13px] text-ink-3">
                          {m.attendees.map((a) => a.name || a.email).join(", ")}
                        </p>
                      </div>
                      {m.joinUrl ? (
                        <a href={m.joinUrl} target="_blank" rel="noreferrer" className="btn btn-sm pointer-coarse:h-10">
                          <Video size={14} aria-hidden />
                          Join
                        </a>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <Quiet>
                  {noMailbox ? (
                    <>
                      <Link href="/settings/integrations" className="link">
                        Connect your mailbox
                      </Link>{" "}
                      to see meetings with customers here.
                    </>
                  ) : (
                    "No meetings with customers today."
                  )}
                </Quiet>
              )}
            </Section>

            <Section
              title="Waiting for a reply"
              description={replies.total > 0 ? `${plural(replies.total, "conversation")} where they wrote last` : undefined}
              flush
              action={
                <Link href={`/inbox?who=${everyone ? "everyone" : "mine"}&show=ours`} className="link text-[13px]">
                  {replies.total > SHOWN ? `See all ${replies.total}` : "Inbox"}
                </Link>
              }
            >
              {replies.threads.length > 0 ? (
                <ul className="divide-y divide-line-soft border-t border-line-soft">
                  {replies.threads.map((t) => (
                    <li key={t.id} className="relative flex items-start gap-3 px-4 py-2.5 hover:bg-canvas">
                      <PersonAvatar name={t.who} size={30} />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-baseline gap-2">
                          <span className="truncate font-semibold">{t.who}</span>
                          <span className="ml-auto shrink-0 text-[12.5px] text-ink-3">{formatAgo(t.lastMessageAt)}</span>
                        </p>
                        <Link
                          href={`/inbox/${t.id}`}
                          className="block truncate text-ink-2 after:absolute after:inset-0"
                        >
                          {t.subject || "No subject"}
                        </Link>
                        {t.snippet ? <p className="truncate text-[13px] text-ink-3">{t.snippet}</p> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <Quiet>Nobody is waiting on you.</Quiet>
              )}
            </Section>

            <Section
              title="Deals that need attention"
              flush
              action={
                needing.length > 0 ? (
                  <Link href={table({ attention: "any" })} className="link text-[13px]">
                    {needing.length > SHOWN ? `See all ${needing.length}` : "See the list"}
                  </Link>
                ) : null
              }
            >
              {needing.length > 0 ? (
                <>
                  <ul className="flex flex-wrap gap-1.5 px-4 pb-3">
                    {reasons.map((r) => (
                      <li key={r.attention}>
                        <Link
                          href={table({ attention: r.attention })}
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-line px-2.5 text-[13px] text-ink-2 hover:bg-sunken pointer-coarse:h-10"
                        >
                          <span className="t-num font-semibold">{r.n}</span> {r.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <ul className="divide-y divide-line-soft border-t border-line-soft">
                    {needing.slice(0, SHOWN).map(({ deal, health }) => (
                      <li key={deal.id} className="relative flex items-center gap-3 px-4 py-2.5 hover:bg-canvas">
                        <div className="min-w-0 flex-1">
                          <Link
                            href={`/deals/${deal.id}`}
                            className="font-semibold [overflow-wrap:anywhere] after:absolute after:inset-0"
                          >
                            {deal.name}
                          </Link>
                          <p className="truncate text-[13px] text-ink-3">
                            {[deal.organizationName, everyone ? deal.ownerName : null].filter(Boolean).join(" · ") ||
                              "No company"}
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            <DealMarks health={health} />
                            {health.stepDue ? <Pill tone="high">Next step due</Pill> : null}
                            {health.noNextStep ? <Pill>No next step</Pill> : null}
                          </div>
                        </div>
                        <span className="t-num shrink-0">{formatMoney(deal.valuePence, deal.currency)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <Quiet>
                  {open.count > 0
                    ? "Every open deal is moving and has a next step."
                    : everyone
                      ? "There are no open deals."
                      : "You have no open deals."}
                </Quiet>
              )}
            </Section>
          </div>

          <div className="min-w-0 space-y-5">
            <MonthFigures title={`${formatMonth(month.from)} so far`} figures={figures} />
            <Section title="Showing interest" description="Who opened or clicked something in the last two weeks. Opens are an estimate." flush>
              {engagement.length > 0 ? (
                <ul className="divide-y divide-line-soft border-t border-line-soft">
                  {engagement.map((e) => (
                    <li key={`${e.href}${e.what}`} className="relative flex items-start gap-3 px-4 py-2.5 hover:bg-canvas">
                      <PersonAvatar name={e.who} size={28} />
                      <p className="min-w-0 flex-1 text-[13.5px]">
                        <Link href={e.href} className="font-semibold after:absolute after:inset-0">
                          {e.who}
                        </Link>{" "}
                        {e.did === "clicked" ? "clicked a link in" : e.did === "opened_quote" ? "opened quote" : "opened"}{" "}
                        <span className="text-ink-2">{e.did === "opened_quote" ? e.what : `“${e.what}”`}</span>
                        <span className="block text-[12.5px] text-ink-3">{formatAgo(e.at)}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <Quiet>Nobody yet. Emails and quotes you send from here show up when they are opened.</Quiet>
              )}
            </Section>
          </div>
        </div>
      </Page>
    </>
  );
}

/** One plain line for a part of the page with nothing in it. */
function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="px-4 pb-4 text-[13.5px] text-ink-3">{children}</p>;
}
