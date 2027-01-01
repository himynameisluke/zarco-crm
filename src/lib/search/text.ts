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

/** Lower case, without accents or the punctuation that does not count. */
export function fold(text: string): string {
  return [...text.normalize("NFC").toLowerCase()].filter((c) => !IGNORED.includes(c)).map((c) => PLAIN.get(c) ?? c).join("");
}

/** A Postgres regular expression that finds a folded word in text as it was written. */
function pattern(word: string): string {
  return [...word]
    .map((c) => {
      const accented = ACCENTED[c];
      if (accented) return `[${c}${accented}${accented.toUpperCase().replace(/[^\p{L}]|SS/gu, "")}]`;
      return /[a-z0-9]|[^\x20-\x7e]/.test(c) ? c : `\\${c}`;
    })
    .join(`[${IGNORED}]?`);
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
