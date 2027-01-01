import "server-only";

import { contactScoresJob } from "@/lib/crm/score-refresh";

import type { Job } from "./types";

/** Every background job. /api/cron runs the ones that are due, in this order. */
export const JOBS: Job[] = [contactScoresJob];
