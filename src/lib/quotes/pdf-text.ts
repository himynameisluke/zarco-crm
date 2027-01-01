/** How wide a character is, as a share of the font's size. Undefined if no font has it. */
export type Measure = (character: string) => number | undefined;

const MISSING = "□";
/** Pictures, and the marks that join them or take no room. */
const LEFT_OUT = /\p{Cc}|\p{Extended_Pictographic}|[\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}\u200b-\u200d\u2060\ufe0e\ufe0f\ufeff]/u;
/** Chinese and Japanese, which may break after any character. */
const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/**
 * Text the fonts can draw. Pictures such as 🎉 are left out. A letter that none
 * of the fonts has becomes an empty box, because the renderer would otherwise
 * draw some other letter in its place.
 */
export function drawable(text: string, measure: Measure): string {
  const plain = text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\t\u00a0]/g, " ");
  return Array.from(plain, (c) => {
    if (c === "\n") return c;
    if (LEFT_OUT.test(c) && !/[©®™]/.test(c)) return "";
    return measure(c) === undefined ? MISSING : c;
  }).join("");
}

/** What a line may be broken between: words, the spaces after them, and single Chinese or Japanese characters. */
function pieces(paragraph: string): string[] {
  const list: string[] = [];
  for (const c of Array.from(paragraph)) {
    const last = list.at(-1);
    const joins = last !== undefined && !CJK.test(c) && !CJK.test(last) && (c === " ") === (last.at(-1) === " ");
    if (joins) list[list.length - 1] += c;
    else list.push(c);
  }
  return list;
}

/**
 * Puts a line break wherever text has to wrap to fit `width`. The PDF renderer
 * can do this itself, but it knows nothing of Chinese, and it puts a hyphen
 * into any word it has to split, such as a web address.
 */
export function wrapText(text: string, width: number, size: number, measure: Measure): string {
  const widthOf = (piece: string) => Array.from(piece).reduce((sum, c) => sum + (measure(c) ?? 0) * size, 0);
  return text
    .split("\n")
    .map((paragraph) => {
      const lines: string[] = [];
      let line = "";
      let used = 0;
      const endLine = () => {
        lines.push(line.trimEnd());
        line = "";
        used = 0;
      };
      for (const piece of pieces(paragraph)) {
        const wide = widthOf(piece);
        const isSpace = piece[0] === " ";
        if (used + wide <= width || isSpace) {
          line += piece;
          used += wide;
          continue;
        }
        if (line) endLine();
        if (wide <= width) {
          line = piece;
          used = wide;
          continue;
        }
        // A word wider than the line is split where the line ends.
        for (const c of Array.from(piece)) {
          const w = widthOf(c);
          if (line && used + w > width) endLine();
          line += c;
          used += w;
        }
      }
      endLine();
      return lines.join("\n");
    })
    .join("\n");
}
