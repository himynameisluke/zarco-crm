/** The choices when a deal is marked as lost. */
export const LOST_REASONS = [
  "Price",
  "Competitor",
  "Timing",
  "No decision",
  "Went in-house",
  "Not a fit",
  "Other",
] as const;

// For reasons written as free text, by an assistant or before there were
// choices. The first match wins, so "went with a cheaper rival" is a competitor.
const PATTERNS: [(typeof LOST_REASONS)[number], RegExp][] = [
  ["Competitor", /competitor|rival|incumbent|another (vendor|agency|provider|supplier)|went with/i],
  ["Price", /price|pricing|expensive|cost|budget|too (high|much)|cheaper/i],
  ["Went in-house", /in.?house|internally|build.*(themselves|own)|diy/i],
  ["Timing", /timing|not (now|ready)|next (year|quarter)|revisit|postpone|delay/i],
  ["No decision", /no decision|went (quiet|cold)|ghost|no response|stalled|never (replied|responded)/i],
  ["Not a fit", /not (a|the right) fit|missing (a )?feature|does not (do|support)|doesn't (do|support)/i],
];

export const NO_REASON = "Not recorded";

/** Which choice a stored reason belongs to. "Price: over by £2,000" belongs to Price. */
export function bucketLostReason(reason: string | null | undefined): string {
  const text = (reason ?? "").trim();
  if (!text) return NO_REASON;
  const chosen = LOST_REASONS.find((r) => text === r || text.startsWith(`${r}: `));
  return chosen ?? PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? "Other";
}

/** A choice and the detail typed beside it, as they are stored. */
export function lostReasonText(choice: string, detail: string): string {
  const more = detail.trim();
  return more ? `${choice}: ${more}` : choice;
}

/** The reverse of lostReasonText, to fill in the form again. */
export function splitLostReason(reason: string | null | undefined): { choice: string; detail: string } {
  const text = (reason ?? "").trim();
  const choice = bucketLostReason(text);
  if (choice === NO_REASON) return { choice: "", detail: "" };
  if (text === choice) return { choice, detail: "" };
  return { choice, detail: text.startsWith(`${choice}: `) ? text.slice(choice.length + 2) : text };
}
