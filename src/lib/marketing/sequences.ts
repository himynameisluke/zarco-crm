import "server-only";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, lte, or, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import {
  authUsers,
  contacts,
  emailSends,
  mailboxes,
  organizations,
  sequenceEnrollments,
  sequenceSteps,
  sequences,
  suppressions,
} from "@/lib/db/schema";
import { readyToSend } from "@/lib/email/outbound";
import { confirmSent, unconfirmed, UNSURE } from "@/lib/email/unconfirmed";
import { STALE_ERROR, unchangedSince } from "@/lib/forms";
import { notify } from "@/lib/notifications/notify";

import { sendCountColumns } from "./campaigns";
import { people, type SendCounts } from "./figures";
import { afterWorkingDays } from "./hours";
import { NEW_ADDRESS, saysSomethingElse, sequenceProblem } from "./steps";

export type Sequence = typeof sequences.$inferSelect;
export type SequenceStep = typeof sequenceSteps.$inferSelect;
export type Enrollment = typeof sequenceEnrollments.$inferSelect;
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Someone's place in a sequence is a number, `nextStep`, and so is the step an
// email belongs to. Anything that changes the order of the steps therefore
// moves those numbers with them, in the same transaction, under a lock on the
// sequence. The job takes the same lock first, so it never sees half a change.
//
// Lock order, everywhere: the sequence, then the enrolment.

export async function getSequence(workspaceId: string, id: string): Promise<Sequence | null> {
  const [row] = await db
    .select()
    .from(sequences)
    .where(and(eq(sequences.id, id), eq(sequences.workspaceId, workspaceId)))
    .limit(1);
  return row ?? null;
}

/** A page of sequences, each with its number of steps. */
export async function listSequences(
  workspaceId: string,
  { query, status, limit, offset }: { query: string; status?: Sequence["status"]; limit: number; offset: number },
) {
  const where = and(
    eq(sequences.workspaceId, workspaceId),
    status ? eq(sequences.status, status) : undefined,
    query
      ? sql`concat_ws(' ', ${sequences.name}, ${sequences.description}) ilike ${`%${query.replace(/[\\%_]/g, "\\$&")}%`}`
      : undefined,
  );
  const [rows, total] = await Promise.all([
    db
      .select({ sequence: sequences, steps: count(sequenceSteps.id) })
      .from(sequences)
      .leftJoin(sequenceSteps, eq(sequenceSteps.sequenceId, sequences.id))
      .where(where)
      .groupBy(sequences.id)
      .orderBy(desc(sequences.updatedAt))
      .limit(limit)
      .offset(offset),
    db.$count(sequences, where),
  ]);
  return { rows, total };
}

export function getSteps(reader: Pick<typeof db, "select">, sequenceId: string): Promise<SequenceStep[]> {
  return reader
    .select()
    .from(sequenceSteps)
    .where(eq(sequenceSteps.sequenceId, sequenceId))
    .orderBy(asc(sequenceSteps.position), asc(sequenceSteps.createdAt));
}

/** Runs a change to the steps with nobody else, and no job, touching the sequence. Null if it is not there. */
async function withSequence<T>(
  workspaceId: string,
  sequenceId: string,
  change: (tx: Tx, steps: SequenceStep[], sequence: Sequence) => Promise<T>,
): Promise<T | null> {
  return db.transaction(async (tx) => {
    const [sequence] = await tx
      .select()
      .from(sequences)
      .where(and(eq(sequences.id, sequenceId), eq(sequences.workspaceId, workspaceId)))
      .for("update");
    if (!sequence) return null;
    const result = await change(tx, await getSteps(tx, sequenceId), sequence);
    await tx.update(sequences).set({ updatedAt: new Date() }).where(eq(sequences.id, sequenceId));
    return result;
  });
}

