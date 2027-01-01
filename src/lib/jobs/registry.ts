import "server-only";

import { companyFactsJob } from "@/lib/enrichment";

import type { Job } from "./types";

/** Every background job. /api/cron runs the ones that are due, in this order. */
export const JOBS: Job[] = [companyFactsJob];
