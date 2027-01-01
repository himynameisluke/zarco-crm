import "server-only";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { load } from "cheerio";

import { db } from "@/lib/db";
import { emailSends, mailboxes, type EmailAddress } from "@/lib/db/schema";
import { matchMessage, type Match } from "@/lib/email/matching";
import { stripTracking } from "@/lib/email/message-view";
import { noAnswer } from "@/lib/email/outcome";
import { hasPrivate } from "@/lib/email/private";
import { privateList } from "@/lib/email/private-list";
import { htmlToText, snippetOf } from "@/lib/email/sanitize";
import { loadDirectory, loadUs, storeMessages } from "@/lib/email/threads";
import type { EmailTransport, OutgoingEmail, SendResult } from "@/lib/email/transport";
import { GraphClient, GraphError } from "@/lib/microsoft/graph";
import type { GraphMessage } from "@/lib/microsoft/message";
import { TokenError } from "@/lib/microsoft/oauth";
import { MailboxUnavailable } from "@/lib/microsoft/tokens";
import { ofRealWorkspace } from "@/lib/workspace/real";

type Mailbox = typeof mailboxes.$inferSelect;

/** A connected mailbox, without its tokens. Safe to show to its owner. */
export type MyMailbox = Omit<Mailbox, "tokensEnc" | "syncState">;

/** The person's own mailbox, or null if they have not connected one. Check `status` before sending. */
export async function getMyMailbox(workspaceId: string, userId: string): Promise<MyMailbox | null> {
  const [box] = await db
    .select()
    .from(mailboxes)
    .where(
      and(eq(mailboxes.workspaceId, workspaceId), eq(mailboxes.userId, userId), ne(mailboxes.status, "disconnected")),
    )
    .orderBy(asc(mailboxes.createdAt))
    .limit(1);
  if (!box) return null;
  const { tokensEnc: _tokens, syncState: _state, ...safe } = box;
  return safe;
}

/** Sends from a person's own connected mailbox. Null if it is not connected. Pausing stops the sync, not sending. */
export async function getMailboxTransport(workspaceId: string, mailboxId: string): Promise<EmailTransport | null> {
  const [box] = await db
    .select()
    .from(mailboxes)
    .where(
      and(
        eq(mailboxes.id, mailboxId),
        eq(mailboxes.workspaceId, workspaceId),
        ofRealWorkspace(mailboxes.workspaceId),
        inArray(mailboxes.status, ["active", "paused"]),
      ),
    );
  if (!box) return null;
  return {
    name: "mailbox",
    defaultFrom: { email: box.email, name: box.displayName },
    idempotent: false,
    send: (email, { idempotencyKey }) => sendFrom(box, email, idempotencyKey),
  };
}

type Draft = { id: string; conversationId: string; internetMessageId: string | null; hasAttachments: boolean };

/**
 * Writes a draft and then sends it. Graph's one-step "sendMail" says nothing
 * about the message it made, and we need its ids to recognise the answer.
 * Never throws: whatever goes wrong before the request to send is a plain "not
 * sent", and the caller takes an exception to mean that nobody knows.
 */
async function sendFrom(box: Mailbox, email: OutgoingEmail, sendId: string): Promise<SendResult> {
  const graph = new GraphClient(box.id, Date.now() + 30_000);
  let draft: Draft;
  try {
    // Whoever asked has been told why already, if it is their own mailbox. This is for a colleague's campaign.
    if (hasPrivate(await privateList(box.id), { from: email.from, to: email.to, cc: email.cc ?? [], bcc: email.bcc })) {
      return { ok: false, error: "Not sent: this mailbox does not write to them from the CRM.", retryable: false };
    }
    draft = await writeDraft(graph, email);
    // Saved first: an answer can arrive before we have finished here.
    await db.update(emailSends).set({ internetMessageId: draft.internetMessageId }).where(eq(emailSends.id, sendId));
  } catch (error) {
    return refusal(error);
  }
  try {
    await graph.post(`${draftPath(draft.id)}/send`);
  } catch (error) {
    const fate = await whatHappened(graph, draft.id, error);
    if (fate === "unknown") return { ok: false, error: noAnswer("mailbox"), retryable: false, unsure: true };
    if (fate === "not sent") {
      await graph.delete(draftPath(draft.id)).catch(() => undefined);
      return refusal(error);
    }
  }
  try {
    await saveSent(box, email, draft, sendId);
  } catch (error) {
    // It has gone. The next sync will find it in Sent Items.
    console.error("could not save a sent email", sendId, error);
  }
  return {
    ok: true,
    providerMessageId: draft.id,
    internetMessageId: draft.internetMessageId ?? undefined,
    providerThreadId: draft.conversationId,
  };
}

const recipient = (a: EmailAddress) => ({ emailAddress: { address: a.email, ...(a.name ? { name: a.name } : {}) } });

async function writeDraft(graph: GraphClient, email: OutgoingEmail): Promise<Draft> {
  const unsubscribe = email.headers?.["List-Unsubscribe"];
  const fields = {
    subject: email.subject,
    toRecipients: email.to.map(recipient),
    ccRecipients: (email.cc ?? []).map(recipient),
    bccRecipients: (email.bcc ?? []).map(recipient),
    replyTo: email.replyTo ? [recipient({ email: email.replyTo })] : [],
    // Graph only takes headers that start with "x-", and this property for that
    // one. It cannot say "one click", so the link goes to the page with a button.
    ...(unsubscribe
      ? {
          singleValueExtendedProperties: [
            { id: "String 0x1045", value: unsubscribe.replace("/api/unsubscribe/", "/unsubscribe/") },
          ],
        }
      : {}),
  };
  const draft = (await draftFromOriginal(graph, email, fields)) ?? (await newDraft(graph, email, fields));
  if (!draft?.id || !draft.conversationId) throw new GraphError(500, "noDraft", "Microsoft 365 did not save the email.");
  return {
    id: draft.id,
    conversationId: draft.conversationId,
    internetMessageId: draft.internetMessageId ?? null,
    hasAttachments: draft.hasAttachments ?? false,
  };
}

