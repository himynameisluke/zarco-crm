import "server-only";

import { campaignsJob } from "@/lib/marketing/campaigns-job";
import { sequencesJob } from "@/lib/marketing/sequences-job";

import type { Job } from "./types";

/** Every background job. /api/cron runs the ones that are due, in this order. */
export const JOBS: Job[] = [
  sequencesJob,
  // Last: a big campaign uses whatever time is left.
  campaignsJob,
];
