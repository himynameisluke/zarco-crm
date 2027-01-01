import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";

import { subjectHref } from "@/lib/crm/subjects";
import { db } from "@/lib/db";
import { activities, contacts, deals, mailboxes, organizations, type EmailAddress } from "@/lib/db/schema";
import type { GraphClient } from "@/lib/microsoft/graph";

import type { Us } from "./matching";
import { describeMeeting, EVENT_FIELDS, eventPeople, readMeeting, type GraphEvent, type Meeting } from "./meetings";
import { isPrivate } from "./private";
import { holdPrivateList, privateList } from "./private-list";
import { readSyncState, type SyncState } from "./sync-state";
import { loadDirectory, onlyOpenDeal } from "./threads";

// Meetings with customers: the next ones for the home page, and past ones on
// the timeline once they are over. This reads the calendar view afresh each
// time and not as a delta: a calendar delta covers one fixed window, and cannot
// leave out the body of every private appointment in it.

type Mailbox = typeof mailboxes.$inferSelect;
const DAY = 86_400_000;
const LOOK_BACK_DAYS = 90;
const LOOK_AHEAD_DAYS = 30;
const MAX_PAGES = 20;

/** Logs meetings that have ended, and returns what to remember: the next ones, and how far the log goes. */
export async function syncCalendar(mailbox: Mailbox, graph: GraphClient, us: Us): Promise<Partial<SyncState>> {
  const now = Date.now();
  const loggedTo = readSyncState(mailbox.syncState).calendarLoggedTo;
  // A day of overlap catches a meeting that was added or moved after the event.
  const from = loggedTo ? Date.parse(loggedTo) - DAY : now - LOOK_BACK_DAYS * DAY;
  const kept = await privateList(mailbox.id);
  const events = (await readEvents(graph, new Date(from), new Date(now + LOOK_AHEAD_DAYS * DAY))).filter(
    (e) => !eventPeople(e).some((p) => isPrivate(kept, p.email)),
  );
  const directory = await loadDirectory(mailbox.workspaceId, events.flatMap(eventPeople).map((p) => p.email));
  const meetings = events.flatMap((e) => readMeeting(e, us, directory) ?? []);
  for (const meeting of meetings.filter((m) => Date.parse(m.endsAt) <= now)) await logMeeting(mailbox, meeting);
  return {
    calendarLoggedTo: new Date(now).toISOString(),
    upcoming: meetings
      .filter((m) => Date.parse(m.endsAt) > now)
      .slice(0, 100)
      .map(({ contactIds: _, ...meeting }) => meeting),
  };
}

async function readEvents(graph: GraphClient, from: Date, to: Date): Promise<GraphEvent[]> {
  type Page = { value: GraphEvent[]; "@odata.nextLink"?: string };
  const prefer = ['outlook.timezone="UTC"'];
  const events: GraphEvent[] = [];
  let page = await graph.get<Page>("/me/calendarView", {
    prefer,
    query: {
      startDateTime: from.toISOString(),
      endDateTime: to.toISOString(),
      $select: EVENT_FIELDS,
      $orderby: "start/dateTime",
      $top: "100",
    },
  });
  events.push(...page.value);
  for (let n = 1; page["@odata.nextLink"] && n < MAX_PAGES; n++) {
    page = await graph.get<Page>(page["@odata.nextLink"], { prefer });
    events.push(...page.value);
  }
  return events;
}

