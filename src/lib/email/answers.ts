import "server-only";
import { and, asc, eq, isNotNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { contacts, emailSends, emailThreads, type mailboxes } from "@/lib/db/schema";
import { GraphClient, GraphError } from "@/lib/microsoft/graph";
import {
  ENVELOPE_FIELDS,
  isAutoReply,
  isNewsletter,
  looksLikeBounce,
  readEnvelope,
  repliesTo,
  type Envelope,
  type GraphMessage,
  type Headers,
} from "@/lib/microsoft/message";

import { cleanAddress } from "./addresses";
import { stopSequences } from "./events";
import { ingest, recordReply } from "./ingest";
import { isUs, type Us } from "./matching";
import { hasPrivate, isPrivate } from "./private";
import { privateList } from "./private-list";
import { loadUs } from "./threads";

// The sync reads the Inbox and Sent Items. An answer can be somewhere else, if
// a rule files it or the person has moved it already. So before a sequence
// writes to somebody again, we look for an answer in the whole mailbox.

type Mailbox = typeof mailboxes.$inferSelect;
type Found = { envelope: Envelope; folderId: string | undefined };

const MAX_PAGES = 10;
/** Our clock and Microsoft's are not quite the same. */
const MARGIN_MS = 60_000;

const quoted = (value: string) => `'${value.replaceAll("'", "''")}'`;

async function search(graph: GraphClient, filter: string): Promise<GraphMessage[]> {
  type Page = { value: GraphMessage[]; "@odata.nextLink"?: string };
  // No $orderby: Graph refuses it with a filter on something else.
  let page = await graph.get<Page>("/me/messages", { query: { $filter: filter, $select: ENVELOPE_FIELDS, $top: "50" } });
  const messages = [...page.value];
  for (let n = 1; page["@odata.nextLink"] && n < MAX_PAGES; n++) {
    page = await graph.get<Page>(page["@odata.nextLink"]);
    messages.push(...page.value);
  }
  return messages;
}

/**
 * Whether somebody has written back since a sequence first wrote to them: in
 * the same conversation, whoever it was, or with a new email from their own
 * address. If so, their sequences stop and the answer is saved like any other.
 * Throws if the mailbox cannot be searched. Then nobody knows, and nothing more
 * should be sent.
 *
 * An answer with anybody on it whom the mailbox's owner keeps private stops the
 * sequences too, but is not written down as one: colleagues see only that they
 * stopped.
 */
export async function findAnswer(
  mailbox: Mailbox,
  enrollment: { id: string; contactId: string },
  deadline: number,
): Promise<boolean> {
  const sends = await db
    .select({
      toEmail: emailSends.toEmail,
      sentAt: emailSends.sentAt,
      messageId: emailSends.internetMessageId,
      conversationId: emailThreads.providerThreadId,
    })
    .from(emailSends)
    .leftJoin(emailThreads, and(eq(emailThreads.id, emailSends.threadId), eq(emailThreads.mailboxId, mailbox.id)))
    .where(and(eq(emailSends.enrollmentId, enrollment.id), isNotNull(emailSends.sentAt)))
    .orderBy(asc(emailSends.sentAt));
  if (!sends[0]?.sentAt) return false;
  const [contact] = await db.select({ email: contacts.email }).from(contacts).where(eq(contacts.id, enrollment.contactId));
  const kept = await privateList(mailbox.id);
  // Their mail is not looked at. The job does not write to them either, and stops.
  if (contact?.email && isPrivate(kept, contact.email)) return false;
  const since = new Date(sends[0].sentAt.getTime() - MARGIN_MS);

  const graph = new GraphClient(mailbox.id, deadline);
  const messages = new Map<string, GraphMessage>();
  const keep = (found: GraphMessage[]) => found.forEach((m) => messages.set(m.id, m));

  const conversations = new Set<string>();
  for (const { conversationId, messageId } of sends) {
    if (conversationId) conversations.add(conversationId);
    // Somebody took the conversation out of the CRM. Microsoft still knows which it was.
    else if (messageId) {
      for (const m of await search(graph, `internetMessageId eq ${quoted(messageId)}`)) {
        if (m.conversationId) conversations.add(m.conversationId);
      }
    }
  }
  for (const id of conversations) keep(await search(graph, `conversationId eq ${quoted(id)}`));

  const addresses = new Set([contact?.email, ...sends.map((s) => s.toEmail)].flatMap((a) => cleanAddress(a ?? "") || []));
  for (const address of addresses) {
    if (isPrivate(kept, address)) continue;
    keep(await search(graph, `receivedDateTime ge ${since.toISOString()} and from/emailAddress/address eq ${quoted(address)}`));
  }

  const us = await loadUs(mailbox.workspaceId);
  const arrived = [...messages.values()].flatMap((m): Found[] => {
    const envelope = readEnvelope(m);
    // By when it arrived: a sender's clock can be slow.
    return envelope && Date.parse(m.receivedDateTime ?? "") >= since.getTime() ? [{ envelope, folderId: m.parentFolderId }] : [];
  });
  const bounces = arrived.filter((f) => looksLikeBounce(f.envelope));
  const ours = new Set(sends.map((s) => s.messageId));
  const answers: Found[] = [];
  let hasPrivateAnswer = false;
  for (const found of arrived) {
    if (bounces.includes(found) || isUs(us, found.envelope.from.email)) continue;
    const headers = await headersOf(graph, found.envelope.id);
    if (!headers || isAutoReply(found.envelope.subject, headers)) continue;
    const isInReply = conversations.has(found.envelope.conversationId) || repliesTo(headers).some((id) => ours.has(id));
    if (!isInReply && isNewsletter(headers)) continue;
    if (hasPrivate(kept, found.envelope)) {
      hasPrivateAnswer = true;
      continue;
    }
    answers.push(found);
    await recordReply(mailbox, found.envelope, headers);
  }
  if (answers.length > 0) await stopSequences(mailbox.workspaceId, enrollment.contactId, "replied");
  else if (hasPrivateAnswer) await stopSequences(mailbox.workspaceId, enrollment.contactId, "stopped");

  // A bounce in another folder is news too. Reading it in is what acts on it.
  await bringIn(mailbox, graph, [...answers, ...bounces], us);
  return answers.length > 0 || hasPrivateAnswer;
}

async function headersOf(graph: GraphClient, id: string): Promise<Headers | null> {
  try {
    const message = await graph.get<GraphMessage>(`/me/messages/${encodeURIComponent(id)}`, {
      query: { $select: "internetMessageHeaders" },
    });
    return message.internetMessageHeaders ?? [];
  } catch (error) {
    if (error instanceof GraphError && error.status === 404) return null;
    throw error;
  }
}

/** Saves what was found, unless it was thrown away. What matters has been done by now, so a failure is only logged. */
async function bringIn(mailbox: Mailbox, graph: GraphClient, found: Found[], us: Us) {
  if (found.length === 0) return;
  try {
    const thrownAway = await Promise.all(
      ["junkemail", "deleteditems"].map((name) =>
        graph.get<{ id: string }>(`/me/mailFolders/${name}`, { query: { $select: "id" } }),
      ),
    );
    const kept = found.filter((f) => !thrownAway.some((folder) => folder.id === f.folderId));
    await ingest(mailbox, graph, kept.map((f) => f.envelope), us);
  } catch (error) {
    console.error("could not save an answer that was found", mailbox.id, error);
  }
}
