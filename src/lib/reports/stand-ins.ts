import "server-only";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { mailboxes, type EmailAddress } from "@/lib/db/schema";

export type UpcomingMeeting = {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  attendees: EmailAddress[];
  contactId: string | null;
  href: string;
  joinUrl: string | null;
};

export async function getUpcomingMeetings(workspaceId: string, userId?: string): Promise<UpcomingMeeting[]> {
  const boxes = await db
    .select({ state: mailboxes.syncState })
    .from(mailboxes)
    .where(and(eq(mailboxes.workspaceId, workspaceId), userId ? eq(mailboxes.userId, userId) : undefined));
  const meetings = boxes.flatMap(
    (b) => (b.state.upcoming ?? []) as (Omit<UpcomingMeeting, "startsAt" | "endsAt"> & Record<"startsAt" | "endsAt", string>)[],
  );
  return meetings
    .map((m) => ({ ...m, startsAt: new Date(m.startsAt), endsAt: new Date(m.endsAt), href: `/contacts/${m.contactId}` }))
    .filter((m) => m.endsAt.getTime() > Date.now())
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}
