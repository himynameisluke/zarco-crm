import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ListChecks, Pause, Pencil, Play, Plus, Square, Trash2, Users } from "lucide-react";

import { pauseSequence, removeSequence, resumePerson, startSequence, stopPerson } from "@/app/(app)/sequences/actions";
import { EmptyState } from "@/components/empty-state";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { SelectFilter } from "@/components/kit/list-filters";
import { Page, Section, TableWrap } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { StatStrip } from "@/components/kit/stat-strip";
import { ActionButton } from "@/components/marketing/action-button";
import { EnrollPeople } from "@/components/marketing/sequences/enroll-people";
import { StepList } from "@/components/marketing/sequences/step-list";
import { Topbar } from "@/components/nav/topbar";
import { contactName } from "@/lib/crm/names";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { idParam, oneParam } from "@/lib/ids";
import { listOptions } from "@/lib/marketing/audience";
import { getOwnMailbox } from "@/lib/marketing/campaigns";
import { people, percent } from "@/lib/marketing/figures";
import { nextWorkingTime } from "@/lib/marketing/hours";
import { MAILBOX_LIMITS } from "@/lib/marketing/pacing";
import { getResendConnection } from "@/lib/marketing/resend-settings";
import { ENROLLMENT_STATUSES, SEQUENCE_STATUSES, statusOf } from "@/lib/marketing/sequence-status";
import {
  countStranded, getSequence, getSteps, listEnrollments, sequenceTotals, stepFigures, type Sequence,
} from "@/lib/marketing/sequences";
import { canResume, sequenceProblem, stoppedBecause } from "@/lib/marketing/steps";
import { withQuery } from "@/lib/marketing/url";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { displayNameFromEmail } from "@/lib/workspace/display-name";

const PAGE_SIZE = 50;

type Query = Record<string, string | string[] | undefined>;
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const workspace = await requireCurrentWorkspace();
  const sequence = await getSequence(workspace.id, idParam((await params).id));
  return { title: sequence?.name ?? "Sequence" };
}

