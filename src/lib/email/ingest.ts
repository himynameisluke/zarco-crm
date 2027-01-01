import "server-only";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  emailMessages,
  emailSends,
  emailThreads,
  mailboxes,
  sequenceEnrollments,
  type EmailAddress,
} from "@/lib/db/schema";
import { GraphClient, GraphError } from "@/lib/microsoft/graph";
import {
  baseSubject,
  EXPAND_SENSITIVITY,
  failedAddress,
  failureReason,
  header,
  isAutoReply,
  isMarkedPrivate,
  isNewsletter,
  isTemporaryFailure,
  looksLikeBounce,
  repliesTo,
  type Envelope,
  type GraphMessage,
  type Headers,
} from "@/lib/microsoft/message";

import { cleanAddress } from "./addresses";
import { recordEmailEvent } from "./events";
import { isUs, matchMessage, strangers, type Match, type Us } from "./matching";
import { ownWords } from "./message-view";
import { hasPrivate, isPrivate } from "./private";
import { privateList } from "./private-list";
import { htmlToText, snippetOf } from "./sanitize";
import { readSyncState } from "./sync-state";
import { loadDirectory, sendAnsweredBy, storeMessages, type NewMessage } from "./threads";
import { UNSURE } from "./unconfirmed";

// What happens to a batch of messages from a mailbox, however we came by them.
// Only envelopes are read at first. The body of a message is fetched once we
// know it is from or to somebody in the CRM, so private mail never leaves
// Microsoft. Nor is anything kept of a message marked as private in Outlook.

type Mailbox = typeof mailboxes.$inferSelect;
type Details = { html: string | null; text: string | null; headers: Headers; isPrivate: boolean };

/** Outlook allows four requests at once for a mailbox. Leave one for whoever is using it. */
const AT_ONCE = 3;
const MAX_HTML = 1_000_000;
const MAX_TEXT = 200_000;

/** Runs `work` over the items, a few at a time, keeping their order. */
export async function inParallel<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
  return results;
}

/** A message's body and headers, or null if it has gone since. */
async function fetchDetails(graph: GraphClient, id: string, withBody: boolean): Promise<Details | null> {
  const ask = (query: Record<string, string>) =>
    graph.get<GraphMessage>(`/me/messages/${encodeURIComponent(id)}`, {
      query: { $select: withBody ? "body,internetMessageHeaders" : "internetMessageHeaders", ...query },
    });
  try {
    const m = await ask({ $expand: EXPAND_SENSITIVITY }).catch((error: unknown) => {
      // The mark is often in the headers too, so better without this than no email at all.
      if (error instanceof GraphError && error.status === 400) return ask({});
      throw error;
    });
    const content = m.body?.content ?? "";
    const isHtml = m.body?.contentType?.toLowerCase() !== "text";
    return {
      html: isHtml && content && content.length <= MAX_HTML ? content : null,
      text: content ? (isHtml ? htmlToText(content) : content).slice(0, MAX_TEXT) : null,
      headers: m.internetMessageHeaders ?? [],
      isPrivate: isMarkedPrivate(m),
    };
  } catch (error) {
    if (error instanceof GraphError && error.status === 404) return null;
    throw error;
  }
}

/** With more than this many unreadable messages at once, it is not the messages. */
const ODD_ONES = 2;
const HOUR = 3_600_000;

/**
 * Whether to do without a message that Microsoft has failed to hand over since
 * `since`. After an hour for the odd one out, when the rest can be read. After
 * a day whatever the reason, or the mailbox would never get past it.
 */
export function givesUp(since: string | undefined, howMany: number, now = Date.now()): boolean {
  const waited = since ? now - Date.parse(since) : 0;
  return waited >= (howMany > ODD_ONES ? 24 : 1) * HOUR;
}

/**
 * Reads messages for one batch, each once. One that Microsoft cannot hand over
 * must not hold up the rest: it is left out, and the batch comes round again
 * for it until it is given up.
 */
function reader(mailbox: Mailbox, graph: GraphClient) {
  const before = readSyncState(mailbox.syncState).unreadable;
  const asked = new Map<string, Promise<Details | null>>();
  const held = new Set<string>();
  const attempt = async (id: string, withBody: boolean) => {
    // Microsoft is in trouble. To ask for all the others would only take long.
    if (held.size > ODD_ONES) return null;
    try {
      return await fetchDetails(graph, id, withBody);
    } catch (error) {
      // No answer, "slow down" or "sign in again" is about the mailbox, not the message.
      if (!(error instanceof GraphError) || error.status < 400 || error.status === 401 || error.status === 429) throw error;
      if (!error.isTemporary || givesUp(before[id], Object.keys(before).length)) {
        console.error("left out a message that cannot be read", mailbox.id, id, error.status, error.code);
      } else {
        held.add(id);
      }
      return null;
    }
  };
  return {
    held,
    details(id: string, withBody: boolean): Promise<Details | null> {
      const key = withBody ? id : `${id} headers`;
      const found = asked.get(id) ?? asked.get(key) ?? attempt(id, withBody);
      asked.set(key, found);
      return found;
    },
  };
}
type Reader = ReturnType<typeof reader>;

