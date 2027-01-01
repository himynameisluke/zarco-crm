import "server-only";
import { and, eq, inArray, sql, type AnyColumn, type SQL } from "drizzle-orm";

import { audit } from "@/lib/audit";
import type { SubjectRef } from "@/lib/crm/subjects";
import { db } from "@/lib/db";
import { activities, contacts, deals, emailMessages, emailThreads, organizations } from "@/lib/db/schema";
import { cleanAddress } from "@/lib/email/addresses";
import { withAddress } from "@/lib/email/threads";

// Notes, calls, meetings and emails that somebody writes down, on the website
// or through an assistant, and the "last contacted" dates that go with them.

type Who = { workspaceId: string; userId: string };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Activity = typeof activities.$inferSelect;

export type LoggedActivity = {
  subject: SubjectRef;
  type: "note" | "call" | "meeting" | "email";
  title: string;
  body: string | null;
  at: Date;
};

/** A note is not contact. These are. */
const CONTACT = ["call", "meeting", "email"] as const;
const isContact = (type: Activity["type"]) => CONTACT.some((t) => t === type);

/** What has not happened yet is a task. A minute's grace is for clocks that disagree. */
export const isInFuture = (at: Date) => at.getTime() > Date.now() + 60_000;

/** Saves it and moves the dates forward. The caller has checked that the record is in the workspace. */
export async function logActivity(
  { workspaceId, userId }: Who,
  { subject, type, title, body, at }: LoggedActivity,
  source: "manual" | "mcp",
): Promise<Activity> {
  // Writing up last week's call does not undo today's. greatest() skips nulls.
  const latest = (column: AnyColumn) => sql`greatest(${column}, ${at.toISOString()}::timestamptz)`;
  return db.transaction(async (tx) => {
    const [saved] = await tx
      .insert(activities)
      .values({
        workspaceId,
        type,
        source,
        subjectType: subject.type,
        subjectId: subject.id,
        subject: title,
        body,
        occurredAt: at,
        createdBy: userId,
      })
      .returning();
    if (subject.type === "deal") {
      await tx
        .update(deals)
        .set({ lastActivityAt: latest(deals.lastActivityAt) })
        .where(and(eq(deals.id, subject.id), eq(deals.workspaceId, workspaceId)));
    }
    if (!isContact(type)) return saved;
    if (subject.type === "contact") {
      await tx
        .update(contacts)
        .set({ lastContactedAt: latest(contacts.lastContactedAt) })
        .where(and(eq(contacts.id, subject.id), eq(contacts.workspaceId, workspaceId)));
    }
    const organizationId = await companyOf(tx, workspaceId, subject);
    if (organizationId) {
      await tx
        .update(organizations)
        .set({ lastContactedAt: latest(organizations.lastContactedAt) })
        .where(and(eq(organizations.id, organizationId), eq(organizations.workspaceId, workspaceId)));
    }
    return saved;
  });
}

/** The company that contact with a record counts for too. */
async function companyOf(tx: Tx, workspaceId: string, { type, id }: SubjectRef): Promise<string | null> {
  if (type === "organization") return id;
  if (type === "project") return null;
  const table = type === "contact" ? contacts : deals;
  const [row] = await tx
    .select({ organizationId: table.organizationId })
    .from(table)
    .where(and(eq(table.id, id), eq(table.workspaceId, workspaceId)));
  return row?.organizationId ?? null;
}

/** Deletes something typed in by hand, and gives back what it was about. Null if there is no such thing. */
export async function deleteLogged({ workspaceId, userId }: Who, id: string): Promise<SubjectRef | null> {
  return db.transaction(async (tx) => {
    const [gone] = await tx
      .delete(activities)
      .where(and(eq(activities.id, id), eq(activities.workspaceId, workspaceId), eq(activities.source, "manual")))
      .returning();
    if (!gone) return null;
    await audit(
      {
        workspaceId,
        actorId: userId,
        via: "web",
        action: "activity.deleted",
        entityType: gone.subjectType,
        entityId: gone.subjectId,
        summary: `Deleted the ${gone.type} "${gone.subject ?? ""}"`,
        before: gone,
      },
      tx,
    );
    const subject = { type: gone.subjectType, id: gone.subjectId } as SubjectRef;
    await stepBack(tx, workspaceId, subject, gone);
    return subject;
  });
}

/** Puts the dates back to the latest of what is left, where the one that has gone is what they were. */
async function stepBack(tx: Tx, workspaceId: string, subject: SubjectRef, gone: Activity) {
  const wasIt = (column: AnyColumn) => sql`date_trunc('milliseconds', ${column}) = ${gone.occurredAt.toISOString()}::timestamptz`;
  const latestActivity = (about: SQL | undefined, contactOnly = true) => sql`(
    select max(${activities.occurredAt}) from ${activities}
    where ${and(
      eq(activities.workspaceId, workspaceId),
      about,
      contactOnly ? inArray(activities.type, [...CONTACT]) : undefined,
      sql`${activities.occurredAt} <= now()`,
    )})`;
  const on = (type: Activity["subjectType"], ids: SQL) => and(eq(activities.subjectType, type), sql`${activities.subjectId} in ${ids}`);

  if (subject.type === "deal") {
    await tx
      .update(deals)
      .set({
        lastActivityAt: sql`greatest(${latestActivity(on("deal", sql`(${subject.id}::uuid)`), false)},
          (select max(${emailThreads.lastMessageAt}) from ${emailThreads} where ${emailThreads.dealId} = ${subject.id}))`,
      })
      .where(and(eq(deals.id, subject.id), eq(deals.workspaceId, workspaceId), wasIt(deals.lastActivityAt)));
  }
  if (!isContact(gone.type)) return;
  if (subject.type === "contact") {
    const mine = and(eq(contacts.id, subject.id), eq(contacts.workspaceId, workspaceId));
    const [contact] = await tx.select({ email: contacts.email }).from(contacts).where(mine);
    const email = contact?.email ? cleanAddress(contact.email) : null;
    // Mail and meetings with several people are logged on one of them, and count for all.
    const withOthers = email
      ? sql`, (select max(${emailMessages.sentAt}) from ${emailMessages}
            where ${emailMessages.workspaceId} = ${workspaceId} and ${withAddress(email)}),
          ${latestActivity(
            and(
              eq(activities.source, "calendar_sync"),
              sql`${activities.metadata} -> 'attendees' @> ${JSON.stringify([{ email }])}::jsonb`,
            ),
          )}`
      : sql``;
    await tx
      .update(contacts)
      .set({ lastContactedAt: sql`greatest(${latestActivity(on("contact", sql`(${subject.id}::uuid)`))}${withOthers})` })
      .where(and(mine, wasIt(contacts.lastContactedAt)));
  }
  const organizationId = await companyOf(tx, workspaceId, subject);
  if (!organizationId) return;
  await tx
    .update(organizations)
    .set({
      lastContactedAt: sql`greatest(
        ${latestActivity(on("organization", sql`(${organizationId}::uuid)`))},
        ${latestActivity(on("deal", sql`(select id from deals where organization_id = ${organizationId})`))},
        (select max(${contacts.lastContactedAt}) from ${contacts} where ${contacts.organizationId} = ${organizationId}),
        (select max(${emailThreads.lastMessageAt}) from ${emailThreads} where ${emailThreads.organizationId} = ${organizationId}))`,
    })
    .where(
      and(eq(organizations.id, organizationId), eq(organizations.workspaceId, workspaceId), wasIt(organizations.lastContactedAt)),
    );
}
