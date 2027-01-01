import "server-only";
import { and, asc, desc, eq, isNotNull, lte, ne, sql } from "drizzle-orm";

import { businessDateString, parseBusinessDateTime } from "@/lib/dates/business";
import { db } from "@/lib/db";
import {
  authUsers,
  contacts,
  emailMessages,
  emailSends,
  mailboxes,
  organizations,
  sequenceEnrollments,
  sequenceSteps,
  sequences,
  tasks,
} from "@/lib/db/schema";
import { findAnswer } from "@/lib/email/answers";
import { mergeSubject } from "@/lib/email/merge";
import { buildSendRow, deliverSend } from "@/lib/email/outbound";
import { isUnconfirmed } from "@/lib/email/outcome";
import { isPrivate } from "@/lib/email/private";
import { privateList } from "@/lib/email/private-list";
import { normaliseEmail } from "@/lib/email/suppressions";
import type { EmailTransport } from "@/lib/email/transport";
import { getMailboxTransport } from "@/lib/email/transports/mailbox";
import { getResendTransport } from "@/lib/email/transports/resend";
import { UNSURE } from "@/lib/email/unconfirmed";
import { clearIntegrationError, setIntegrationStatus } from "@/lib/integrations/store";
import type { Job } from "@/lib/jobs/types";
import { GraphError, OUT_OF_TIME } from "@/lib/microsoft/graph";
import { TokenError } from "@/lib/microsoft/oauth";
import { MailboxUnavailable } from "@/lib/microsoft/tokens";
import { notify } from "@/lib/notifications/notify";
import { displayNameFromEmail } from "@/lib/workspace/display-name";

import { mergeDataFor } from "./audience";
import { afterWorkingDays, isWorkingTime } from "./hours";
import { MAILBOX_GAP_MS, mailboxWait, RESEND_GAP_MS } from "./pacing";
import { getSteps, type Enrollment, type SequenceStep, type Tx } from "./sequences";
import { takeTurns, type Turn } from "./turns";
import { whyItWaits } from "./waiting";

const RUN_MS = 60_000;
/** How long to leave someone whose email cannot go just now. */
const POSTPONE_MINUTES = 30;
/** The most people to take from one line in a run. More than can be sent in the time. */
const PER_LINE = 300;

type Send = typeof emailSends.$inferSelect;
/** Where emails go from in this run. Null if they have to wait: see waiting.ts. */
type Sender = { transport: EmailTransport; mailbox: typeof mailboxes.$inferSelect | null } | null;

export const sequencesJob: Job = {
  name: "sequences",
  description: "Sends the next step to people in a sequence, on weekdays from 9:00 to 17:00",
  everyMinutes: 5,
  async run({ deadline }) {
    if (!isWorkingTime(new Date())) return { closed: true };
    const stopAt = Math.min(deadline, Date.now() + RUN_MS);
    const senders = new Map<string, Promise<Sender>>();
    const senderFor = (person: Due): Promise<Sender> => {
      const sender = senders.get(lineOf(person)) ?? openSender(person);
      senders.set(lineOf(person), sender);
      return sender;
    };

    const due = await peopleDue();
    const lines = new Map<string, Due[]>();
    for (const person of due) lines.set(lineOf(person), [...(lines.get(lineOf(person)) ?? []), person]);

    const counts = { sent: 0, tasks: 0, answered: 0, failed: 0 };
    const work = async (person: Due): Promise<Turn> => {
      try {
        if (person.isTask) {
          if ((await runStep(person.id, null)) === "task") counts.tasks += 1;
          return { done: true, restMs: 0 };
        }
        return await sendNext(person, await senderFor(person), stopAt, counts);
      } catch (error) {
        // One person's trouble is not the next one's.
        console.error("a step of a sequence failed", person.id, error);
        counts.failed += 1;
        await postpone(person.id);
        return isAboutMailbox(error) ? null : { done: true, restMs: 0 };
      }
    };
    await takeTurns([...lines.values()], work, { until: stopAt });
    return { due: due.length, ...counts };
  },
};

