export type JobContext = {
  /** Stop starting new work after this. The platform ends the request soon after. */
  deadline: number;
  /** True while there is time left to start another unit of work. */
  hasTime: () => boolean;
};

export type Job = {
  /** Stored in job_runs, so do not rename one. */
  name: string;
  /** What it does, for the settings page. */
  description: string;
  everyMinutes: number;
  /**
   * Does the work and returns a few counts to record. It must be safe to run
   * again straight after a crash: assume it can stop between any two lines.
   */
  run: (context: JobContext) => Promise<Record<string, unknown> | void>;
};