const enrolledIn = (sequenceId: string) =>
  sql`${emailSends.enrollmentId} in (select ${sequenceEnrollments.id} from ${sequenceEnrollments} where ${sequenceEnrollments.sequenceId} = ${sequenceId})`;

/** Moves everything numbered after a place up or down by one. */
async function shiftAfter(tx: Tx, sequenceId: string, position: number, by: 1 | -1) {
  await tx
    .update(sequenceSteps)
    .set({ position: sql`${sequenceSteps.position} + ${by}` })
    .where(and(eq(sequenceSteps.sequenceId, sequenceId), gt(sequenceSteps.position, position)));
  await tx
    .update(emailSends)
    .set({ sequenceStep: sql`${emailSends.sequenceStep} + ${by}` })
    .where(and(enrolledIn(sequenceId), gt(emailSends.sequenceStep, position)));
}

/**
 * For whom a step still has to go out, by the person it goes out from: whose
 * mailbox it is, or who added them if it goes through Resend.
 */
export function sendersOfStep(reader: Pick<typeof db, "select">, sequenceId: string, position: number) {
  const sender = sql<string | null>`coalesce(${mailboxes.userId}, ${sequenceEnrollments.enrolledBy})`;
  return reader
    .select({ userId: sender, people: count() })
    .from(sequenceEnrollments)
    .leftJoin(mailboxes, eq(mailboxes.id, sequenceEnrollments.mailboxId))
    .where(
      and(
        eq(sequenceEnrollments.sequenceId, sequenceId),
        eq(sequenceEnrollments.status, "active"),
        lte(sequenceEnrollments.nextStep, position),
      ),
    )
    .groupBy(sender)
    .orderBy(desc(count()));
}

/** Tells the others an email will go out from that it is not what they saw when they added people. */
async function tellSenders(
  tx: Tx,
  sequence: Sequence,
  step: { id: string; position: number },
  { what, actorId }: { what: "added" | "changed"; actorId: string },
) {
  for (const { userId, people: n } of await sendersOfStep(tx, sequence.id, step.position)) {
    await notify(
      {
        workspaceId: sequence.workspaceId,
        userIds: [userId],
        exceptUserId: actorId,
        kind: "other",
        title: `An email that goes out from you was ${what}`,
        body: `Step ${step.position + 1} of ${sequence.name}, for ${people(n)} you added. Read it before it goes.`,
        href: `/sequences/${sequence.id}/steps/${step.id}`,
      },
      tx,
    );
  }
}

export type StepFields = Pick<SequenceStep, "kind" | "delayDays" | "subject" | "bodyHtml" | "taskTitle">;

/**
 * Adds a step so that it becomes number `position`. People already past that
 * place carry on from where they are. People about to get the step that was
 * there get the new one first.
 */
export async function addStep(
  workspaceId: string,
  sequenceId: string,
  position: number,
  fields: StepFields,
  actorId: string,
): Promise<{ error?: string }> {
  const result = await withSequence(workspaceId, sequenceId, async (tx, steps, sequence) => {
    const at = Math.min(Math.max(position, 0), steps.length);
    const problem = sequence.status === "draft" ? null : sequenceProblem(steps.toSpliced(at, 0, fields as SequenceStep));
    if (problem) return { error: problem };
    await shiftAfter(tx, sequenceId, at - 1, 1);
    await tx
      .update(sequenceEnrollments)
      .set({ nextStep: sql`${sequenceEnrollments.nextStep} + 1` })
      .where(and(eq(sequenceEnrollments.sequenceId, sequenceId), gt(sequenceEnrollments.nextStep, at)));
    const [step] = await tx
      .insert(sequenceSteps)
      .values({ workspaceId, sequenceId, position: at, ...fields })
      .returning({ id: sequenceSteps.id, position: sequenceSteps.position });
    if (fields.kind === "email") await tellSenders(tx, sequence, step, { what: "added", actorId });
    return {};
  });
  return result ?? { error: "That sequence is not there any more" };
}

