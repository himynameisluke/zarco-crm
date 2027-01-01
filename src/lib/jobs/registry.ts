import "server-only";

import { mailboxSyncJob } from "@/lib/email/sync";

import type { Job } from "./types";

/** Every background job. /api/cron runs the ones that are due, in this order. */
export const JOBS: Job[] = [mailboxSyncJob];
