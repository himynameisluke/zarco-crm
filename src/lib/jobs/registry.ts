import "server-only";

import { licensingSync } from "@/lib/licensing/job";
import { renewalsJob } from "@/lib/renewals/job";

import type { Job } from "./types";

/** Every background job. /api/cron runs the ones that are due, in this order. */
export const JOBS: Job[] = [licensingSync, renewalsJob];
