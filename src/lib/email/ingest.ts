import "server-only";
import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  emailMessages,
  emailSends,
  emailThreads,
  mailboxes,
  suggestedContacts,
  type EmailAddress,
} from "@/lib/db/schema";
import { GraphClient, GraphError } from "@/lib/microsoft/graph";
import {
  failedAddress,
  failureReason,
  header,
  isAutoReply,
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

// What happens to a batch of messages from a mailbox, however we came by them.
// Only envelopes are read at first. The body of a message is fetched once we
// know it is from or to somebody in the CRM, so private mail never leaves
// Microsoft.

type Mailbox = typeof mailboxes.$inferSelect;
type Details = { html: string | null; text: string | null; headers: Headers };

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
  try {
    const m = await graph.get<GraphMessage>(`/me/messages/${encodeURIComponent(id)}`, {
      query: { $select: withBody ? "body,internetMessageHeaders" : "internetMessageHeaders" },
    });
    const content = m.body?.content ?? "";
    const isHtml = m.body?.contentType?.toLowerCase() !== "text";
    return {
      html: isHtml && content && content.length <= MAX_HTML ? content : null,
      text: content ? (isHtml ? htmlToText(content) : content).slice(0, MAX_TEXT) : null,
      headers: m.internetMessageHeaders ?? [],
    };
  } catch (error) {
    if (error instanceof GraphError && error.status === 404) return null;
    throw error;
  }
}

export type Stranger = EmailAddress & { subject: string; seenAt: Date };
type Found = Stranger & { envelope: Envelope };

/**
 * Saves the messages that concern the CRM and records what they mean for email
 * we sent: answers and failures. Returns how many were saved, and the people on
 * them whom we do not know. Messages we have already are skipped, and so are
 * those with anybody the mailbox's owner keeps private.
 */
export async function ingest(
  mailbox: Mailbox,
  graph: GraphClient,
  envelopes: Envelope[],
  us: Us,
): Promise<{ stored: number; strangers: Stranger[] }> {
  const removed = new Set(readSyncState(mailbox.syncState).removed);
  const kept = await privateList(mailbox.id);
  const fresh = (await withoutKnown(mailbox.id, envelopes)).filter(
    (e) => !removed.has(e.conversationId) && !hasPrivate(kept, e),
  );
  if (fresh.length === 0) return { stored: 0, strangers: [] };

  const bounces = fresh.filter(looksLikeBounce);
  const letters = fresh.filter((e) => !bounces.includes(e));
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
      const details = await fetchDetails(graph, envelope.id, true);
      // A company's newsletter is not correspondence, unless a contact's own name is on it.
      if (!details || (!match.contactId && isNewsletter(details.headers))) return null;
      return { envelope, match, details };
    })
  ).filter((m) => m !== null);

  // Before they are saved: if this is cut short the batch is done again, and
  // only messages that are not saved yet get this far.
  for (const { envelope, match, details } of messages) {
    if (match.direction === "in" && !isAutoReply(envelope.subject, details.headers)) {
      await recordReply(mailbox, envelope, details.headers);
    }
  }
  for (const bounce of bounces) await recordBounce(mailbox, graph, bounce, us, kept);
  const threadOf = await storeMessages(
    mailbox,
    messages.map(({ envelope, match, details }) => toNewMessage(envelope, match, details, sends)),
  );

  return {
    stored: threadOf.size,
    strangers: await withoutBulk(
      mailbox.workspaceId,
      graph,
      letters.flatMap((e) =>
        strangers(e, us, directory).map((p) => ({ ...p, subject: e.subject, seenAt: e.sentAt, envelope: e })),
      ),
    ),
  };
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
    // Microsoft's own preview runs on into the quoted message.
    snippet: snippetOf(ownWords({ bodyHtml: details.html, bodyText: details.text }), 250) || e.preview,
    // Our own copy has no tracking in it. The one in Sent Items does.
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

async function recordReply(mailbox: Mailbox, e: Envelope, headers: Headers) {
  const threadId = await threadOfConversation(mailbox.id, e.conversationId);
  const send = await sendAnsweredBy({
    workspaceId: mailbox.workspaceId,
    replyIds: repliesTo(headers),
    threadId,
    person: e.from.email,
    subject: e.subject,
    at: e.sentAt,
  });
  if (!send) return;
  await recordEmailEvent(send, {
    type: "replied",
    externalId: `reply:${e.internetMessageId ?? e.id}`,
    occurredAt: e.sentAt,
  });
}

async function recordBounce(mailbox: Mailbox, graph: GraphClient, e: Envelope, us: Us, kept: string[]) {
  const details = await fetchDetails(graph, e.id, true);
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
 * Drops anybody who only sent us bulk mail. That takes a look at the headers of
 * one message from each sender we have not met before.
 */
async function withoutBulk(workspaceId: string, graph: GraphClient, found: Found[]): Promise<Stranger[]> {
  const unchecked = [...new Map(found.filter((f) => f.envelope.from.email === f.email).map((f) => [f.email, f.envelope.id]))];
  if (unchecked.length === 0) return found;
  const met = await db
    .select({ email: suggestedContacts.email })
    .from(suggestedContacts)
    .where(
      and(
        eq(suggestedContacts.workspaceId, workspaceId),
        inArray(suggestedContacts.email, unchecked.map(([email]) => email)),
      ),
    );
  const metBefore = new Set(met.map((m) => m.email));
  const bulk = new Set<string>();
  await inParallel(
    unchecked.filter(([email]) => !metBefore.has(email)),
    async ([email, id]) => {
      const details = await fetchDetails(graph, id, false);
      if (!details || isNewsletter(details.headers)) bulk.add(email);
    },
  );
  return found.filter((f) => !bulk.has(f.email));
}