/** Changes what a step says or how long it waits. People waiting for it keep the date they have. */
export async function updateStep(
  workspaceId: string,
  sequenceId: string,
  stepId: string,
  fields: Omit<StepFields, "kind">,
  version: string | undefined,
  actorId: string,
): Promise<{ error?: string }> {
  const gone = { error: "That step is not there any more" };
  const result = await withSequence(workspaceId, sequenceId, async (tx, steps, sequence) => {
    const before = steps.find((s) => s.id === stepId);
    if (!before) return gone;
    const changed = steps.map((s) => (s.id === stepId ? { ...s, ...fields } : s));
    const problem = sequence.status === "draft" ? null : sequenceProblem(changed);
    if (problem) return { error: problem };
    const rows = await tx
      .update(sequenceSteps)
      .set({ ...fields, updatedAt: new Date() })
      .where(and(eq(sequenceSteps.id, stepId), unchangedSince(sequenceSteps.updatedAt, version)))
      .returning({ id: sequenceSteps.id });
    if (rows.length === 0) return { error: STALE_ERROR };
    if (saysSomethingElse(before, fields)) await tellSenders(tx, sequence, before, { what: "changed", actorId });
    return {};
  });
  return result ?? gone;
}

/** Takes a step out. People waiting for it go on to the one after, on the same date. */
export async function deleteStep(
  workspaceId: string,
  sequenceId: string,
  stepId: string,
  actorId: string,
): Promise<{ error?: string }> {
  const result = await withSequence(workspaceId, sequenceId, async (tx, steps, sequence) => {
    const step = steps.find((s) => s.id === stepId);
    if (!step) return {};
    const problem = sequence.status === "draft" ? null : sequenceProblem(steps.filter((s) => s !== step));
    if (problem) return { error: `The sequence is running and could not go on without it. ${problem}` };
    const at = step.position;
    const theirs = and(enrolledIn(sequenceId), eq(emailSends.sequenceStep, at));
    await tx.delete(emailSends).where(and(theirs, readyToSend));
    await tx.update(emailSends).set({ sequenceStep: null }).where(theirs);
    await tx.delete(sequenceSteps).where(eq(sequenceSteps.id, stepId));
    await shiftAfter(tx, sequenceId, at, -1);
    await tx
      .update(sequenceEnrollments)
      .set({ nextStep: sql`${sequenceEnrollments.nextStep} - 1` })
      .where(and(eq(sequenceEnrollments.sequenceId, sequenceId), gt(sequenceEnrollments.nextStep, at)));
    // For some it was the last one left.
    await tx
      .update(sequenceEnrollments)
      .set({ status: "completed", nextRunAt: null, finishedAt: new Date() })
      .where(
        and(
          eq(sequenceEnrollments.sequenceId, sequenceId),
          eq(sequenceEnrollments.status, "active"),
          sql`${sequenceEnrollments.nextStep} >= ${steps.length - 1}`,
        ),
      );
    await audit(
      {
        workspaceId, actorId, via: "web", action: "sequence.step.delete", entityType: "sequence", entityId: sequenceId,
        summary: `Deleted step ${at + 1} of the sequence "${sequence.name}"`, before: step,
      },
      tx,
    );
    return {};
  });
  return result ?? {};
}

/**
 * Swaps a step with its neighbour. Only while nobody is part-way through: there
 * is no right answer for someone who has had the second step but not the first.
 */
