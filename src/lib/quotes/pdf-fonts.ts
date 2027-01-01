import "server-only";
import path from "node:path";

import { Font } from "@react-pdf/renderer";

import { drawable, wrapText, type Measure } from "./pdf-text";

// next.config.ts ships this folder with the two PDF routes.
const file = (name: string) => path.join(process.cwd(), "src/lib/quotes/fonts", name);

let registered = false;

function register() {
  if (registered) return;
  registered = true;
  Font.register({ family: "Corben", src: file("Corben-Regular.ttf") });
  Font.register({
    family: "Figtree",
    fonts: [
      { src: file("Figtree-Regular.ttf"), fontWeight: 400 },
      { src: file("Figtree-Bold.ttf"), fontWeight: 700 },
    ],
  });
  Font.register({ family: "Noto Sans", src: file("NotoSans-Regular.ttf") });
  Font.register({ family: "Noto Sans SC", src: file("NotoSansSC-Regular.ttf") });
  // Lines are broken by wrapText, so the renderer must not split words itself.
  Font.registerHyphenationCallback((word) => [word]);
}

/** Our own font first, then one for other alphabets, then Chinese and Japanese. */
const STACKS = {
  regular: [{ fontFamily: "Figtree", fontWeight: 400 }, { fontFamily: "Noto Sans" }, { fontFamily: "Noto Sans SC" }],
  bold: [{ fontFamily: "Figtree", fontWeight: 700 }, { fontFamily: "Noto Sans" }, { fontFamily: "Noto Sans SC" }],
  title: [{ fontFamily: "Corben" }, { fontFamily: "Noto Sans" }, { fontFamily: "Noto Sans SC" }],
} as const;
export type Face = keyof typeof STACKS;

/** Reads the fonts from disk, the first time only. The PDF's text cannot be measured before. */
export async function loadPdfFonts(): Promise<void> {
  register();
  await Promise.all(Object.values(STACKS).flatMap((stack) => stack.map((font) => Font.load(font))));
}

const measureWith =
  (face: Face): Measure =>
  (character) => {
    const code = character.codePointAt(0);
    if (code === undefined) return undefined;
    for (const font of STACKS[face]) {
      const { data } = Font.getFont(font);
      if (data?.hasGlyphForCodePoint(code)) return data.glyphForCodePoint(code).advanceWidth / data.unitsPerEm;
    }
    return undefined;
  };

/** Text somebody typed, made ready for the PDF: what the fonts can draw, in lines that fit `width`. */
export function fitText(text: string, { width, size, face }: { width: number; size: number; face: Face }) {
  const measure = measureWith(face);
  return {
    // A point to spare, because the renderer rounds.
    text: wrapText(drawable(text, measure), width - 1, size, measure),
    fontFamily: STACKS[face].map((font) => font.fontFamily),
  };
}