async function logMeeting(mailbox: Mailbox, meeting: Meeting) {
  const { workspaceId } = mailbox;
  const subjectId = meeting.contactId ?? meeting.organizationId;
  if (!subjectId) return;
  const dealId = await onlyOpenDeal(workspaceId, meeting);
  await db.transaction(async (tx) => {
    const kept = await holdPrivateList(mailbox.id, tx);
    if (meeting.attendees.some((a) => isPrivate(kept, a.email))) return;
    const logged = await tx
      .insert(activities)
      .values({
        workspaceId,
        type: "meeting",
        source: "calendar_sync",
        subjectType: meeting.contactId ? "contact" : "organization",
        subjectId,
        subject: meeting.title,
        body: describeMeeting(meeting),
        metadata: { attendees: meeting.attendees, endsAt: meeting.endsAt },
        occurredAt: new Date(meeting.startsAt),
        createdBy: mailbox.userId,
        // The same for every colleague who was in it, so it is logged once.
        externalId: `graph-event:${meeting.id}`,
      })
      .onConflictDoNothing()
      .returning({ id: activities.id });
    if (logged.length === 0) return;
    const later = (column: unknown) => sql`greatest(${column}, ${meeting.startsAt}::timestamptz)`;
    if (meeting.contactIds.length > 0) {
      await tx
        .update(contacts)
        .set({ lastContactedAt: later(contacts.lastContactedAt) })
        .where(and(eq(contacts.workspaceId, workspaceId), inArray(contacts.id, meeting.contactIds)));
    }
    if (meeting.organizationId) {
      await tx
        .update(organizations)
        .set({ lastContactedAt: later(organizations.lastContactedAt) })
        .where(and(eq(organizations.workspaceId, workspaceId), eq(organizations.id, meeting.organizationId)));
    }
    if (dealId) {
      await tx
        .update(deals)
        .set({ lastActivityAt: later(deals.lastActivityAt) })
        .where(and(eq(deals.workspaceId, workspaceId), eq(deals.id, dealId)));
    }
  });
}

export type UpcomingMeeting = {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  /** The people from outside. */
  attendees: EmailAddress[];
  contactId: string | null;
  /** The contact's page, or their company's. */
  href: string;
  /** Opens the online meeting, if there is one. */
  joinUrl: string | null;
};

/** Meetings with customers that are on now or coming up in the next 30 days, soonest first. */
export async function getUpcomingMeetings(workspaceId: string, userId?: string): Promise<UpcomingMeeting[]> {
  const boxes = await db
    .select({ syncState: mailboxes.syncState, kept: mailboxes.privateAddresses })
    .from(mailboxes)
    .where(
      and(
        eq(mailboxes.workspaceId, workspaceId),
        userId ? eq(mailboxes.userId, userId) : undefined,
        eq(mailboxes.syncCalendar, true),
        inArray(mailboxes.status, ["active", "needs_reconnect"]),
      ),
    );
  const now = Date.now();
  const all = boxes
    .flatMap((b) => readSyncState(b.syncState).upcoming.filter((m) => !m.attendees.some((a) => isPrivate(b.kept, a.email))))
    .filter((m) => Date.parse(m.endsAt) > now);
  // Two of us in the same meeting is still one meeting.
  const meetings = [...new Map(all.map((m) => [`${m.id} ${m.startsAt}`, m])).values()].sort((a, b) =>
    a.startsAt.localeCompare(b.startsAt),
  );
  const ids = (key: "contactId" | "organizationId") => [...new Set(meetings.flatMap((m) => m[key] ?? []))];
  const existing = async (table: typeof contacts | typeof organizations, wanted: string[]) =>
    wanted.length === 0
      ? []
      : db.select({ id: table.id }).from(table).where(and(eq(table.workspaceId, workspaceId), inArray(table.id, wanted)));
  const [people, companies] = await Promise.all([
    existing(contacts, ids("contactId")),
    existing(organizations, ids("organizationId")),
  ]);
  // A record can have been deleted since the calendar was read.
  const there = new Set([...people, ...companies].map((r) => r.id));
  return meetings.flatMap((m) => {
    const contactId = m.contactId && there.has(m.contactId) ? m.contactId : null;
    const organizationId = m.organizationId && there.has(m.organizationId) ? m.organizationId : null;
    if (!contactId && !organizationId) return [];
    return [
      {
        // Every occurrence of a repeating meeting has the same id.
        id: `${m.id} ${m.startsAt}`,
        title: m.title,
        startsAt: new Date(m.startsAt),
        endsAt: new Date(m.endsAt),
        attendees: m.attendees,
        contactId,
        href: contactId
          ? subjectHref({ type: "contact", id: contactId })
          : subjectHref({ type: "organization", id: organizationId as string }),
        joinUrl: m.joinUrl,
      },
    ];
  });
}
