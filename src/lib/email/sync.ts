import "server-only";
import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { mailboxes, suggestedContacts, workspaceMembers } from "@/lib/db/schema";
import type { Job } from "@/lib/jobs/types";
import { GraphClient, GraphError } from "@/lib/microsoft/graph";
import { ENVELOPE_FIELDS, readEnvelope, type GraphMessage } from "@/lib/microsoft/message";
import { TokenError } from "@/lib/microsoft/oauth";
import { MailboxUnavailable } from "@/lib/microsoft/tokens";

import { syncCalendar } from "./calendar";
import { ingest, inParallel, type Stranger } from "./ingest";
import type { Us } from "./matching";
import { isPrivate } from "./private";
import { holdPrivateList } from "./private-list";
import { readSyncState, type Folder, type SyncState } from "./sync-state";
import { loadUs, markReadFromOutlook, removeMessages } from "./threads";

// Keeps the CRM's copy of each mailbox up to date, by asking Microsoft only for
// what has changed since last time ("delta"). Progress is saved after every
// page, so a run that is cut off carries on from there, and a page that is done
// twice changes nothing the second time.

type Mailbox = typeof mailboxes.$inferSelect;
type Page = { value: GraphMessage[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };

const FOLDERS: Folder[] = ["inbox", "sentitems"];
const FIRST_SYNC_DAYS = 90;
const PAGE_SIZE = 50;
const LOCK_SECONDS = 120;

export type SyncOutcome = {
  mailboxId: string;
  status: "ok" | "unfinished" | "busy" | "failed";
  stored: number;
  error?: string;
};

/** Changes to sync_state, merged so that no run writes back an old copy of the rest. */
async function saveState(mailboxId: string, changes: Partial<Record<keyof SyncState, unknown>>, tx: Pick<typeof db, "update"> = db) {
  await tx
    .update(mailboxes)
    .set({ syncState: sql`${mailboxes.syncState} || ${JSON.stringify(changes)}::jsonb` })
    .where(eq(mailboxes.id, mailboxId));
}

const inSeconds = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

/** Takes the mailbox for this run, or null if another run has it or Microsoft asked us to wait. */
async function claim(mailboxId: string): Promise<Mailbox | null> {
  const passed = (key: string) =>
    sql`coalesce((${mailboxes.syncState} ->> ${sql.raw(`'${key}'`)})::timestamptz, '-infinity') < now()`;
  const [box] = await db
    .update(mailboxes)
    .set({ syncState: sql`${mailboxes.syncState} || ${JSON.stringify({ lockedUntil: inSeconds(LOCK_SECONDS) })}::jsonb` })
    .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.status, "active"), passed("lockedUntil"), passed("notBefore")))
    .returning();
  return box ?? null;
}

/** Brings one mailbox up to date, or as far as the time allows. Never throws: the outcome says what happened. */
export async function syncMailbox(mailboxId: string, deadline: number): Promise<SyncOutcome> {
  const mailbox = await claim(mailboxId);
  if (!mailbox) return { mailboxId, status: "busy", stored: 0 };
  const progress = { stored: 0 };
  try {
    const graph = new GraphClient(mailbox.id, deadline);
    const us = await loadUs(mailbox.workspaceId);
    let finished = true;
    for (const folder of FOLDERS) {
      finished = (await syncFolder(mailbox, folder, graph, us, deadline, progress)) && finished;
    }
    if (finished && mailbox.syncCalendar) {
      await saveState(mailbox.id, await syncCalendar(mailbox, graph, us));
    }
    await db
      .update(mailboxes)
      .set({ lastError: null, ...(finished ? { lastSyncedAt: new Date() } : {}) })
      .where(eq(mailboxes.id, mailbox.id));
    return { mailboxId, status: finished ? "ok" : "unfinished", stored: progress.stored };
  } catch (error) {
    return { mailboxId, status: "failed", stored: progress.stored, error: await noteFailure(mailbox, error) };
  } finally {
    await saveState(mailbox.id, { lockedUntil: null });
  }
}

