import { deleteStaleOAuth } from "@/lib/oauth/grants";
import { deleteOldRateLimits } from "@/lib/rate-limit";

import type { Job } from "./types";

export const housekeeping: Job = {
  name: "housekeeping",
  description: "Clears out expired AI access tokens and old counters",
  everyMinutes: 24 * 60,
  async run() {
    return { accessRecords: await deleteStaleOAuth(), counters: await deleteOldRateLimits() };
  },
};
