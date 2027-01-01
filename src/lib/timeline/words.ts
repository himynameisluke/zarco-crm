import { codeWords } from "@/lib/code-words";

/**
 * A title as it reads on a page. Changes of stage and status used to be
 * recorded as the codes themselves, "in_progress → completed".
 */
export function plainTitle(title: string | null): string | null {
  const [, from, to] = /^([a-z]+(?:_[a-z]+)*) → ([a-z]+(?:_[a-z]+)*)$/.exec(title ?? "") ?? [];
  return from ? `Moved from ${codeWords(from)} to ${codeWords(to)}` : title;
}