export async function moveStep(
  workspaceId: string,
  sequenceId: string,
  stepId: string,
  by: 1 | -1,
): Promise<{ error?: string }> {
  const result = await withSequence(workspaceId, sequenceId, async (tx, steps, sequence) => {
    const from = steps.findIndex((s) => s.id === stepId);
    const to = from + by;
    if (from < 0 || to < 0 || to >= steps.length) return {};
    const active = await tx.$count(
      sequenceEnrollments,
      and(eq(sequenceEnrollments.sequenceId, sequenceId), eq(sequenceEnrollments.status, "active")),
    );
    if (active > 0) return { error: "People are part-way through, so the steps cannot change places." };
    const swapped = steps.with(from, steps[to]).with(to, steps[from]);
    const problem = sequence.status === "draft" ? null : sequenceProblem(swapped);
    if (problem) return { error: problem };
    await tx.update(sequenceSteps).set({ position: to }).where(eq(sequenceSteps.id, steps[from].id));
    await tx.update(sequenceSteps).set({ position: from }).where(eq(sequenceSteps.id, steps[to].id));
    await tx
      .update(emailSends)
      .set({ sequenceStep: sql`case ${emailSends.sequenceStep} when ${from}::int then ${to}::int else ${from}::int end` })
      .where(and(enrolledIn(sequenceId), inArray(emailSends.sequenceStep, [from, to])));
    return {};
  });
  return result ?? {};
}

export async function deleteSequence(workspaceId: string, sequence: Sequence, actorId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.delete(emailSends).where(and(enrolledIn(sequence.id), readyToSend));
    const rows = await tx
      .delete(sequences)
      .where(and(eq(sequences.id, sequence.id), eq(sequences.workspaceId, workspaceId)))
      .returning({ id: sequences.id });
    if (rows.length === 0) return false;
    await audit(
      {
        workspaceId, actorId, via: "web", action: "sequence.delete", entityType: "sequence", entityId: sequence.id,
        summary: `Deleted the sequence "${sequence.name}"`, before: sequence,
      },
      tx,
    );
    return true;
  });
}

// --- People ----------------------------------------------------------------

export type EnrollResult = {
  added: number;
  /** Left out, and why. */
  alreadyIn: number;
  beenBefore: number;
  noAddress: number;
  optedOut: number;
};

/**
 * Starts people on a sequence. Leaves out anyone who is in it, whose address
 * cannot be emailed, or (unless `again`) who has been through it before: adding
 * the same list twice should reach only the new people on it.
 */
export async function enrollContacts(args: {
  workspaceId: string;
  sequenceId: string;
  contactIds: string[];
  userId: string;
  mailboxId: string | null;
  again?: boolean;
}): Promise<EnrollResult | { error: string }> {
  const { workspaceId, sequenceId, userId, mailboxId, again } = args;
  const ids = [...new Set(args.contactIds)];
  return db.transaction(async (tx) => {
    const [sequence] = await tx
      .select()
      .from(sequences)
      .where(and(eq(sequences.id, sequenceId), eq(sequences.workspaceId, workspaceId)))
      .for("share");
    if (!sequence) return { error: "That sequence is not there any more" };
    if (sequence.status === "draft") return { error: "Start the sequence first, then add people to it" };
    const steps = await getSteps(tx, sequenceId);
    if (steps.length === 0) return { error: "The sequence has no steps yet" };
    const sendsEmail = steps.some((s) => s.kind === "email");

    const address = sql<string | null>`nullif(lower(trim(${contacts.email})), '')`;
    const [found, before] = await Promise.all([
      ids.length === 0
        ? []
        : tx
            .select({ id: contacts.id, address, suppressed: suppressions.reason })
            .from(contacts)
            .leftJoin(suppressions, and(eq(suppressions.workspaceId, contacts.workspaceId), eq(suppressions.email, address)))
            .where(and(eq(contacts.workspaceId, workspaceId), inArray(contacts.id, ids)))
            .orderBy(contacts.createdAt),
      tx
        .select({ contactId: sequenceEnrollments.contactId, status: sequenceEnrollments.status, address })
        .from(sequenceEnrollments)
        .innerJoin(contacts, eq(contacts.id, sequenceEnrollments.contactId))
        .where(eq(sequenceEnrollments.sequenceId, sequenceId)),
    ]);

    // By address as well as by contact: two records for one person should not both be written to.
    const keys = (row: { contactId: string; address: string | null }) => [row.contactId, row.address ?? row.contactId];
    const active = new Set(before.filter((b) => b.status === "active").flatMap(keys));
    const past = new Set(before.flatMap(keys));
    const result: EnrollResult = { added: 0, alreadyIn: 0, beenBefore: 0, noAddress: 0, optedOut: 0 };
    const chosen: string[] = [];
    for (const person of found) {
      const own = keys({ contactId: person.id, address: person.address });
      if (own.some((k) => active.has(k))) result.alreadyIn += 1;
      else if (!again && own.some((k) => past.has(k))) result.beenBefore += 1;
      else if (sendsEmail && !person.address?.includes("@")) result.noAddress += 1;
      else if (sendsEmail && person.suppressed) result.optedOut += 1;
      else {
        chosen.push(person.id);
        own.forEach((k) => active.add(k));
      }
    }

    const nextRunAt = afterWorkingDays(new Date(), steps[0].delayDays);
    for (let i = 0; i < chosen.length; i += 500) {
      const rows = await tx
        .insert(sequenceEnrollments)
        .values(
          chosen.slice(i, i + 500).map((contactId) => ({
            workspaceId, sequenceId, contactId, mailboxId, enrolledBy: userId, nextRunAt,
          })),
        )
        // Somebody else added them a moment ago.
        .onConflictDoNothing()
        .returning({ id: sequenceEnrollments.id });
      result.added += rows.length;
    }
    result.alreadyIn += chosen.length - result.added;
    return result;
  });
}