/** Puts the reason on the mailbox, in words its owner can use. Being asked to slow down is not a failure worth showing. */
async function noteFailure(mailbox: Mailbox, error: unknown): Promise<string> {
  const known = error instanceof GraphError || error instanceof MailboxUnavailable || error instanceof TokenError;
  if (!known) console.error("mailbox sync failed", mailbox.id, error);
  const message = known ? error.message : "Something went wrong while reading the mailbox. We will try again.";
  if (error instanceof GraphError && error.status === 429) {
    await saveState(mailbox.id, { notBefore: (error.retryAt ?? new Date(Date.now() + 60_000)).toISOString() });
    return message;
  }
  await db.update(mailboxes).set({ lastError: message.slice(0, 500) }).where(eq(mailboxes.id, mailbox.id));
  return message;
}

/** One folder's changes, page by page. True when there are no more for now. */
async function syncFolder(
  mailbox: Mailbox,
  folder: Folder,
  graph: GraphClient,
  us: Us,
  deadline: number,
  progress: { stored: number },
): Promise<boolean> {
  const saved = readSyncState(mailbox.syncState)[folder];
  let caughtUp = saved?.caughtUp ?? false;
  let link = saved?.link ?? null;
  let startedAgain = false;

  while (Date.now() < deadline) {
    let page: Page;
    try {
      page = await readPage(graph, folder, link);
    } catch (error) {
      // They have forgotten where we were. Read the folder again: what we have already is skipped.
      if (error instanceof GraphError && error.isExpiredDelta && link && !startedAgain) {
        startedAgain = true;
        link = null;
        continue;
      }
      throw error;
    }

    const gone = page.value.filter((m) => m["@removed"]).map((m) => m.id);
    await removeMessages(mailbox.id, await deletedForGood(graph, gone));
    await markReadFromOutlook(mailbox.id, page.value.filter((m) => m.isRead).map((m) => m.id));
    const { stored, strangers } = await ingest(mailbox, graph, page.value.flatMap((m) => readEnvelope(m) ?? []), us);
    progress.stored += stored;

    const next = page["@odata.nextLink"];
    const done = page["@odata.deltaLink"];
    link = next ?? done ?? null;
    if (!link) throw new GraphError(500, "noLink", "Microsoft 365 sent an incomplete answer.");
    const everyoneIsNew = !caughtUp;
    caughtUp ||= Boolean(done);
    // Together, so that nobody is counted twice if the run stops here.
    await db.transaction(async (tx) => {
      const kept = await holdPrivateList(mailbox.id, tx);
      await suggest(tx, mailbox, strangers.filter((s) => !isPrivate(kept, s.email)), everyoneIsNew);
      await saveState(mailbox.id, { [folder]: { link, caughtUp }, lockedUntil: inSeconds(LOCK_SECONDS) }, tx);
    });
    if (done) return true;
  }
  return false;
}

function readPage(graph: GraphClient, folder: Folder, link: string | null): Promise<Page> {
  const prefer = [`odata.maxpagesize=${PAGE_SIZE}`];
  if (link) return graph.get<Page>(link, { prefer });
  const since = new Date(Date.now() - FIRST_SYNC_DAYS * 86_400_000).toISOString().slice(0, 19);
  return graph.get<Page>(`/me/mailFolders/${folder}/messages/delta`, {
    prefer,
    // Newest first: a filtered delta stops after 5,000 messages, and those should be the latest.
    query: {
      $select: ENVELOPE_FIELDS,
      $filter: `receivedDateTime ge ${since}Z`,
      $orderby: "receivedDateTime desc",
    },
  });
}

/**
 * Which of the messages that left a folder should leave the CRM too. One that
 * was only filed or put in Deleted Items stays: tidying a mailbox must not
 * wipe a customer's history. One that no longer exists, or is junk, goes.
 */
async function deletedForGood(graph: GraphClient, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const junk = await graph.get<{ id: string }>("/me/mailFolders/junkemail", { query: { $select: "id" } });
  const verdicts = await inParallel(ids, async (id) => {
    try {
      const m = await graph.get<GraphMessage>(`/me/messages/${encodeURIComponent(id)}`, { query: { $select: "parentFolderId" } });
      return m.parentFolderId === junk.id;
    } catch (error) {
      if (error instanceof GraphError && error.status === 404) return true;
      throw error;
    }
  });
  return ids.filter((_, i) => verdicts[i]);
}

