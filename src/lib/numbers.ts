// Every number that a person types, or that comes from a spreadsheet, is read
// here, so that no field guesses what a comma means.

/**
 * "1,250.50" as "1250.50", or null when it is not a number or could be read two
 * ways. Commas and spaces only count as marking thousands, in the right places:
 * "12,50" is twelve and a half to some people and a slip for 1,250 to others, so
 * it is refused and the field says what it takes.
 */
export function plainNumber(text: string): string | null {
  const typed = text.trim();
  if (!/\d/.test(typed) || !/^(\d+|\d{1,3}([,\s])\d{3}(\2\d{3})*)?(\.\d*)?$/.test(typed)) return null;
  return typed.replace(/[,\s]/g, "");
}

/** The same for an amount of money, which may have its sign in front or behind. */
export const plainAmount = (text: string): string | null => plainNumber(text.trim().replace(/^[£$€]|[£$€]$/g, ""));

/** "17.5" or "17.5%" as 17.5. Null unless it is from 0 to 100 with at most 2 decimals. */
export function readPercent(text: string): number | null {
  const number = plainNumber(text.trim().replace(/%$/, ""));
  if (number === null || !/^\d{1,3}(\.\d{1,2})?$/.test(number)) return null;
  return Number(number) <= 100 ? Number(number) : null;
}
