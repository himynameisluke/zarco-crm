const SPECIAL: Record<string, string> = { todo: "To do", organization: "Company", msp: "MSP" };

/** A stored code as words on a page: "in_progress" is "In progress". */
export function codeWords(code: string): string {
  const words = SPECIAL[code] ?? code.replaceAll("_", " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
