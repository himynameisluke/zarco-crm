import "server-only";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { contacts, mailboxes } from "@/lib/db/schema";
import { GraphClient, GraphError } from "@/lib/microsoft/graph";
import { ENVELOPE_FIELDS, readEnvelope, type Envelope, type GraphMessage } from "@/lib/microsoft/message";
import { TokenError } from "@/lib/microsoft/oauth";
import { MailboxUnavailable } from "@/lib/microsoft/tokens";

import { cleanAddress } from "./addresses";
import { ingest } from "./ingest";
import { isPrivate } from "./private";
import { attachContacts, loadUs } from "./threads";

// The sync only keeps mail with people it knows, so when somebody new is added
// their earlier mail has to be looked for.

const MOST = 250;

/**
 * Looks for earlier mail with a contact in the mailbox of whoever asks. Only
 * there: what is in a colleague's mailbox is for that colleague to bring in.
 * Returns how many messages were added.
 */
export async function findPastMail(
  who: { workspaceId: string; userId: string },
  contactId: string,
  deadline: number,
): Promise<{ found: number } | { error: string }> {
  const { workspaceId } = who;
  const [contact] = await db
    .select({ email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.workspaceId, workspaceId)));
  if (!contact?.email) return { error: "That contact has no email address." };
  const address = cleanAddress(contact.email);
  const [box] = await db
    .select()
    .from(mailboxes)
    .where(and(eq(mailboxes.workspaceId, workspaceId), eq(mailboxes.userId, who.userId), eq(mailboxes.status, "active")))
    .limit(1);
  if (!box) {
    return {
      error: "This looks in your own mailbox, and yours is not connected or is paused. A colleague can press it to look in theirs.",
    };
  }
  if (isPrivate(box.privateAddresses, address)) {
    return { error: `You keep ${address} private, so your email with them stays out of the CRM.` };
  }

  let found = 0;
  try {
    const graph = new GraphClient(box.id, deadline);
    const us = await loadUs(workspaceId);
    const envelopes = await search(graph, address);
    for (let i = 0; i < envelopes.length && Date.now() < deadline; i += 50) {
      found += (await ingest(box, graph, envelopes.slice(i, i + 50), us)).stored;
    }
  } catch (error) {
    const known = error instanceof GraphError || error instanceof MailboxUnavailable || error instanceof TokenError;
    if (!known) throw error;
    if (found === 0) return { error: error.message };
  }
  await attachContacts(workspaceId, [contactId]);
  return { found };
}

/** Messages from, to or copied to an address, leaving out junk and anything deleted. */
async function search(graph: GraphClient, address: string): Promise<Envelope[]> {
  type Page = { value: GraphMessage[]; "@odata.nextLink"?: string };
  const unwanted = await Promise.all(
    ["junkemail", "deleteditems"].map((name) => graph.get<{ id: string }>(`/me/mailFolders/${name}`, { query: { $select: "id" } })),
  );
  const found: Envelope[] = [];
  let page = await graph.get<Page>("/me/messages", {
    query: { $search: `"participants:${address.replace(/["\\]/g, "")}"`, $select: ENVELOPE_FIELDS, $top: "50" },
  });
  for (;;) {
    for (const message of page.value) {
      if (unwanted.some((folder) => folder.id === message.parentFolderId)) continue;
      const envelope = readEnvelope(message);
      // The search is by word, so "jo@acme.com" can also turn up "jo@acme.com.au".
      const people = envelope ? [envelope.from, ...envelope.to, ...envelope.cc, ...envelope.bcc] : [];
      if (envelope && people.some((p) => p.email === address)) found.push(envelope);
    }
    const next = page["@odata.nextLink"];
    if (!next || found.length >= MOST) return found.slice(0, MOST);
    page = await graph.get<Page>(next);
  }
}
