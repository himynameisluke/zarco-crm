import type { NotificationKind } from "@/lib/db/schema";

// Things a background job noticed, turned into what each person is told. Pure:
// tell.ts does the writing.

export type JobEvent = {
  /** Identifies what happened, so that it is told once however often the job runs. */
  key: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string;
  /** The company whose timeline it goes on. */
  organizationId: string | null;
  /** Who it is for. Null or somebody who has left: everyone. */
  ownerId: string | null;
  /** Details for the timeline entry. */
  metadata?: Record<string, unknown>;
  /** For news that belongs in only one of them. Left out: the bell and the company's timeline. */
  only?: "bell" | "timeline";
};

export type Message = Pick<JobEvent, "key" | "kind" | "title" | "body" | "href">;

/** More than this at once for one person, and they get one message about all of them. */
const MOST_AT_ONCE = 8;

/** One person's copy of one event, as a key. */
export const toldKey = (userId: string, eventKey: string) => `${userId} ${eventKey}`;

export type Delivery = {
  userId: string;
  /** New in the bell. */
  messages: Message[];
  /** Too many to announce one by one. They go in the list as already read, under the one message about them. */
  quiet: Message[];
};

/**
 * What to put in each person's bell. Anything already told to them is left out
 * first, so one bad night at the other end makes one message, once.
 */
export function deliveriesFor(
  events: JobEvent[],
  memberIds: string[],
  told: ReadonlySet<string>,
  summary: { title: (count: number) => string; href: string; key: string },
): Delivery[] {
  const members = new Set(memberIds);
  return memberIds.flatMap((userId): Delivery[] => {
    const mine = events.filter(
      (e) =>
        e.only !== "timeline" &&
        (!e.ownerId || !members.has(e.ownerId) || e.ownerId === userId) &&
        !told.has(toldKey(userId, e.key)),
    );
    if (mine.length === 0) return [];
    if (mine.length <= MOST_AT_ONCE) return [{ userId, messages: mine, quiet: [] }];
    const body = `${mine.slice(0, 3).map((e) => e.title).join(". ")}, and ${mine.length - 3} more.`;
    const message = { key: summary.key, kind: mine[0].kind, title: summary.title(mine.length), body, href: summary.href };
    return [{ userId, messages: [message], quiet: mine }];
  });
}
