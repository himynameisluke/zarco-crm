// How search compares text. Case, accents and the punctuation people leave out
// do not count: "zoe oneill" finds Zoë O'Neill, and "q0012" finds Q-0012. The
// query is turned into a regular expression that allows for them, because
// cleaning up every row in the database first takes ten times as long.

const ACCENTED: Record<string, string> = {
  a: "àáâãäåāăąæ",
  c: "çćĉċč",
  d: "ďđ",
  e: "èéêëēĕėęě",
  g: "ĝğġģ",
  h: "ĥħ",
  i: "ìíîïĩīĭįı",
  j: "ĵ",
  k: "ķ",
  l: "ĺļľŀł",
  n: "ñńņň",
  o: "òóôõöøōŏőœ",
  r: "ŕŗř",
  s: "śŝşšșß",
  t: "ţťŧț",
  u: "ùúûüũūŭůűų",
  w: "ŵ",
  y: "ýÿŷ",
  z: "źżž",
};
const PLAIN = new Map(Object.entries(ACCENTED).flatMap(([plain, accented]) => [...accented].map((letter) => [letter, plain])));
const IGNORED = "'’‘`´\"“”.,()–-";
/** An accent kept as a character of its own, which is how a Mac writes "ë" into a file. */
const LOOSE_ACCENTS = "\u0300-\u036f";

/** Lower case, without accents or the punctuation that does not count. */
export function fold(text: string): string {
  return [...text.normalize("NFC").toLowerCase()]
    .filter((c) => !IGNORED.includes(c) && !/[\u0300-\u036f]/.test(c))
    .map((c) => PLAIN.get(c) ?? c)
    .join("");
}

/** Whether two names are the same to a search: "ACME, Ltd." and "Acme Ltd" are. */
export const sameText = (a: string, b: string) => fold(a).trim().replace(/\s+/g, " ") === fold(b).trim().replace(/\s+/g, " ");

/** A Postgres regular expression that finds a folded word in text as it was written. */
function pattern(word: string): string {
  return [...word]
    .map((c) => {
      const accented = ACCENTED[c];
      if (accented) return `[${c}${accented}${accented.toUpperCase().replace(/[^\p{L}]|SS/gu, "")}]`;
      return /[a-z0-9]|[^\x20-\x7e]/.test(c) ? c : `\\${c}`;
    })
    .join(`[${LOOSE_ACCENTS}${IGNORED}]*`);
}

export type SearchTerms = {
  /** A pattern for each word. A record has to match them all, in any order. */
  words: string[];
  /** A pattern for the words one after the other, as typed. */
  phrase: string;
  /** The number, if it looks like a phone number: no spaces, no leading 0 or 44. */
  phone: string | null;
};

const MAX_LENGTH = 60;
const MAX_WORDS = 6;

/** What to look for, or null if nothing that can be searched for was typed. */
export function searchTerms(typed: string | null | undefined): SearchTerms | null {
  const clean = (typed ?? "").replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, " ").trim().slice(0, MAX_LENGTH);
  const words = fold(clean).split(/\s+/).filter(Boolean).slice(0, MAX_WORDS).map(pattern);
  if (words.length === 0) return null;
  const digits = /^[\d\s()+.-]+$/.test(clean) ? clean.replace(/\(0\)|\D/g, "").replace(/^(0044|44|0)/, "") : "";
  return { words, phrase: words.join("\\W+"), phone: digits.length >= 4 ? digits : null };
}

/** How well a record matches, best first. `matchRank` in match.ts works it out in the database. */
export const RANK = {
  /** Its name is what was typed. */
  exact: 0,
  /** Its name starts with it as whole words: "Sam Okafor" for "sam", and "Samira" after that. */
  firstWords: 1,
  start: 2,
  /** A later word of its name starts with it. */
  laterWord: 3,
  /** Somewhere in its name. */
  inside: 4,
  /** Its name has every word of it, in another order. */
  everyWord: 5,
  /** Something else about it does: an address, its company. */
  elsewhere: 6,
} as const;

/** The same for a few things already in memory. Null when it does not match. */
export function rankText(typed: string, title: string, { also = "", exact = [] }: { also?: string; exact?: readonly string[] } = {}): number | null {
  const words = fold(typed).split(/\s+/).filter(Boolean);
  const everything = fold(`${title}\n${also}`);
  if (words.length === 0 || !words.every((word) => everything.includes(word))) return null;
  if ([title, ...exact].some((text) => sameText(text, typed))) return RANK.exact;
  const name = fold(title).trim().replace(/\s+/g, " ");
  const phrase = words.join(" ");
  if (name.startsWith(`${phrase} `)) return RANK.firstWords;
  if (name.startsWith(phrase)) return RANK.start;
  if (name.includes(` ${phrase}`)) return RANK.laterWord;
  if (name.includes(phrase)) return RANK.inside;
  return words.every((word) => name.includes(word)) ? RANK.everyWord : RANK.elsewhere;
}