export type Stranger = EmailAddress & { subject: string; seenAt: Date };
type Found = Stranger & { envelope: Envelope };

type Ingested = {
  /** How many were saved. */
  stored: number;
  /** The people on them whom we do not know. */
  strangers: Stranger[];
  /** Messages that could not be read just now. If there are any, the same batch has to be given again. */
  held: string[];
};

/**
 * Saves the messages that concern the CRM and records what they mean for email
 * we sent: answers and failures. Messages we have already are skipped, and so
 * are those with anybody the mailbox's owner keeps private. An answer counts
 * even if the message itself is not kept, because it is from an address we do
 * not know, is marked private, or is in a conversation somebody took out of the
 * CRM.
 */
export async function ingest(
  mailbox: Mailbox,
  graph: GraphClient,
  envelopes: Envelope[],
  us: Us,
): Promise<Ingested> {
  const removed = new Set(readSyncState(mailbox.syncState).removed);
  const kept = await privateList(mailbox.id);
  const fresh = (await withoutKnown(mailbox.id, envelopes)).filter((e) => !hasPrivate(kept, e));
  if (fresh.length === 0) return { stored: 0, strangers: [], held: [] };

  const read = reader(mailbox, graph);
  const bounces = fresh.filter(looksLikeBounce);
  const letters = fresh.filter((e) => !bounces.includes(e) && !removed.has(e.conversationId));
  const directory = await loadDirectory(
    mailbox.workspaceId,
    letters.flatMap((e) => [e.from, ...e.to, ...e.cc, ...e.bcc]).map((p) => p.email),
  );

  const matched = letters.flatMap((e) => {
    const match = matchMessage(e, us, directory);
    return match ? [{ envelope: e, match }] : [];
  });
  const sends = await sendsWithIds(mailbox.workspaceId, matched.map((m) => m.envelope));
  // A campaign is not correspondence. It has its own page, and only answers to it belong here.
  const wanted = matched.filter((m) => sends.get(m.envelope.internetMessageId ?? "")?.kind !== "campaign");
  const messages = (
    await inParallel(wanted, async ({ envelope, match }) => {
      const details = await read.details(envelope.id, true);
      // A company's newsletter is not correspondence, unless a contact's own name is on it.
      if (!details || (!match.contactId && isNewsletter(details.headers))) return null;
      return { envelope, match, details };
    })
  ).filter((m) => m !== null);

  // Before they are saved: if this is cut short the batch is done again, and
  // only messages that are not saved yet get this far.
  for (const { envelope, match, details } of messages) {
    if (match.direction === "in") await recordReply(mailbox, envelope, details.headers);
  }
  const others = fresh.filter((e) => !bounces.includes(e) && !isUs(us, e.from.email) && !wanted.some((w) => w.envelope === e));
  for (const envelope of await mayAnswerUs(mailbox, others, removed)) {
    const details = await read.details(envelope.id, false);
    if (details) await recordReply(mailbox, envelope, details.headers);
  }
  for (const bounce of bounces) await recordBounce(mailbox, read, bounce, us, kept);
  const stored = await storeEach(
    mailbox,
    messages.filter((m) => !m.details.isPrivate).map(({ envelope, match, details }) => toNewMessage(envelope, match, details, sends)),
  );

  const found = letters.flatMap((e) =>
    strangers(e, us, directory).map((p) => ({ ...p, subject: e.subject, seenAt: e.sentAt, envelope: e })),
  );
  return { stored, strangers: await fitToSuggest(read, found), held: [...read.held] };
}

/** Postgres on a value it will not take, as opposed to trouble of its own. */
function isBadData(error: unknown): boolean {
  const code = (e: unknown) => (e && typeof e === "object" && "code" in e ? String(e.code) : "");
  return /^(22|54)/.test(code(error) || code((error as { cause?: unknown } | null)?.cause));
}

