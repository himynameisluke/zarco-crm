import "server-only";

import type { EmailTransport } from "@/lib/email/transport";

/** Sends bulk email through Resend. Null if the workspace has not connected it. */
export async function getResendTransport(_workspaceId: string): Promise<EmailTransport | null> {
  return null;
}