/** What happened, in words: "Added 12 people. Left out 3: 2 already in it, 1 opted out." */
export function describeEnrollment(r: EnrollResult): string {
  const left = [
    r.alreadyIn && `${r.alreadyIn} already in it`,
    r.beenBefore && `${r.beenBefore} who went through it before`,
    r.noAddress && `${r.noAddress} with no email address`,
    r.optedOut && `${r.optedOut} opted out or bounced`,
  ].filter(Boolean);
  const added = r.added === 0 ? "Nobody was added." : `Added ${r.added === 1 ? "1 person" : `${r.added} people`}.`;
  return left.length > 0 ? `${added} Left out: ${left.join(", ")}.` : added;
}

export async function stopEnrollment(workspaceId: string, enrollmentId: string): Promise<boolean> {
  const rows = await db
    .update(sequenceEnrollments)
    .set({ status: "stopped", stoppedReason: "stopped", nextRunAt: null, finishedAt: new Date() })
    .where(
      and(
        eq(sequenceEnrollments.id, enrollmentId),
        eq(sequenceEnrollments.workspaceId, workspaceId),
        eq(sequenceEnrollments.status, "active"),
      ),
    )
    .returning({ id: sequenceEnrollments.id });
  return rows.length > 0;
}

/**
 * Stops whatever a contact is going through because their address is another
 * one now, until a person says to carry on. Also what waits to hear whether its
 * last email went, as that carries on by itself. Returns the sequences by name.
 */
export async function stopForNewAddress(tx: Tx, workspaceId: string, contactId: string): Promise<string[]> {
  const stopped = tx.$with("stopped").as(
    tx
      .update(sequenceEnrollments)
      .set({ status: "stopped", stoppedReason: NEW_ADDRESS, nextRunAt: null, finishedAt: new Date() })
      .where(
        and(
          eq(sequenceEnrollments.workspaceId, workspaceId),
          eq(sequenceEnrollments.contactId, contactId),
          or(eq(sequenceEnrollments.status, "active"), eq(sequenceEnrollments.stoppedReason, UNSURE)),
        ),
      )
      .returning({ sequenceId: sequenceEnrollments.sequenceId }),
  );
  const rows = await tx
    .with(stopped)
    .select({ name: sequences.name })
    .from(stopped)
    .innerJoin(sequences, eq(sequences.id, stopped.sequenceId))
    .orderBy(asc(sequences.name));
  return rows.map((r) => r.name);
}