type Due = Awaited<ReturnType<typeof peopleDue>>[number];

/** Everybody whose next step is due, the longest waiting first, and not too many from one line. */
async function peopleDue() {
  const isTask = sql<boolean>`coalesce(${sequenceSteps.kind} = 'task', false)`;
  const ranked = db
    .select({
      id: sequenceEnrollments.id,
      workspaceId: sequenceEnrollments.workspaceId,
      contactId: sequenceEnrollments.contactId,
      mailboxId: sequenceEnrollments.mailboxId,
      dueAt: sequenceEnrollments.nextRunAt,
      isTask: isTask.as("is_task"),
      place: sql<number>`row_number() over (
        partition by ${sequenceEnrollments.workspaceId}, ${sequenceEnrollments.mailboxId}, ${isTask}
        order by ${sequenceEnrollments.nextRunAt})`.as("place"),
    })
    .from(sequenceEnrollments)
    .innerJoin(sequences, eq(sequences.id, sequenceEnrollments.sequenceId))
    .leftJoin(
      sequenceSteps,
      and(eq(sequenceSteps.sequenceId, sequences.id), eq(sequenceSteps.position, sequenceEnrollments.nextStep)),
    )
    .where(
      and(
        eq(sequenceEnrollments.status, "active"),
        eq(sequences.status, "active"),
        lte(sequenceEnrollments.nextRunAt, new Date()),
      ),
    )
    .as("ranked");
  return db.select().from(ranked).where(lte(ranked.place, PER_LINE)).orderBy(ranked.dueAt);
}

/** People who wait for the same thing: a mailbox, the workspace's Resend account, or nothing at all. */
const lineOf = (person: Due) => (person.isTask ? "tasks" : (person.mailboxId ?? `resend:${person.workspaceId}`));

async function openSender({ workspaceId, mailboxId }: Due): Promise<Sender> {
  if (!mailboxId) {
    const transport = await getResendTransport(workspaceId);
    return transport && { transport, mailbox: null };
  }
  const [mailbox] = await db
    .select()
    .from(mailboxes)
    .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.workspaceId, workspaceId)));
  if (!mailbox || whyItWaits(mailbox)) return null;
  const transport = await getMailboxTransport(workspaceId, mailboxId);
  return transport && { transport, mailbox };
}

/** Microsoft does not answer, or not for this mailbox. Then it is no use trying the next person. */
const isAboutMailbox = (error: unknown) =>
  error instanceof MailboxUnavailable ||
  error instanceof TokenError ||
  (error instanceof GraphError && [0, 401, 429].includes(error.status));

/** One email from a mailbox or through Resend, once everything says that it may go. */
async function sendNext(
  person: Due,
  sender: Sender,
  stopAt: number,
  counts: { sent: number; answered: number },
): Promise<Turn> {
  // Nobody is moved: they go as soon as it works again.
  if (!sender) return null;
  const { transport, mailbox } = sender;
  const startedAt = Date.now();
  if (mailbox) {
    const wait = await mailboxWait(mailbox.id);
    if (wait === null) return null;
    if (wait > 0) return { done: false, restMs: wait };
    const answered = await findAnswer(mailbox, person, stopAt).catch((error: unknown) => {
      // Our own time was up, which says nothing about this person.
      if (error instanceof GraphError && error.code === OUT_OF_TIME) return null;
      throw error;
    });
    if (answered === null) return null;
    if (answered) {
      counts.answered += 1;
      return { done: true, restMs: 0 };
    }
  }
  const done = await runStep(person.id, transport);
  if (done === "blocked") return null;
  if (done !== "sent") return { done: true, restMs: 0 };
  counts.sent += 1;
  if (!mailbox) await clearIntegrationError(person.workspaceId, "resend");
  return { done: true, restMs: mailbox ? MAILBOX_GAP_MS : Math.max(0, RESEND_GAP_MS - (Date.now() - startedAt)) };
}

type Locked = { enrollment: Enrollment; steps: SequenceStep[] };

