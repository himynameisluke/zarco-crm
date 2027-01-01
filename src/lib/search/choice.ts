// What the keyboard takes from a list of results. Pure.

/**
 * What Enter takes when it was pressed before the results were there: the one
 * that is exactly what was typed, or the only one. Otherwise nothing, so that
 * somebody sees the list before they choose from it.
 */
export function awaitedChoice<T>(found: readonly T[], isExact: (option: T) => boolean): T | null {
  const exact = found.filter(isExact);
  if (exact.length === 1) return exact[0];
  return found.length === 1 ? found[0] : null;
}

/** Where an arrow key goes in a list that runs round. Below 0 is above the first, where nothing is marked. */
export function nextRow(at: number, rows: number, key: "ArrowDown" | "ArrowUp"): number {
  if (rows === 0) return 0;
  return key === "ArrowDown" ? (at + 1) % rows : at <= 0 ? rows - 1 : at - 1;
}
