import type { Writable } from "node:stream";
import { stringStream, type CheerioAPI } from "cheerio";

// Browsers stop nesting at 512, so no page made for people goes deeper.
const MAX_DEPTH = 500;
const CHUNK = 8_192;

type Node = { parent: Node | null; next: Node | null; firstChild?: Node | null; lastChild?: Node | null };

/**
 * Reads a page from a site we know nothing about, or gives null if it is
 * nested too deep to be a real one. The time a parser needs grows with the
 * depth, so a small page of nothing but opening tags could keep the server
 * busy for minutes. It is fed in pieces, to stop as soon as that shows.
 */
export function parseHtml(html: string): Promise<CheerioAPI | null> {
  return new Promise((resolve, reject) => {
    const stream = stringStream({}, (error, $) => {
      if (error) reject(error);
      else resolve(depth($.root()[0] as unknown as Node) > MAX_DEPTH ? null : $);
    }) as Writable & { document: Node };

    for (let at = 0; at < html.length; at += CHUNK) {
      stream.write(html.slice(at, at + CHUNK));
      if (openDepth(stream.document) > MAX_DEPTH) return resolve(null);
    }
    stream.end();
  });
}

/** How deep the parser is now: what comes next goes inside the last thing it opened. */
function openDepth(document: Node): number {
  let levels = 0;
  for (let node = document.lastChild; node; node = node.lastChild) levels++;
  return levels;
}

function depth(root: Node): number {
  let deepest = 0;
  let level = 0;
  let node: Node | null = root;
  while (node) {
    deepest = Math.max(deepest, level);
    if (node.firstChild) {
      node = node.firstChild;
      level++;
      continue;
    }
    while (node && !node.next) {
      node = node === root ? null : node.parent;
      level--;
    }
    node = node?.next ?? null;
  }
  return deepest;
}
