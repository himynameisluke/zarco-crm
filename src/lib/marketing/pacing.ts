import "server-only";
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailSends } from "@/lib/db/schema";

// How fast bulk email goes out. Resend allows ten requests a second for the
// whole account, so we take about half. A Microsoft 365 mailbox is another
// matter: one that sends hundreds of emails in a burst is taken for a hijacked
// one and blocked, and then ordinary email to customers stops as well.

export const RESEND_GAP_MS = 180;
export const MAILBOX_GAP_MS = 10_000;
export const MAILBOX_DAILY_LIMIT = 200;

export const MAILBOX_LIMITS = `At most ${MAILBOX_DAILY_LIMIT} a day, one every ${MAILBOX_GAP_MS / 1000} seconds. Microsoft blocks mailboxes that send faster, and your everyday email would stop too.`;

/** How long this mailbox has to wait before its next bulk email, or null if it has done enough for today. */
export async function mailboxWait(mailboxId: string, now: Date = new Date()): Promise<number | null> {
  const [use] = await db
    .select({
      today: sql<number>`count(*)::int`,
      sinceLastMs: sql<number | null>`(extract(epoch from ${now.toISOString()}::timestamptz - max(${emailSends.sentAt})) * 1000)::float8`,
    })
    .from(emailSends)
    .where(
      and(
        eq(emailSends.mailboxId, mailboxId),
        ne(emailSends.kind, "direct"),
        isNotNull(emailSends.sentAt),
        sql`${emailSends.sentAt} > ${new Date(now.getTime() - 86_400_000).toISOString()}::timestamptz`,
      ),
    );
  if (use.today >= MAILBOX_DAILY_LIMIT) return null;
  return use.sinceLastMs === null ? 0 : Math.max(0, MAILBOX_GAP_MS - use.sinceLastMs);
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));