/** Saves them together, or one by one if there is something in one of them that cannot be stored. */
async function storeEach(mailbox: Mailbox, messages: NewMessage[]): Promise<number> {
  try {
    return (await storeMessages(mailbox, messages)).size;
  } catch (error) {
    if (!isBadData(error)) throw error;
  }
  let stored = 0;
  for (const message of messages) {
    try {
      stored += (await storeMessages(mailbox, [message])).size;
    } catch (error) {
      if (!isBadData(error)) throw error;
      console.error("left out a message that cannot be stored", mailbox.id, message.providerMessageId, error);
    }
  }
  return stored;
}

/**
 * Which messages that are not for the CRM could still answer an email of ours:
 * those in a conversation we know, or that have the subject of something we
 * sent. Only the headers say for certain, and this saves asking for them all.
 */
async function mayAnswerUs(mailbox: Mailbox, envelopes: Envelope[], removed: ReadonlySet<string>): Promise<Envelope[]> {
  if (envelopes.length === 0) return [];
  const subjects = [...new Set(envelopes.map((e) => baseSubject(e.subject)).filter(Boolean))];
  const bare = sql<string>`lower(regexp_replace(trim(${emailSends.subject}), '^((re|fwd?)\\s*:\\s*)+', '', 'i'))`;
  const [threads, sent] = await Promise.all([
    db
      .select({ conversationId: emailThreads.providerThreadId })
      .from(emailThreads)
      .where(and(eq(emailThreads.mailboxId, mailbox.id), inArray(emailThreads.providerThreadId, envelopes.map((e) => e.conversationId)))),
    subjects.length === 0
      ? []
      : db
          .selectDistinct({ subject: bare })
          .from(emailSends)
          .where(
            and(
              eq(emailSends.workspaceId, mailbox.workspaceId),
              sql`${emailSends.sentAt} > now() - interval '60 days'`,
              inArray(bare, subjects),
            ),
          ),
  ]);
  const ours = new Set(threads.map((t) => t.conversationId));
  const sentSubjects = new Set(sent.map((s) => s.subject));
  return envelopes.filter(
    (e) => removed.has(e.conversationId) || ours.has(e.conversationId) || sentSubjects.has(baseSubject(e.subject)),
  );
}

async function withoutKnown(mailboxId: string, envelopes: Envelope[]): Promise<Envelope[]> {
  if (envelopes.length === 0) return [];
  const rows = await db
    .select({ id: emailMessages.providerMessageId, messageId: emailMessages.internetMessageId })
    .from(emailMessages)
    .where(and(eq(emailMessages.mailboxId, mailboxId), inArray(emailMessages.providerMessageId, envelopes.map((e) => e.id))));
  const known = new Map(rows.map((r) => [r.id, r.messageId]));
  for (const e of envelopes) {
    const draftId = known.get(e.id);
    // We save the Message-ID of the draft. If sending changed it, answers will name the new one.
    if (draftId && e.internetMessageId && draftId !== e.internetMessageId) await renameMessage(draftId, e.internetMessageId);
  }
  return envelopes.filter((e) => !known.has(e.id));
}

async function renameMessage(from: string, to: string) {
  await db.update(emailMessages).set({ internetMessageId: to }).where(eq(emailMessages.internetMessageId, from));
  await db.update(emailSends).set({ internetMessageId: to }).where(eq(emailSends.internetMessageId, from));
}

/** Which of these messages the CRM sent itself, by Message-ID. */
async function sendsWithIds(workspaceId: string, envelopes: Envelope[]): Promise<Map<string, typeof emailSends.$inferSelect>> {
  const ids = envelopes.flatMap((e) => e.internetMessageId ?? []);
  if (ids.length === 0) return new Map();
  const rows = await db
    .select()
    .from(emailSends)
    .where(and(eq(emailSends.workspaceId, workspaceId), inArray(emailSends.internetMessageId, ids)));
  return new Map(rows.map((r) => [r.internetMessageId as string, r]));
}

function toNewMessage(
  e: Envelope,
  match: Match,
  details: Details,
  sends: Map<string, typeof emailSends.$inferSelect>,
): NewMessage {
  const send = sends.get(e.internetMessageId ?? "");
  return {
    providerMessageId: e.id,
    conversationId: e.conversationId,
    internetMessageId: e.internetMessageId,
    from: e.from,
    to: e.to,
    cc: e.cc,
    subject: e.subject,
    // Microsoft's own preview runs on into the quoted message. And what is in
    // Sent Items of ours has the unsubscribe line and the tracking in it.
    snippet:
      snippetOf(send ? htmlToText(send.bodyHtml) : ownWords({ bodyHtml: details.html, bodyText: details.text }), 250) || e.preview,
    bodyText: send ? htmlToText(send.bodyHtml) : details.text,
    bodyHtml: send ? send.bodyHtml : details.html,
    hasAttachments: e.hasAttachments,
    isRead: e.isRead,
    sentAt: e.sentAt,
    match,
    isAutomatic: isAutoReply(e.subject, details.headers),
    isLogged: Boolean(send?.contactId),
  };
}

