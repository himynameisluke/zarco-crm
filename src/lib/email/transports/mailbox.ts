import "server-only";

import type { EmailTransport } from "@/lib/email/transport";

/** Sends from a person's own connected mailbox. Null if it is not connected. */
export async function getMailboxTransport(
  _workspaceId: string,
  _mailboxId: string,
): Promise<EmailTransport | null> {
  return null;
}
