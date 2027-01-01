import "server-only";

import { taskRemindersJob } from "@/lib/tasks/reminders";

import type { Job } from "./types";

/** Every background job. /api/cron runs the ones that are due, in this order. */
export const JOBS: Job[] = [taskRemindersJob];