/** What a sequence does, and who is where in it. */
export default async function SequencePage({ params, searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const sequence = await getSequence(workspace.id, idParam((await params).id));
  if (!sequence) notFound();
  const query = await searchParams;
  const tab = query.tab === "people" ? "people" : "steps";
  const path = `/sequences/${sequence.id}`;
  const [steps, totals, connection, mailbox] = await Promise.all([
    getSteps(db, sequence.id),
    sequenceTotals(workspace.id),
    getResendConnection(workspace.id),
    getOwnMailbox(workspace.id, workspace.userId),
  ]);
  const t = totals.get(sequence.id) ?? { total: 0, active: 0, replied: 0, completed: 0, stopped: 0, failed: 0 };
  const stranded = t.active > 0 ? await countStranded(sequence.id, connection !== null) : 0;
  const look = statusOf(SEQUENCE_STATUSES, sequence.status);
  const problem = sequenceProblem(steps);
  const ofAll = (n: number) => `${percent(n, t.total)} of ${people(t.total)}`;
  const show = (status: string) => withQuery(path, { tab: "people", status });

  return (
    <>
      <Topbar
        crumbs={[{ label: "Sequences", href: "/sequences" }, { label: sequence.name }]}
        tabs={[
          { id: "steps", label: "Steps", href: path, active: tab === "steps", count: steps.length },
          { id: "people", label: "People", href: `${path}?tab=people`, active: tab === "people", count: t.total },
        ]}
        actions={
          <>
            <Pill tone={look.tone}>{look.label}</Pill>
            <ConfirmButton
              action={removeSequence.bind(null, sequence.id)}
              title={`Delete ${sequence.name}?`}
              description={
                t.active > 0
                  ? `${people(t.active)} part-way through will get nothing more, and its figures go. This cannot be undone.`
                  : "Its steps and figures go. Emails already sent stay on each contact's timeline. This cannot be undone."
              }
              confirmLabel="Delete sequence"
              className="btn btn-ghost btn-icon"
              ariaLabel="Delete sequence"
            >
              <Trash2 size={16} aria-hidden />
            </ConfirmButton>
            <Link href={`${path}/edit`} className="btn">
              <Pencil size={14} aria-hidden />
              <span className="max-sm:sr-only">Rename</span>
            </Link>
            {sequence.status === "active" ? (
              <ActionButton action={pauseSequence.bind(null, sequence.id)}>
                <Pause size={14} aria-hidden />
                Pause
              </ActionButton>
            ) : problem ? null : (
              <ActionButton action={startSequence.bind(null, sequence.id)} className="btn btn-primary">
                <Play size={14} aria-hidden />
                {sequence.status === "paused" ? "Resume" : "Start"}
              </ActionButton>
            )}
          </>
        }
      />
      <Page>
        <div className="grid gap-4">
          {sequence.description ? <p className="text-ink-3">{sequence.description}</p> : null}
          {stranded > 0 ? (
            <p role="alert" className="rounded-lg bg-warn-bg px-4 py-3 text-warn-text">
              {people(stranded)} {stranded === 1 ? "is" : "are"} waiting because what their email goes from is not connected.{" "}
              <Link href="/settings/integrations" className="link">
                Open Connections
              </Link>
            </p>
          ) : null}
          {t.total > 0 ? (
            <StatStrip
              className="max-sm:[&>:last-child]:col-span-2"
              stats={[
                { label: "In it now", value: t.active.toLocaleString("en-GB"), href: show("active") },
                { label: "Replied", value: t.replied.toLocaleString("en-GB"), hint: ofAll(t.replied), href: show("replied") },
                { label: "Finished", value: t.completed.toLocaleString("en-GB"), hint: ofAll(t.completed), href: show("completed") },
                { label: "Stopped", value: t.stopped.toLocaleString("en-GB"), hint: ofAll(t.stopped), href: show("stopped") },
                {
                  label: "Could not send",
                  value: t.failed.toLocaleString("en-GB"),
                  href: show("failed"),
                  tone: t.failed > 0 ? "crit" : undefined,
                },
              ]}
            />
          ) : null}
          {tab === "steps" ? (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
              {steps.length === 0 ? (
                <div className="card">
                  <EmptyState
                    icon={ListChecks}
                    title="No steps yet"
                    description="Start with an email. Add more for the days after, and a task to ring them if nobody answers."
                    action={
                      <Link href={`${path}/steps/new`} className="btn btn-primary">
                        <Plus size={15} aria-hidden />
                        Add the first step
                      </Link>
                    }
                  />
                </div>
              ) : (
                <Steps sequence={sequence} steps={steps} canMove={t.active === 0} />
              )}
              <Section title="How it runs" className="self-start">
                <ul className="grid list-disc gap-1.5 pl-4 text-[13.5px] text-ink-2">
                  <li>On weekdays from 9:00 to 17:00, UK time.</li>
                  <li>
                    {mailbox
                      ? `From ${mailbox.email} for the people you add. ${MAILBOX_LIMITS}`
                      : connection
                        ? "Through Resend for the people you add, as you have no mailbox connected. Replies come to you."
                        : "From your own mailbox, once it is connected in Settings, or through Resend."}
                  </li>
                  <li>It stops for somebody when they reply, opt out, bounce or are deleted.</li>
                  <li>You can change a running sequence. People carry on from where they are.</li>
                </ul>
                {problem && steps.length > 0 ? <p className="mt-3 text-[13.5px] text-warn-text">{problem}</p> : null}
              </Section>
            </div>
          ) : (
            <People workspaceId={workspace.id} sequence={sequence} stepCount={steps.length} query={query} />
          )}
        </div>
      </Page>
    </>
  );
}

async function Steps({
  sequence,
  steps,
  canMove,
}: {
  sequence: Sequence;
  steps: Awaited<ReturnType<typeof getSteps>>;
  canMove: boolean;
}) {
  const { sends, waiting } = await stepFigures(sequence.id);
  return <StepList sequenceId={sequence.id} steps={steps} sends={sends} waiting={waiting} canMove={canMove} />;
}

async function People({
  workspaceId,
  sequence,
  stepCount,
  query,
}: {
  workspaceId: string;
  sequence: Sequence;
  stepCount: number;
  query: Query;
}) {
  const status = ENROLLMENT_STATUSES.find((s) => s.value === oneParam(query.status))?.value;
  const page = parsePage(query.page);
  const [{ rows, total }, lists] = await Promise.all([
    listEnrollments(sequence.id, { status, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    listOptions(workspaceId),
  ]);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="order-2 min-w-0 lg:order-1">
        <div className="mb-3">
          <SelectFilter param="status" label="Where they are" anyLabel="Everyone" options={ENROLLMENT_STATUSES.map(({ value, label }) => ({ value, label }))} />
        </div>
        <div className="card overflow-hidden">
          {rows.length === 0 ? (
            <EmptyState
              icon={Users}
              title={status ? "Nobody here matches" : "Nobody is in it yet"}
              description={status ? "Choose another filter." : "Add one person, or everybody on a list."}
            />
          ) : (
            <TableWrap>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Where they are</th>
                    <th className="hidden md:table-cell">Goes from</th>
                    <th aria-label="Stop or carry on" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ enrollment: e, ...r }) => {
                    const s = statusOf(ENROLLMENT_STATUSES, e.status);
                    const name = contactName(r);
                    const canCarryOn = e.status === "failed" || (e.status === "stopped" && canResume(e.stoppedReason));
                    return (
                      <tr key={e.id}>
                        <td>
                          <Link href={`/contacts/${e.contactId}`} className="font-semibold hover:underline">
                            {name}
                          </Link>
                          {r.company ? <p className="text-[13px] text-ink-3">{r.company}</p> : null}
                        </td>
                        <td>
                          {e.status === "active" ? (
                            <>
                              <p>
                                Waiting for step {e.nextStep + 1} of {stepCount}
                              </p>
                              <p className="text-[13px] text-ink-3">
                                {sequence.status === "paused" ? "Paused" : e.nextRunAt ? `Due ${formatDateTime(nextWorkingTime(e.nextRunAt))}` : null}
                              </p>
                            </>
                          ) : (
                            <>
                              <Pill tone={s.tone}>{s.label}</Pill>
                              <p className="mt-0.5 max-w-80 text-[13px] text-ink-3">
                                {[e.status !== "replied" && stoppedBecause(e.stoppedReason), e.finishedAt && formatDateTime(e.finishedAt)]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            </>
                          )}
                        </td>
                        <td className="hidden text-[13.5px] text-ink-3 md:table-cell">
                          {r.mailboxEmail ?? `Resend, for ${displayNameFromEmail(r.enrolledByEmail)}`}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          {e.status === "active" ? (
                            <ActionButton
                              action={stopPerson.bind(null, e.id)}
                              className="btn btn-ghost btn-sm"
                              ariaLabel={`Stop the sequence for ${name}`}
                            >
                              <Square size={13} aria-hidden />
                              Stop
                            </ActionButton>
                          ) : canCarryOn ? (
                            <ActionButton
                              action={resumePerson.bind(null, e.id)}
                              className="btn btn-ghost btn-sm"
                              ariaLabel={`Carry on with the sequence for ${name}`}
                            >
                              <Play size={13} aria-hidden />
                              Carry on
                            </ActionButton>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          )}
        </div>
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          noun={total === 1 ? "person" : "people"}
          hrefFor={(p) => withQuery(`/sequences/${sequence.id}`, { tab: "people", status, page: p })}
        />
      </div>
      <Section title="Add people" className="order-1 self-start overflow-visible lg:order-2">
        {sequence.status === "draft" ? (
          <p className="text-[13.5px] text-ink-3">Start the sequence first. Then you can add people to it.</p>
        ) : (
          <EnrollPeople sequenceId={sequence.id} lists={lists} />
        )}
      </Section>
    </div>
  );
}
