import { unknownMergeFields } from "@/lib/email/merge";

import { plural } from "./figures";

// What makes the steps of a sequence fit to run, and how to say when each one
// is due. Pure.

type Step = {
  kind: "email" | "task";
  delayDays: number;
  subject: string | null;
  bodyHtml: string | null;
  taskTitle: string | null;
};

/** What is missing from one step on its own, or null. */
export function stepProblem(step: Step): string | null {
  if (step.kind === "task") return step.taskTitle?.trim() ? null : "has nothing to do in it";
  if (!step.bodyHtml?.replace(/<[^>]*>/g, "").trim()) return "is an empty email";
  const [unknown] = unknownMergeFields(step.subject ?? "", step.bodyHtml);
  return unknown === undefined ? null : `uses {{${unknown}}}, which is not a field we know`;
}

/** Why a sequence cannot run with these steps, or null if it can. */
export function sequenceProblem(steps: Step[]): string | null {
  if (steps.length === 0) return "A sequence needs at least one step.";
  for (const [i, step] of steps.entries()) {
    const problem = stepProblem(step);
    if (problem) return `Step ${i + 1} ${problem}.`;
  }
  // Later emails with no subject are replies. The first has nothing to reply to.
  const first = steps.findIndex((s) => s.kind === "email");
  if (first >= 0 && !steps[first].subject?.trim()) return `Step ${first + 1} is the first email, so it needs a subject.`;
  return null;
}

/** "Straight away", "3 working days after step 1". */
export function whenDue(delayDays: number, index: number): string {
  const since = index === 0 ? "being added" : `step ${index}`;
  if (delayDays === 0) return index === 0 ? "As soon as somebody is added" : `Straight after ${since}`;
  return `${plural(delayDays, "working day")} after ${since}`;
}

const REASONS: Record<string, string> = {
  unsubscribed: "They opted out",
  bounced: "Their address bounced",
  complained: "They marked us as spam",
  manual: "They were opted out by hand",
  replied: "They replied",
  stopped: "Stopped by hand",
  merged: "Merged with a contact who is further along",
  unsure: "Nobody knows whether the last email went",
};

/** Why somebody is no longer in a sequence, in words. */
export const stoppedBecause = (reason: string | null) => (reason ? (REASONS[reason] ?? reason) : null);