/** Keeps the name, address and last subject of people we do not know. Nothing else of theirs is stored. */
async function suggest(tx: Pick<typeof db, "insert">, mailbox: Mailbox, strangers: Stranger[], everyoneIsNew: boolean) {
  const byEmail = new Map<string, Stranger & { count: number }>();
  for (const s of strangers) {
    const seen = byEmail.get(s.email);
    const latest = seen && seen.seenAt >= s.seenAt ? seen : s;
    byEmail.set(s.email, { ...latest, name: latest.name ?? seen?.name ?? s.name, count: (seen?.count ?? 0) + 1 });
  }
  for (const s of byEmail.values()) {
    const at = s.seenAt.toISOString();
    // After the first round Microsoft also reports old messages that were only
    // marked as read, so there only something newer counts.
    const isNews = everyoneIsNew ? sql`true` : sql`${suggestedContacts.lastSeenAt} < ${at}::timestamptz`;
    const isLatest = sql`${suggestedContacts.lastSeenAt} <= ${at}::timestamptz`;
    await tx
      .insert(suggestedContacts)
      .values({
        workspaceId: mailbox.workspaceId,
        mailboxId: mailbox.id,
        email: s.email,
        name: s.name,
        messageCount: s.count,
        lastSubject: s.subject || null,
        lastSeenAt: s.seenAt,
      })
      .onConflictDoUpdate({
        target: [suggestedContacts.mailboxId, suggestedContacts.email],
        set: {
          messageCount: sql`${suggestedContacts.messageCount} + case when ${isNews} then ${s.count} else 0 end`,
          name: sql`coalesce(${suggestedContacts.name}, ${s.name ?? null})`,
          lastSubject: sql`case when ${isLatest} then ${s.subject || null} else ${suggestedContacts.lastSubject} end`,
          lastSeenAt: sql`greatest(${suggestedContacts.lastSeenAt}, ${at}::timestamptz)`,
        },
      });
  }
}

/** The mailboxes to sync, the one that has waited longest first. Only those of people still in the workspace. */
async function activeMailboxes(where: { workspaceId?: string; staleBefore?: Date }): Promise<{ id: string }[]> {
  return db
    .select({ id: mailboxes.id })
    .from(mailboxes)
    .innerJoin(
      workspaceMembers,
      and(eq(workspaceMembers.workspaceId, mailboxes.workspaceId), eq(workspaceMembers.userId, mailboxes.userId)),
    )
    .where(
      and(
        eq(mailboxes.status, "active"),
        where.workspaceId ? eq(mailboxes.workspaceId, where.workspaceId) : undefined,
        where.staleBefore ? or(isNull(mailboxes.lastSyncedAt), lt(mailboxes.lastSyncedAt, where.staleBefore)) : undefined,
      ),
    )
    .orderBy(sql`${mailboxes.lastSyncedAt} asc nulls first`, asc(mailboxes.createdAt));
}

/** Syncs mailboxes one after another until the time is up. One that fails does not stop the rest. */
export async function syncMailboxes(
  where: { workspaceId?: string; staleBefore?: Date },
  deadline: number,
): Promise<SyncOutcome[]> {
  const outcomes: SyncOutcome[] = [];
  for (const { id } of await activeMailboxes(where)) {
    if (Date.now() >= deadline) break;
    outcomes.push(await syncMailbox(id, deadline));
  }
  return outcomes;
}

const STALE_MINUTES = 5;
const staleBefore = () => new Date(Date.now() - STALE_MINUTES * 60_000);

/** Whether a mailbox has gone long enough without a sync to start one when somebody opens the inbox. */
export const isStale = (box: { status: string; lastSyncedAt: Date | null }): boolean =>
  box.status === "active" && (!box.lastSyncedAt || box.lastSyncedAt < staleBefore());

export async function syncStaleMailboxes(workspaceId: string): Promise<void> {
  await syncMailboxes({ workspaceId, staleBefore: staleBefore() }, Date.now() + 50_000);
}

/** So that a mailbox with years of mail cannot use up the time of every other job. */
const JOB_SECONDS = 100;

export const mailboxSyncJob: Job = {
  name: "mailbox-sync",
  description: "Brings in new email and meetings from connected Microsoft 365 mailboxes",
  everyMinutes: 5,
  async run({ deadline }) {
    const outcomes = await syncMailboxes({}, Math.min(deadline, Date.now() + JOB_SECONDS * 1000));
    return {
      mailboxes: outcomes.length,
      stored: outcomes.reduce((n, o) => n + o.stored, 0),
      failed: outcomes.filter((o) => o.status === "failed").length,
    };
  },
};
