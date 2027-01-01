import "server-only";

import { contactScoresJob } from "@/lib/crm/score-refresh";
import { mailboxSyncJob } from "@/lib/email/sync";
import { companyFactsJob } from "@/lib/enrichment";
import { licensingSync } from "@/lib/licensing/job";
import { campaignsJob } from "@/lib/marketing/campaigns-job";
import { sequencesJob } from "@/lib/marketing/sequences-job";
import { renewalsJob } from "@/lib/renewals/job";
import { taskRemindersJob } from "@/lib/tasks/reminders";

import { housekeeping } from "./housekeeping";
import type { Job } from "./types";

/** Every background job. /api/cron runs the ones that are due, in this order. */
export const JOBS: Job[] = [
  taskRemindersJob,
  licensingSync,
  renewalsJob,
  // Before the sequences, so that somebody who has answered is not sent the next step.
  mailboxSyncJob,
  sequencesJob,
  contactScoresJob,
  companyFactsJob,
  housekeeping,
  // Last: a big campaign uses whatever time is left.
  campaignsJob,
];
