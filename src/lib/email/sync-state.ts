import { z } from "zod";

// The shape of mailboxes.sync_state. Anything in it that does not fit is
// dropped and the sync starts that part again, which is always safe.

const folder = z.object({
  /** Where to carry on: a nextLink in the middle of a round, a deltaLink between rounds. */
  link: z.string(),
  /** True once the first round is over. Until then every message is new to us. */
  caughtUp: z.boolean(),
});

const meeting = z.object({
  id: z.string(),
  title: z.string(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  attendees: z.array(z.object({ email: z.string(), name: z.string().nullish() })),
  contactId: z.string().nullable(),
  organizationId: z.string().nullable(),
  joinUrl: z.string().nullable(),
});
export type StoredMeeting = z.infer<typeof meeting>;

const syncState = z.object({
  inbox: folder.optional().catch(undefined),
  sentitems: folder.optional().catch(undefined),
  /** Meetings that ended before this are in the timeline already. */
  calendarLoggedTo: z.iso.datetime().optional().catch(undefined),
  upcoming: z.array(meeting).catch([]).default([]),
  /** Conversations somebody took out of the CRM, by Microsoft's id. They stay out. */
  removed: z.array(z.string()).catch([]).default([]),
  /** Held by whichever run is syncing the mailbox, so that no two do it at once. */
  lockedUntil: z.iso.datetime().optional().catch(undefined),
  /** Microsoft asked us to leave the mailbox alone until then. */
  notBefore: z.iso.datetime().optional().catch(undefined),
  /** When it was last its turn, whatever came of it. The one that has waited longest goes first. */
  triedAt: z.iso.datetime().optional().catch(undefined),
  /** Since when no run has got to the end without trouble. */
  failingSince: z.iso.datetime().nullish().catch(undefined),
  /** Messages Microsoft will not hand over, by its id, each with when that began. */
  unreadable: z.record(z.string(), z.iso.datetime()).catch({}).default({}),
});
export type SyncState = z.infer<typeof syncState>;
export type Folder = "inbox" | "sentitems";

export function readSyncState(stored: unknown): SyncState {
  const parsed = syncState.safeParse(stored ?? {});
  return parsed.success ? parsed.data : { upcoming: [], removed: [], unreadable: {} };
}
