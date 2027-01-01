import "server-only";
import { and, eq } from "drizzle-orm";

import { CONTRACT_BILLING_PERIODS, PERIODS_PER_YEAR } from "@/app/(app)/renewals/schema";
import { businessDateString } from "@/lib/dates/business";
import { addDays, startOfQuarter } from "@/lib/dates/calendar";
import { db } from "@/lib/db";
import { contracts, mailboxes, type EmailAddress } from "@/lib/db/schema";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

// Two functions that other parts of the app provide, with the same names and
// shapes: getRecurringRevenue belongs to lib/reports/recurring.ts, and
// getUpcomingMeetings to lib/email/calendar.ts. Import those and delete this
// file once they are here.

export type RecurringRevenue = {
  mrrPence: number;
  arrPence: number;
  activeCount: number;
  endingSoon: number;
  renewedThisQuarter: number;
  lapsedThisQuarter: number;
};

export async function getRecurringRevenue(workspaceId: string): Promise<RecurringRevenue> {
  const [rows, settings] = await Promise.all([
    db
      .select()
      .from(contracts)
      .where(and(eq(contracts.workspaceId, workspaceId), eq(contracts.currency, "GBP"))),
    getWorkspaceSettings(workspaceId),
  ]);
  const today = businessDateString();
  const quarter = startOfQuarter(today);
  const recurring = CONTRACT_BILLING_PERIODS.filter((p) => p !== "one_off");
  const active = rows.filter((c) => c.status === "active" && recurring.includes(c.billingPeriod as never));
  const arrPence = active.reduce((sum, c) => sum + (c.valuePence ?? 0) * PERIODS_PER_YEAR[c.billingPeriod], 0);
  const changed = (status: string) =>
    rows.filter((c) => c.status === status && businessDateString(c.statusChangedAt) >= quarter).length;
  return {
    arrPence,
    mrrPence: Math.round(arrPence / 12),
    activeCount: active.length,
    endingSoon: active.filter((c) => c.endDate <= addDays(today, settings.renewalNoticeDays)).length,
    renewedThisQuarter: changed("renewed"),
    lapsedThisQuarter: changed("lapsed"),
  };
}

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
