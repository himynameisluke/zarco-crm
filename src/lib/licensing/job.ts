import "server-only";

import { workspacesWith } from "@/lib/integrations/store";
import type { Job } from "@/lib/jobs/types";

import { syncLicensing } from "./sync";

export const LICENSING_JOB = "licensing-sync";

export const licensingSync: Job = {
  name: LICENSING_JOB,
  description: "Copies accounts, usage, alerts and invoices from the licensing portal.",
  everyMinutes: 15,
  async run({ hasTime }) {
    const counts = { workspaces: 0, accounts: 0, invoices: 0, failed: 0 };
    for (const workspaceId of await workspacesWith("licensing")) {
      if (!hasTime()) break;
      try {
        const result = await syncLicensing(workspaceId);
        if ("skipped" in result) continue;
        counts.workspaces += 1;
        counts.accounts += result.accounts;
        counts.invoices += result.invoices;
      } catch (error) {
        // One workspace's trouble is not the next one's.
        counts.failed += 1;
        console.error("licensing sync failed", workspaceId, error);
      }
    }
    return counts;
  },
};
