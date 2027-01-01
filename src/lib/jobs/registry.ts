import "server-only";

import { companyFactsJob } from "@/lib/enrichment";
import { campaignsJob } from "@/lib/marketing/campaigns-job";
import { sequencesJob } from "@/lib/marketing/sequences-job";

import type { Job } from "./types";

/** Every background job. /api/cron runs the ones that are due, in this order. */
export const JOBS: Job[] = [
  sequencesJob,
  companyFactsJob,
  // Last: a big campaign uses whatever time is left.
  campaignsJob,
];