/** Takes the sequence and the enrolment, in that order, if it is still in progress. */
async function lock(tx: Tx, enrollmentId: string, { mustBeDue }: { mustBeDue: boolean }): Promise<Locked | null> {
  const [row] = await tx
    .select({ sequenceId: sequenceEnrollments.sequenceId })
    .from(sequenceEnrollments)
    .where(eq(sequenceEnrollments.id, enrollmentId));
  if (!row) return null;
  const [sequence] = await tx
    .select({ id: sequences.id, status: sequences.status })
    .from(sequences)
    .where(eq(sequences.id, row.sequenceId))
    .for("share");
  // Paused halfway through a step: what was sent still has to be written down.
  if (!sequence || (mustBeDue && sequence.status !== "active")) return null;
  const [enrollment] = await tx
    .select()
    .from(sequenceEnrollments)
    .where(
      and(
        eq(sequenceEnrollments.id, enrollmentId),
        eq(sequenceEnrollments.status, "active"),
        mustBeDue ? lte(sequenceEnrollments.nextRunAt, new Date()) : undefined,
      ),
    )
    .for("update");
  return enrollment ? { enrollment, steps: await getSteps(tx, row.sequenceId) } : null;
}

/** Moves someone past step `done` and works out when the next one is due. */
async function advance(tx: Tx, { enrollment, steps }: Locked, done: number | null, at: Date) {
  // `done` is null if that step was deleted while its email was going out.
  const nextStep = done === null ? enrollment.nextStep : Math.max(enrollment.nextStep, done + 1);
  const next = steps[nextStep];
  await tx
    .update(sequenceEnrollments)
    .set(
      next
        ? { nextStep, nextRunAt: afterWorkingDays(at, next.delayDays) }
        : { nextStep, nextRunAt: null, status: "completed", finishedAt: new Date() },
    )
    .where(eq(sequenceEnrollments.id, enrollment.id));
}

