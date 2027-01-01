// Comparing and tidying company names. Pure.

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Words that say what sort of body it is, not who it is. */
const LEGAL = new Set([
  "limited", "ltd", "llp", "lp", "plc", "cic", "cio", "inc", "incorporated", "llc", "corp", "corporation", "company",
  "gmbh", "ag", "bv", "nv", "sa", "sarl", "srl", "spa", "ab", "as", "oy", "pty",
]);

/** The words of a name, without accents, punctuation or a leading "the". */
export function nameWords(name: string): string[] {
  const words = fold(name)
    .replace(/&|\+/g, " and ")
    .replace(/['’.]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return words[0] === "the" && words.length > 1 ? words.slice(1) : words;
}

/** What makes a name distinct: its words without "Ltd", "LLP" and the like at the end. */
export function coreWords(name: string): string[] {
  const words = nameWords(name);
  while (words.length > 1 && LEGAL.has(words.at(-1)!)) words.pop();
  if (words.length > 1 && words.at(-1) === "and") words.pop();
  return words;
}

/** How alike two company names are: 2 the same apart from "Ltd", 1 one begins with the other, 0 different. */
export function nameMatch(a: string, b: string): 0 | 1 | 2 {
  const [x, y] = [coreWords(a), coreWords(b)];
  if (x.length === 0 || y.length === 0) return 0;
  if (x.join(" ") === y.join(" ") || x.join("") === y.join("")) return 2;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((word, i) => word === long[i]) ? 1 : 0;
}

const SMALL = new Set(["and", "of", "the", "for", "in", "on", "at", "to", "by"]);
const CAPITALS = new Set([
  "llp", "lp", "plc", "cic", "cio", "uk", "gb", "usa", "us", "eu", "it", "ict", "msp", "nhs", "hr", "ai", "tv", "pr", "bbc", "ii", "iii", "iv",
]);

/** Companies House shouts: "MERIDIAN LEGAL (UK) LLP" as "Meridian Legal (UK) LLP". Mixed case is left alone. */
export function tidyCase(name: string): string {
  if (name !== name.toUpperCase()) return name;
  let first = true;
  return name.toLowerCase().replace(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu, (word) => {
    const start = first;
    first = false;
    // No vowels, so probably initials: "JCB", "DHL".
    if (CAPITALS.has(word) || (/^[^aeiouy\d]{2,4}$/.test(word) && word !== "ltd" && word !== "st" && word !== "mr" && word !== "dr")) {
      return word.toUpperCase();
    }
    if (!start && SMALL.has(word)) return word;
    const capital = word[0].toUpperCase() + word.slice(1);
    return capital.replace(/^(\p{Lu}['’])(\p{Ll})/u, (_, start: string, next: string) => start + next.toUpperCase());
  });
}

/** "SMITH, Jane Anne" as "Jane Anne Smith". */
export function tidyPerson(name: string): string {
  const [surname, forenames] = name.split(",", 2).map((part) => part.trim());
  const proper = (text: string) =>
    text === text.toUpperCase()
      ? text
          .toLowerCase()
          .replace(/(^|[\s'’-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())
          .replace(/\bMc(\p{L})/gu, (_, letter: string) => `Mc${letter.toUpperCase()}`)
      : text;
  return forenames ? `${forenames} ${proper(surname)}` : tidyCase(name);
}