/** The conversation in this mailbox that a message continues, if we have it. */
async function threadOfConversation(mailboxId: string, conversationId: string): Promise<string | null> {
  const [thread] = await db
    .select({ id: emailThreads.id })
    .from(emailThreads)
    .where(and(eq(emailThreads.mailboxId, mailboxId), eq(emailThreads.providerThreadId, conversationId)));
  return thread?.id ?? null;
}

/** Records a message from outside as an answer to what we sent, if it is one. An "out of office" is not. */
export async function recordReply(mailbox: Mailbox, e: Envelope, headers: Headers): Promise<void> {
  if (isAutoReply(e.subject, headers)) return;
  const threadId = await threadOfConversation(mailbox.id, e.conversationId);
  const send =
    (await sendAnsweredBy({
      workspaceId: mailbox.workspaceId,
      replyIds: repliesTo(headers),
      threadId,
      person: e.from.email,
      subject: e.subject,
      at: e.sentAt,
    })) ?? (isNewsletter(headers) ? null : await sequenceEmailBefore(mailbox.workspaceId, e));
  if (!send) return;
  await recordEmailEvent(send, {
    type: "replied",
    externalId: `reply:${e.internetMessageId ?? e.id}`,
    occurredAt: e.sentAt,
  });
}

/**
 * Our last email to whoever wrote this, if they are in a sequence. Somebody who
 * answers with a new email has answered all the same.
 */
async function sequenceEmailBefore(workspaceId: string, e: Envelope): Promise<typeof emailSends.$inferSelect | null> {
  const [found] = await db
    .select({ send: emailSends })
    .from(emailSends)
    .innerJoin(sequenceEnrollments, eq(sequenceEnrollments.id, emailSends.enrollmentId))
    .where(
      and(
        eq(emailSends.workspaceId, workspaceId),
        eq(emailSends.toEmail, cleanAddress(e.from.email)),
        or(eq(sequenceEnrollments.status, "active"), eq(sequenceEnrollments.stoppedReason, UNSURE)),
        sql`${emailSends.sentAt} <= ${e.sentAt.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(desc(emailSends.sentAt))
    .limit(1);
  return found?.send ?? null;
}

async function recordBounce(mailbox: Mailbox, read: Reader, e: Envelope, us: Us, kept: string[]) {
  const details = await read.details(e.id, true);
  if (!details) return;
  const notice = details.text ?? "";
  const named = header(details.headers, "X-Failed-Recipients");
  const failed = named ? cleanAddress(named) : failedAddress(notice, (email) => isUs(us, email));
  if (failed && isPrivate(kept, failed)) return;
  const send = await sendAnsweredBy({
    workspaceId: mailbox.workspaceId,
    replyIds: repliesTo(details.headers),
    threadId: await threadOfConversation(mailbox.id, e.conversationId),
    person: failed,
    subject: e.subject,
    at: e.sentAt,
  });
  // One bad address in Cc must not mark the person we wrote to as unreachable.
  if (!send || (failed && failed !== send.toEmail)) return;
  const reason = failureReason(notice);
  await recordEmailEvent(send, {
    type: "bounced",
    externalId: `bounce:${e.internetMessageId ?? e.id}`,
    occurredAt: e.sentAt,
    detail: reason,
    isTemporary: isTemporaryFailure(reason),
  });
}

/**
 * Drops anybody who only sent us bulk mail, and messages marked as private. That
 * takes a look at one message for each person: the latest, whose subject will
 * be shown.
 */
async function fitToSuggest(read: Reader, found: Found[]): Promise<Stranger[]> {
  const byPerson = new Map<string, Found[]>();
  for (const f of found) byPerson.set(f.email, [...(byPerson.get(f.email) ?? []), f]);
  const fit = await inParallel([...byPerson.values()], async (theirs) => {
    theirs.sort((a, b) => b.seenAt.getTime() - a.seenAt.getTime());
    for (const [i, { email, envelope }] of theirs.entries()) {
      const details = await read.details(envelope.id, false);
      if (!details || details.isPrivate) continue;
      return envelope.from.email === email && isNewsletter(details.headers) ? [] : theirs.slice(i);
    }
    return [];
  });
  return fit.flat();
}