function newDraft(graph: GraphClient, email: OutgoingEmail, fields: object) {
  const content = withQuote(email.html, email.quotedHtml ?? "");
  return graph.post<GraphMessage>("/me/messages", { ...fields, body: { contentType: "HTML", content } });
}

/** A reply or a forward, which Outlook keeps in its conversation. Null if there is nothing to answer, or it has gone. */
async function draftFromOriginal(graph: GraphClient, email: OutgoingEmail, fields: object): Promise<GraphMessage | null> {
  const original = email.replyToProviderMessageId ?? email.forwardProviderMessageId;
  if (!original) return null;
  const action = email.replyToProviderMessageId ? "createReply" : "createForward";
  let draft: GraphMessage | null;
  try {
    draft = await graph.post<GraphMessage>(`/me/messages/${encodeURIComponent(original)}/${action}`);
  } catch (error) {
    if (error instanceof GraphError && error.status === 404) return null;
    throw error;
  }
  if (!draft?.id) return null;
  // Outlook has put the original underneath. Our words go above it.
  const quoted = load(stripTracking(draft.body?.content ?? ""))("body").html() ?? "";
  try {
    await graph.patch(draftPath(draft.id), {
      ...fields,
      body: { contentType: "HTML", content: withQuote(email.html, quoted) },
    });
  } catch (error) {
    await graph.delete(draftPath(draft.id)).catch(() => undefined);
    throw error;
  }
  return draft;
}

const draftPath = (id: string) => `/me/messages/${encodeURIComponent(id)}`;

const withQuote = (html: string, quoted: string) => (quoted ? html.replace("</body>", () => `${quoted}</body>`) : html);

/**
 * After Microsoft failed to answer a request to send: did the draft go? One
 * that is still a draft may be sent yet, so only once it has been deleted is it
 * certain that it did not.
 */
async function whatHappened(graph: GraphClient, draftId: string, error: unknown): Promise<"sent" | "not sent" | "unknown"> {
  const discard = () => graph.delete(draftPath(draftId)).then(() => true, () => false);
  // Any plain refusal, such as "slow down", came before it was sent.
  const isRefusal =
    error instanceof GraphError
      ? error.status >= 400 && error.status < 500 && error.status !== 408
      : error instanceof MailboxUnavailable || error instanceof TokenError;
  if (isRefusal) {
    await discard();
    return "not sent";
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    await new Promise((done) => setTimeout(done, 1000));
    try {
      const now = await graph.get<GraphMessage>(draftPath(draftId), { query: { $select: "isDraft" } });
      if (now.isDraft === false) return "sent";
      if (attempt === 2 && (await discard())) return "not sent";
    } catch {
      // Not to be found while it moves to Sent Items, or Microsoft is still in trouble.
    }
  }
  return "unknown";
}

function refusal(error: unknown): SendResult {
  if (error instanceof MailboxUnavailable) {
    return { ok: false, error: error.message, retryable: true, blocked: "account" };
  }
  if (error instanceof TokenError) {
    const blocked = error.appIsWrong ? { blocked: "account" as const } : {};
    return { ok: false, error: error.message, retryable: true, ...blocked };
  }
  if (!(error instanceof GraphError)) {
    console.error("could not write an email in a mailbox", error);
    return { ok: false, error: "Something went wrong before it was sent.", retryable: false };
  }
  if (error.status === 429) {
    const retryAfterMs = Math.max(0, (error.retryAt?.getTime() ?? Date.now() + 60_000) - Date.now());
    return { ok: false, error: error.message, retryable: true, blocked: "limit", retryAfterMs };
  }
  return { ok: false, error: error.message, retryable: error.isTemporary };
}

/** Shows the email in the CRM at once. The same rule as for synced mail decides whether it is kept. */
async function saveSent(box: Mailbox, email: OutgoingEmail, draft: Draft, sendId: string) {
  const [send] = await db.select().from(emailSends).where(eq(emailSends.id, sendId));
  // A campaign is not correspondence. It has a page of its own, and answers to it start a conversation.
  if (!send || send.kind === "campaign") return;
  const parties = { from: { email: box.email, name: box.displayName }, to: email.to, cc: email.cc ?? [], bcc: email.bcc ?? [] };
  const [us, directory] = await Promise.all([
    loadUs(box.workspaceId),
    loadDirectory(box.workspaceId, [...parties.to, ...parties.cc, ...parties.bcc].map((a) => a.email)),
  ]);
  const match: Match | null = matchMessage(parties, us, directory);
  if (!match) return;
  const text = htmlToText(send.bodyHtml);
  const threads = await storeMessages(box, [
    {
      providerMessageId: draft.id,
      conversationId: draft.conversationId,
      internetMessageId: draft.internetMessageId,
      from: parties.from,
      to: parties.to,
      cc: parties.cc,
      subject: email.subject,
      snippet: snippetOf(text, 250),
      bodyText: text,
      bodyHtml: send.bodyHtml,
      hasAttachments: draft.hasAttachments,
      isRead: true,
      sentAt: new Date(),
      match,
      isLogged: Boolean(send.contactId),
    },
  ]);
  const threadId = threads.get(draft.id);
  if (threadId) await db.update(emailSends).set({ threadId }).where(eq(emailSends.id, sendId));
}
