import "server-only";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailMessages } from "@/lib/db/schema";
import { GraphClient, GraphError } from "@/lib/microsoft/graph";

// Files that came with an email. They stay in the mailbox: the CRM shows their
// names and passes them on when somebody asks for one.

type GraphAttachment = {
  id: string;
  name?: string;
  size?: number;
  contentType?: string;
  isInline?: boolean;
  contentId?: string | null;
  "@odata.type"?: string;
};

export type Attachment = {
  id: string;
  name: string;
  size: number;
  /** False for a link to a file in OneDrive or an attached email, which Graph does not hand over as a file. */
  canDownload: boolean;
};

const INLINE_LIMIT = 3_000_000;

async function findMessage(workspaceId: string, messageId: string) {
  const [message] = await db
    .select({ mailboxId: emailMessages.mailboxId, providerMessageId: emailMessages.providerMessageId })
    .from(emailMessages)
    .where(and(eq(emailMessages.id, messageId), eq(emailMessages.workspaceId, workspaceId)));
  return message ?? null;
}

async function list(graph: GraphClient, providerMessageId: string): Promise<GraphAttachment[]> {
  const page = await graph.get<{ value: GraphAttachment[] }>(
    `/me/messages/${encodeURIComponent(providerMessageId)}/attachments`,
    { query: { $select: "id,name,size,contentType,isInline" } },
  );
  return page.value;
}

/** The files on a message, leaving out the pictures inside it. Null if there is no such message. */
export async function listAttachments(workspaceId: string, messageId: string): Promise<Attachment[] | null> {
  const message = await findMessage(workspaceId, messageId);
  if (!message) return null;
  const graph = new GraphClient(message.mailboxId, Date.now() + 10_000);
  return (await list(graph, message.providerMessageId))
    .filter((a) => !a.isInline)
    .map((a) => ({
      id: a.id,
      name: a.name || "Unnamed file",
      size: a.size ?? 0,
      canDownload: a["@odata.type"] !== "#microsoft.graph.referenceAttachment",
    }));
}

/** The pictures inside a message, by the lower-case content id its HTML names them by, as data: addresses. */
export async function inlineImages(workspaceId: string, messageId: string): Promise<Map<string, string>> {
  const images = new Map<string, string>();
  const message = await findMessage(workspaceId, messageId);
  if (!message) return images;
  const graph = new GraphClient(message.mailboxId, Date.now() + 15_000);
  const path = `/me/messages/${encodeURIComponent(message.providerMessageId)}/attachments`;
  const wanted = (await list(graph, message.providerMessageId)).filter(
    (a) => a.isInline && /^image\/(png|jpe?g|gif|webp|bmp)$/i.test(a.contentType ?? "") && (a.size ?? 0) <= INLINE_LIMIT,
  );
  for (const a of wanted.slice(0, 20)) {
    // The content id is only given for one attachment at a time.
    const whole = await graph.get<GraphAttachment & { contentBytes?: string }>(`${path}/${encodeURIComponent(a.id)}`);
    if (whole.contentId && whole.contentBytes) {
      images.set(whole.contentId.replace(/^<|>$/g, "").toLowerCase(), `data:${a.contentType};base64,${whole.contentBytes}`);
    }
  }
  return images;
}

/** One file, ready to pass on, or null if it is not there. */
export async function openAttachment(workspaceId: string, messageId: string, attachmentId: string) {
  const message = await findMessage(workspaceId, messageId);
  if (!message) return null;
  const graph = new GraphClient(message.mailboxId, Date.now() + 30_000);
  const path = `/me/messages/${encodeURIComponent(message.providerMessageId)}/attachments/${encodeURIComponent(attachmentId)}`;
  try {
    const { name } = await graph.get<GraphAttachment>(path, { query: { $select: "name" } });
    const file = await graph.send(`${path}/$value`);
    return { name: name || "file", body: file.body };
  } catch (error) {
    if (error instanceof GraphError && error.status === 404) return null;
    throw error;
  }
}
