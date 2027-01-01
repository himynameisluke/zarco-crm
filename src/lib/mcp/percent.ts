/**
 * A percentage that does not mislead: a dash when there is nothing to compare
 * with, never "0%" for something that happened or "100%" while one is missing.
 */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return "—";
  if (part <= 0) return "0%";
  if (part >= whole) return "100%";
  const rounded = Math.round((part / whole) * 100);
  return rounded === 0 ? "<1%" : `${Math.min(rounded, 99)}%`;
}
