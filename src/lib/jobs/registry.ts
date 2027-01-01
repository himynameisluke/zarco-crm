import "server-only";

import { contactScoresJob } from "@/lib/crm/score-refresh";
import { mailboxSyncJob } from "@/lib/email/sync";
import { companyFactsJob } from "@/lib/enrichment";
import { campaignsJob } from "@/lib/marketing/campaigns-job";
import { sequencesJob } from "@/lib/marketing/sequences-job";

import type { Job } from "./types";

/** Every background job. /api/cron runs the ones that are due, in this order. */
export const JOBS: Job[] = [
  // Before the sequences, so that somebody who has answered is not sent the next step.
  mailboxSyncJob,
  sequencesJob,
  contactScoresJob,
  companyFactsJob,
  // Last: a big campaign uses whatever time is left.
  campaignsJob,
];