/** Carries on from the same step: after a stop by hand, or when a person has looked into what went wrong. */
export async function resumeEnrollment(workspaceId: string, enrollmentId: string): Promise<boolean> {
  return db
    .transaction(async (tx) => {
      const [row] = await tx
        .update(sequenceEnrollments)
        .set({ status: "active", stoppedReason: null, finishedAt: null, nextRunAt: afterWorkingDays(new Date(), 0) })
        .where(
          and(
            eq(sequenceEnrollments.id, enrollmentId),
            eq(sequenceEnrollments.workspaceId, workspaceId),
            or(eq(sequenceEnrollments.status, "failed"), inArray(sequenceEnrollments.stoppedReason, ["stopped", NEW_ADDRESS])),
          ),
        )
        .returning({ id: sequenceEnrollments.id, nextStep: sequenceEnrollments.nextStep });
      if (!row) return false;
      // The failed email is what tells the job not to send this step. Let go of it.
      await tx
        .update(emailSends)
        .set({ sequenceStep: null })
        .where(
          and(
            eq(emailSends.enrollmentId, row.id),
            eq(emailSends.sequenceStep, row.nextStep),
            eq(emailSends.status, "failed"),
          ),
        );
      return true;
    })
    .catch((error: unknown) => {
      // They have been added again meanwhile, and nobody is in a sequence twice.
      if (isUniqueViolation(error)) return false;
      throw error;
    });
}

/**
 * What somebody found when they looked whether an unconfirmed email went. If it
 * did, the sequence goes on with the next step. If not, that email is sent again.
 */
export async function answerUnsure(workspaceId: string, enrollmentId: string, didGo: boolean): Promise<boolean> {
  return db
    .transaction(async (tx) => {
      const isThis = and(
        eq(sequenceEnrollments.id, enrollmentId),
        eq(sequenceEnrollments.workspaceId, workspaceId),
        eq(sequenceEnrollments.status, "stopped"),
        eq(sequenceEnrollments.stoppedReason, UNSURE),
      );
      const [row] = await tx.select({ id: sequenceEnrollments.id }).from(sequenceEnrollments).where(isThis).for("update");
      if (!row) return false;
      const inDoubt = await tx
        .select({ id: emailSends.id })
        .from(emailSends)
        .where(and(eq(emailSends.enrollmentId, enrollmentId), unconfirmed));
      for (const { id } of inDoubt) {
        if (didGo) await confirmSent(tx, id);
        else {
          await tx
            .update(emailSends)
            .set({ status: "failed", sentAt: null, sequenceStep: null, failureReason: "Somebody looked, and it had not gone" })
            .where(eq(emailSends.id, id));
        }
      }
      // Confirming an email does this too, but there may have been none left to confirm.
      await tx
        .update(sequenceEnrollments)
        .set({ status: "active", stoppedReason: null, finishedAt: null, nextRunAt: afterWorkingDays(new Date(), 0) })
        .where(isThis);
      return true;
    })
    .catch((error: unknown) => {
      // They have been added again meanwhile, and nobody is in a sequence twice.
      if (isUniqueViolation(error)) return false;
      throw error;
    });
}

function isUniqueViolation(error: unknown): boolean {
  const code = (e: unknown) => (e && typeof e === "object" && "code" in e ? e.code : undefined);
  return code(error) === "23505" || code((error as { cause?: unknown })?.cause) === "23505";
}

// --- Figures ---------------------------------------------------------------

export type SequenceTotals = { total: number; active: number; replied: number; completed: number; stopped: number; failed: number };

const ofStatus = (status: Enrollment["status"]) =>
  sql<number>`(count(*) filter (where ${sequenceEnrollments.status} = ${status}))::int`;