/** Does the step that somebody is at. "blocked" if no more can go the same way just now. */
async function runStep(
  enrollmentId: string,
  transport: EmailTransport | null,
): Promise<"sent" | "task" | "nothing" | "blocked"> {
  // First decide, and write down the decision. The email_sends row for this
  // person and step is what stops a second email if we die after sending.
  const plan = await db.transaction(async (tx) => {
    const locked = await lock(tx, enrollmentId, { mustBeDue: true });
    if (!locked) return null;
    const { enrollment, steps } = locked;
    const step = steps[enrollment.nextStep];
    if (!step) {
      await advance(tx, locked, null, new Date());
      return null;
    }
    const person = await loadPerson(tx, enrollment);
    if (step.kind === "task") {
      await createTask(tx, enrollment, step, person);
      await advance(tx, locked, enrollment.nextStep, new Date());
      return { kind: "task" as const };
    }
    const [existing] = await tx
      .select()
      .from(emailSends)
      .where(and(eq(emailSends.enrollmentId, enrollment.id), eq(emailSends.sequenceStep, enrollment.nextStep)))
      .limit(1);
    // Put off before it went anywhere, so what has changed since still counts.
    const waiting = existing?.status === "queued" && !existing.claimedAt;
    if (existing && !waiting) return { kind: "email" as const, enrollment, send: existing, sender: person.sender };
    if (!person.email?.trim()) {
      await tx
        .update(sequenceEnrollments)
        .set({ status: "failed", stoppedReason: "They have no email address", nextRunAt: null, finishedAt: new Date() })
        .where(eq(sequenceEnrollments.id, enrollment.id));
      return null;
    }

    // Before it is written down: an email to them has no place in the CRM.
    if (enrollment.mailboxId && isPrivate(await privateList(enrollment.mailboxId), person.email)) {
      await tx
        .update(sequenceEnrollments)
        .set({ status: "stopped", stoppedReason: "stopped", nextRunAt: null, finishedAt: new Date() })
        .where(eq(sequenceEnrollments.id, enrollment.id));
      return null;
    }

    if (existing) {
      const [send] = await tx
        .update(emailSends)
        .set({ toEmail: normaliseEmail(person.email) })
        .where(and(eq(emailSends.id, existing.id), eq(emailSends.status, "queued")))
        .returning();
      return { kind: "email" as const, enrollment, send: send ?? existing, sender: person.sender };
    }

    const earlier = await lastEmail(tx, enrollment.id, null);
    const [send] = await tx
      .insert(emailSends)
      .values(
        buildSendRow({
          workspaceId: enrollment.workspaceId,
          kind: "sequence",
          enrollmentId: enrollment.id,
          sequenceStep: enrollment.nextStep,
          contactId: enrollment.contactId,
          toEmail: person.email,
          subject: step.subject || replySubject(earlier?.subject),
          bodyHtml: step.bodyHtml ?? "",
          merge: person.merge,
          trackOpens: true,
          trackClicks: true,
          sentBy: enrollment.enrolledBy,
          mailboxId: enrollment.mailboxId,
          threadId: earlier && isReply(step.subject, earlier.subject) ? earlier.threadId : null,
        }),
      )
      .returning();
    return { kind: "email" as const, enrollment, send, sender: person.sender };
  });
  if (!plan) return "nothing";
  if (plan.kind === "task") return "task";

  const { enrollment, send, sender } = plan;
  if (send.status === "queued") {
    // The step was a task when it was this person's turn, and has been changed since.
    if (!transport) return "nothing";
    const outcome = await deliverSend(send.id, transport, {
      from: { ...transport.defaultFrom, name: sender.name ?? transport.defaultFrom.name },
      // Resend's address is not read by anybody. A mailbox's is.
      replyTo: enrollment.mailboxId ? null : sender.email,
      replyToProviderMessageId: await messageToAnswer(enrollment, send),
    });
    if (outcome.status === "retry") {
      await postpone(enrollment.id);
      if (!outcome.blocked) return "nothing";
      if (outcome.blocked === "account" && !enrollment.mailboxId) await setIntegrationStatus(enrollment.workspaceId, "resend", "error", outcome.error);
      return "blocked";
    }
    if (outcome.status === "skipped") return "nothing";
  }
  return settle(enrollment, send.id);
}

/** Writes down what became of a step's email: on to the next step, or the end of the road. */
async function settle(enrollment: Enrollment, sendId: string): Promise<"sent" | "nothing"> {
  const failure = await db.transaction(async (tx) => {
    const locked = await lock(tx, enrollment.id, { mustBeDue: false });
    // They replied or opted out while it was going.
    if (!locked) return null;
    const [send] = await tx.select().from(emailSends).where(eq(emailSends.id, sendId));
    if (!send || send.status === "queued") return null;
    if (isUnconfirmed(send)) {
      // Neither sent again nor taken for sent: the next step would say "as I wrote" of an
      // email they may never have had. unconfirmed.ts puts them back in once it is known.
      await tx
        .update(sequenceEnrollments)
        .set({ status: "stopped", stoppedReason: UNSURE, nextRunAt: null, finishedAt: new Date() })
        .where(eq(sequenceEnrollments.id, enrollment.id));
      return { title: "Look whether an email in a sequence went", reason: send.failureReason, step: send.sequenceStep, status: "stopped" };
    }
    if (send.status !== "failed") {
      await advance(tx, locked, send.sequenceStep, send.sentAt ?? new Date());
      return null;
    }
    const reason = send.failureReason ?? "It could not be sent";
    const suppressed = /^Not sent: (unsubscribed|bounced|complained|manual)$/.exec(reason)?.[1];
    await tx
      .update(sequenceEnrollments)
      .set({
        status: suppressed ? "stopped" : "failed",
        stoppedReason: suppressed ?? reason,
        nextRunAt: null,
        finishedAt: new Date(),
      })
      .where(eq(sequenceEnrollments.id, enrollment.id));
    return suppressed
      ? null
      : { title: "Somebody in a sequence did not get their email", reason, step: send.sequenceStep, status: "failed" };
  });
  if (failure) {
    await notify({
      workspaceId: enrollment.workspaceId,
      userIds: [enrollment.enrolledBy],
      kind: "sync_problem",
      title: failure.title,
      body: failure.reason,
      href: `/sequences/${enrollment.sequenceId}?tab=people&status=${failure.status}`,
      dedupeKey: `sequence-${failure.status}:${enrollment.id}:${failure.step}`,
    });
    return "nothing";
  }
  return "sent";
}

