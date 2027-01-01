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
import { attachContacts, loadUs } from "./threads";

// The sync only keeps mail with people it knows, so when somebody new is added
// their earlier mail has to be looked for.

const MOST = 250;

/** Looks for earlier mail with a contact in every connected mailbox. Returns how many messages were added. */
export async function findPastMail(
  workspaceId: string,
  contactId: string,
  deadline: number,
): Promise<{ found: number } | { error: string }> {
  const [contact] = await db
    .select({ email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.workspaceId, workspaceId)));
  if (!contact?.email) return { error: "That contact has no email address." };
  const address = cleanAddress(contact.email);
  const boxes = await db
    .select()
    .from(mailboxes)
    .where(and(eq(mailboxes.workspaceId, workspaceId), eq(mailboxes.status, "active")));
  if (boxes.length === 0) return { error: "No mailbox is connected. Connect yours in Settings, Connections." };

  const us = await loadUs(workspaceId);
  let found = 0;
  let problem: string | null = null;
  for (const box of boxes) {
    if (Date.now() >= deadline) break;
    try {
      const graph = new GraphClient(box.id, deadline);
      const envelopes = await search(graph, address);
      for (let i = 0; i < envelopes.length && Date.now() < deadline; i += 50) {
        found += (await ingest(box, graph, envelopes.slice(i, i + 50), us)).stored;
      }
    } catch (error) {
      const known = error instanceof GraphError || error instanceof MailboxUnavailable || error instanceof TokenError;
      if (!known) throw error;
      problem = error.message;
    }
  }
  await attachContacts(workspaceId, [contactId]);
  return found === 0 && problem ? { error: problem } : { found };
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
