import type { mailboxes } from "@/lib/db/schema";

// A sequence stops when somebody answers. That is only true while we can see
// the answers, so nobody gets their next step from a mailbox that has not been
// read lately. Pure.

const READ_WITHIN_MS = 30 * 60_000;

type Box = Pick<typeof mailboxes.$inferSelect, "status" | "lastError" | "lastSyncedAt">;

/** What came of starting people on a sequence, or what they should know first. */
export type StartQuestion = { title: string; points: string[]; confirmLabel: string };
export type StartAnswer = { error?: string; message?: string; ask?: StartQuestion };

/** What to know of a sequence that goes through Resend, for whoever starts somebody on it. */
export const RESEND_IS_BLIND =
  "This goes through Resend, as you have no mailbox connected. Replies go to your own inbox, where the CRM cannot see them, so the sequence carries on after somebody answers. Stop it for them yourself, or connect your mailbox first.";

/** Why steps from a mailbox wait, to go after its name in a sentence. Null if they can go. */
export function whyItWaits(box: Box | null, now: number = Date.now()): string | null {
  if (!box || box.status === "disconnected") return "is not connected";
  if (box.status === "needs_reconnect") return "has to be connected again";
  if (box.status === "paused") return "is paused";
  if (box.lastError) return "could not be read the last time";
  if (!box.lastSyncedAt || now - box.lastSyncedAt.getTime() > READ_WITHIN_MS) return "has not been read in the last half hour";
  return null;
}