async function postpone(enrollmentId: string): Promise<void> {
  await db
    .update(sequenceEnrollments)
    .set({ nextRunAt: new Date(Date.now() + POSTPONE_MINUTES * 60_000) })
    .where(and(eq(sequenceEnrollments.id, enrollmentId), eq(sequenceEnrollments.status, "active")));
}

async function loadPerson(tx: Tx, enrollment: Enrollment) {
  const [row] = await tx
    .select({
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      title: contacts.title,
      email: contacts.email,
      company: organizations.name,
      userEmail: authUsers.email,
      mailboxName: mailboxes.displayName,
    })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .leftJoin(authUsers, eq(authUsers.id, sql`${enrollment.enrolledBy}::uuid`))
    .leftJoin(mailboxes, eq(mailboxes.id, sql`${enrollment.mailboxId}::uuid`))
    .where(eq(contacts.id, enrollment.contactId));
  const senderName = row.mailboxName || (row.userEmail ? displayNameFromEmail(row.userEmail) : null);
  return {
    email: row.email,
    merge: mergeDataFor(row, senderName),
    sender: { name: senderName, email: row.userEmail },
  };
}

async function createTask(
  tx: Tx,
  enrollment: Enrollment,
  step: SequenceStep,
  person: Awaited<ReturnType<typeof loadPerson>>,
) {
  await tx.insert(tasks).values({
    workspaceId: enrollment.workspaceId,
    title: mergeSubject(step.taskTitle ?? "", person.merge).slice(0, 200) || "Follow up",
    // The end of today, UK time.
    dueAt: parseBusinessDateTime(businessDateString()),
    subjectType: "contact",
    subjectId: enrollment.contactId,
    assignedTo: enrollment.enrolledBy,
    createdBy: enrollment.enrolledBy,
  });
}

/** The last email this person was sent in this run of the sequence. */
async function lastEmail(reader: Pick<typeof db, "select">, enrollmentId: string, notId: string | null): Promise<Send | undefined> {
  const [send] = await reader
    .select()
    .from(emailSends)
    .where(
      and(
        eq(emailSends.enrollmentId, enrollmentId),
        isNotNull(emailSends.sentAt),
        notId ? ne(emailSends.id, notId) : undefined,
      ),
    )
    .orderBy(desc(emailSends.sentAt), asc(emailSends.id))
    .limit(1);
  return send;
}

const bare = (subject: string) => subject.replace(/^(\s*re:)+\s*/i, "").trim().toLowerCase();
export const replySubject = (earlier: string | undefined) =>
  earlier ? `Re: ${earlier.replace(/^(\s*re:)+\s*/i, "")}` : "";
/** A step with no subject, or the same one, belongs in the conversation already started. */
export const isReply = (subject: string | null, earlier: string) => !subject || bare(subject) === bare(earlier);

/** The message to answer so that a later step lands in the same conversation, if we know it. */
async function messageToAnswer(enrollment: Enrollment, send: Send): Promise<string | null> {
  const earlier = await lastEmail(db, enrollment.id, send.id);
  if (!earlier?.internetMessageId || !isReply(send.subject, earlier.subject)) return null;
  if (!enrollment.mailboxId) return earlier.internetMessageId;
  const [message] = await db
    .select({ id: emailMessages.providerMessageId })
    .from(emailMessages)
    .where(
      and(
        eq(emailMessages.mailboxId, enrollment.mailboxId),
        eq(emailMessages.internetMessageId, earlier.internetMessageId),
      ),
    )
    .limit(1);
  return message?.id ?? null;
}
