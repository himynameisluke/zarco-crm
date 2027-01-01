import { z } from "zod";

// What the licensing sync remembers between runs, in integrations.sync_state.
// Every part has a default, so an older or empty value still reads.
const syncStateSchema = z.object({
  /** When the last complete answer was saved. */
  lastRunAt: z.string().nullable().catch(null),
  /** What was already true of each account, and since when: { account: { condition: when } }. */
  conditions: z.record(z.string(), z.record(z.string(), z.string())).catch({}),
  /** Records the portal sent that could not be read, in words for a person. */
  problems: z.array(z.string()).catch([]),
  /** Accounts and invoices that vanished too many at a time to believe, so they were kept. */
  held: z.object({ accounts: z.number(), invoices: z.number() }).catch({ accounts: 0, invoices: 0 }),
  /** Set when a person says that what is held really has gone. */
  acceptMissing: z.boolean().catch(false),
  /** When the sync started failing, until it works again. */
  failingSince: z.string().nullable().catch(null),
  /** What a person said about a contract and the licences beside it: src/lib/reports/recurring-figures.ts. */
  overlap: z.record(z.string(), z.enum(["same", "separate"])).catch({}),
});

export type SyncState = z.infer<typeof syncStateSchema>;

export function readSyncState(stored: unknown): SyncState {
  return syncStateSchema.parse(stored && typeof stored === "object" ? stored : {});
}