export async function sequenceTotals(workspaceId: string): Promise<Map<string, SequenceTotals>> {
  const rows = await db
    .select({
      id: sequenceEnrollments.sequenceId,
      total: count(),
      active: ofStatus("active"),
      replied: ofStatus("replied"),
      completed: ofStatus("completed"),
      stopped: ofStatus("stopped"),
      failed: ofStatus("failed"),
    })
    .from(sequenceEnrollments)
    .where(eq(sequenceEnrollments.workspaceId, workspaceId))
    .groupBy(sequenceEnrollments.sequenceId);
  return new Map(rows.map(({ id, ...totals }) => [id, totals]));
}

/** For each step: what became of its emails, and how many people are waiting for it. */
export async function stepFigures(sequenceId: string) {
  const [sent, waiting] = await Promise.all([
    db
      .select({ step: emailSends.sequenceStep, ...sendCountColumns })
      .from(emailSends)
      .innerJoin(sequenceEnrollments, eq(sequenceEnrollments.id, emailSends.enrollmentId))
      .where(and(eq(sequenceEnrollments.sequenceId, sequenceId), isNotNull(emailSends.sequenceStep)))
      .groupBy(emailSends.sequenceStep),
    db
      .select({ step: sequenceEnrollments.nextStep, people: count() })
      .from(sequenceEnrollments)
      .where(and(eq(sequenceEnrollments.sequenceId, sequenceId), eq(sequenceEnrollments.status, "active")))
      .groupBy(sequenceEnrollments.nextStep),
  ]);
  return {
    sends: new Map(sent.map(({ step, ...counts }) => [step as number, counts as SendCounts])),
    waiting: new Map(waiting.map((w) => [w.step, w.people])),
  };
}

/** What decides whether steps can go from a mailbox. See waiting.ts. */
const mailboxState = {
  email: mailboxes.email,
  status: mailboxes.status,
  lastError: mailboxes.lastError,
  lastSyncedAt: mailboxes.lastSyncedAt,
};

export async function listEnrollments(
  sequenceId: string,
  { status, limit, offset }: { status?: Enrollment["status"]; limit: number; offset: number },
) {
  const where = and(
    eq(sequenceEnrollments.sequenceId, sequenceId),
    status ? eq(sequenceEnrollments.status, status) : undefined,
  );
  const [rows, total] = await Promise.all([
    db
      .select({
        enrollment: sequenceEnrollments,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        company: organizations.name,
        enrolledByEmail: authUsers.email,
        mailbox: mailboxState,
      })
      .from(sequenceEnrollments)
      .innerJoin(contacts, eq(contacts.id, sequenceEnrollments.contactId))
      .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
      .leftJoin(authUsers, eq(authUsers.id, sequenceEnrollments.enrolledBy))
      .leftJoin(mailboxes, eq(mailboxes.id, sequenceEnrollments.mailboxId))
      .where(where)
      .orderBy(
        // Those who need somebody to do something come first.
        sql`(${sequenceEnrollments.status} = 'failed' or ${sequenceEnrollments.stoppedReason} is not distinct from ${UNSURE}) desc`,
        sql`${sequenceEnrollments.nextRunAt} asc nulls last`,
        desc(sequenceEnrollments.createdAt),
        sequenceEnrollments.id,
      )
      .limit(limit)
      .offset(offset),
    db.$count(sequenceEnrollments, where),
  ]);
  return { rows, total };
}

/** What the people in a sequence get their email from, with how many there are for each. `mailbox` is null for Resend. */
export async function sendersInUse(sequenceId: string) {
  return db
    .select({ mailbox: mailboxState, people: count() })
    .from(sequenceEnrollments)
    .leftJoin(mailboxes, eq(mailboxes.id, sequenceEnrollments.mailboxId))
    .where(and(eq(sequenceEnrollments.sequenceId, sequenceId), eq(sequenceEnrollments.status, "active")))
    .groupBy(mailboxes.id)
    .orderBy(mailboxes.email);
}
