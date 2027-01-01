import { z } from "zod";

// Reads email addresses out of whatever people paste: one a line, a line from a
// spreadsheet, or the To field of an email. Pure.

export type PastedPerson = { email: string; firstName: string | null; lastName: string | null };
export type PastedAddresses = {
  people: PastedPerson[];
  /** Pieces with no address that works in them, to show back. */
  unreadable: string[];
};

export const MAX_PASTED = 5000;

const ADDRESS = /[^\s<>"',;:()[\]]+@[^\s<>"',;:()[\]]+/g;
const isEmail = (value: string) => z.string().email().max(320).safeParse(value).success;

export function parseAddresses(input: string): PastedAddresses {
  const people = new Map<string, PastedPerson>();
  const unreadable: string[] = [];
  for (const line of input.split(/\r?\n/)) {
    // "Smith, Jo, jo@x.com" is one person; "jo@x.com, al@y.com" is two.
    const pieces = (line.match(ADDRESS) ?? []).length > 1 ? line.split(/[,;\t]/) : [line];
    for (const piece of pieces) {
      if (!piece.trim()) continue;
      const email = piece.match(ADDRESS)?.[0].replace(/\.+$/, "").toLowerCase();
      if (!email || !isEmail(email)) {
        unreadable.push(piece.trim().slice(0, 100));
      } else if (!people.has(email) && people.size < MAX_PASTED) {
        people.set(email, { email, ...nameIn(piece) });
      }
    }
  }
  return { people: [...people.values()], unreadable };
}

/** Whatever is left of "Jo Smith <jo@x.com>" or "Jo,Smith,jo@x.com" once the address is gone. */
function nameIn(piece: string) {
  const words = piece
    .replace(ADDRESS, " ")
    .replace(/mailto:/gi, " ")
    .replace(/[<>"(),;:[\]\t]+/g, " ")
    .split(" ")
    .filter((word) => /\p{L}/u.test(word));
  return {
    firstName: words[0]?.slice(0, 100) ?? null,
    lastName: words.length > 1 ? words.slice(1).join(" ").slice(0, 100) : null,
  };
}
