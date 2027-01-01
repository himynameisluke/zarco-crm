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
  sequences,
  tasks,
} from "@/lib/db/schema";
import { mergeSubject } from "@/lib/email/merge";
import { buildSendRow, deliverSend } from "@/lib/email/outbound";
import { isPrivate } from "@/lib/email/private";
import { privateList } from "@/lib/email/private-list";
import type { EmailTransport } from "@/lib/email/transport";
import { getMailboxTransport } from "@/lib/email/transports/mailbox";
import { getResendTransport } from "@/lib/email/transports/resend";
import { setIntegrationStatus } from "@/lib/integrations/store";
import type { Job } from "@/lib/jobs/types";
import { notify } from "@/lib/notifications/notify";
import { displayNameFromEmail } from "@/lib/workspace/display-name";

import { mergeDataFor } from "./audience";
import { afterWorkingDays, isWorkingTime } from "./hours";
import { RESEND_GAP_MS, mailboxWait, sleep } from "./pacing";
import { getSteps, type Enrollment, type SequenceStep, type Tx } from "./sequences";

const RUN_MS = 60_000;
/** How long to leave someone whose email cannot go just now. */
const POSTPONE_MINUTES = 30;

type Send = typeof emailSends.$inferSelect;

export const sequencesJob: Job = {
  name: "sequences",
  description: "Sends the next step to people in a sequence, on weekdays from 9:00 to 17:00",
  everyMinutes: 5,
  async run({ deadline }) {
    if (!isWorkingTime(new Date())) return { closed: true };
    const stopAt = Math.min(deadline, Date.now() + RUN_MS);
    const transports = new Map<string, EmailTransport | null>();
    const transportFor = async (e: Enrollment) => {
      const key = e.mailboxId ?? `resend:${e.workspaceId}`;
      if (!transports.has(key)) {
        transports.set(
          key,
          e.mailboxId ? await getMailboxTransport(e.workspaceId, e.mailboxId) : await getResendTransport(e.workspaceId),
        );
      }
      return transports.get(key) ?? null;
    };

    const due = await db
      .select({ id: sequenceEnrollments.id })
      .from(sequenceEnrollments)
      .innerJoin(sequences, eq(sequences.id, sequenceEnrollments.sequenceId))
      .where(
        and(
          eq(sequenceEnrollments.status, "active"),
          eq(sequences.status, "active"),
          lte(sequenceEnrollments.nextRunAt, new Date()),
        ),
      )
      .orderBy(sequenceEnrollments.nextRunAt)
      .limit(500);

    let sent = 0;
    let taskCount = 0;
    for (const { id } of due) {
      if (Date.now() >= stopAt) break;
      const done = await runStep(id, transportFor, stopAt);
      if (done === "sent") sent += 1;
      if (done === "task") taskCount += 1;
    }
    return { due: due.length, sent, tasks: taskCount };
  },
};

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

async function runStep(
  enrollmentId: string,
  transportFor: (e: Enrollment) => Promise<EmailTransport | null>,
  stopAt: number,
): Promise<"sent" | "task" | "nothing"> {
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
    if (existing) return { kind: "email" as const, enrollment, send: existing, sender: person.sender };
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
    const transport = await transportFor(enrollment);
    if (!transport) return postpone(enrollment);
    if (enrollment.mailboxId) {
      const wait = await mailboxWait(enrollment.mailboxId);
      if (wait === null) return postpone(enrollment);
      if (Date.now() + wait >= stopAt) return "nothing";
      await sleep(wait);
    }
    const startedAt = Date.now();
    const outcome = await deliverSend(send.id, transport, {
      from: { ...transport.defaultFrom, name: sender.name ?? transport.defaultFrom.name },
      // Resend's address is not read by anybody. A mailbox's is.
      replyTo: enrollment.mailboxId ? null : sender.email,
      replyToProviderMessageId: await messageToAnswer(enrollment, send),
    });
    if (!enrollment.mailboxId) await sleep(RESEND_GAP_MS - (Date.now() - startedAt));
    if (outcome.status === "retry") {
      if (outcome.blocked === "account" && !enrollment.mailboxId) {
        await setIntegrationStatus(enrollment.workspaceId, "resend", "error", outcome.error);
      }
      return postpone(enrollment);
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
    return suppressed ? null : { reason, step: send.sequenceStep };
  });
  if (failure) {
    await notify({
      workspaceId: enrollment.workspaceId,
      userIds: [enrollment.enrolledBy],
      kind: "sync_problem",
      title: "Somebody in a sequence did not get their email",
      body: failure.reason,
      href: `/sequences/${enrollment.sequenceId}?tab=people&status=failed`,
      dedupeKey: `sequence-failed:${enrollment.id}:${failure.step}`,
    });
    return "nothing";
  }
  return "sent";
}

async function postpone(enrollment: Enrollment): Promise<"nothing"> {
  await db
    .update(sequenceEnrollments)
    .set({ nextRunAt: new Date(Date.now() + POSTPONE_MINUTES * 60_000) })
    .where(and(eq(sequenceEnrollments.id, enrollment.id), eq(sequenceEnrollments.status, "active")));
  return "nothing";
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
