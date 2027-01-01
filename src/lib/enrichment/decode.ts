/**
 * The text of a page, whatever character set it claims. Pages often declare
 * the wrong one. Bytes that are valid UTF-8 are UTF-8 (other encodings almost
 * never happen to be), and the declaration is believed only when they are not.
 */
export function decodeText(body: Uint8Array, contentType = "", truncated = false): string {
  if (body[0] === 0xff && body[1] === 0xfe) return decode(body, "utf-16le");
  if (body[0] === 0xfe && body[1] === 0xff) return decode(body, "utf-16be");
  try {
    // "stream" forgives a character cut in half at the end, by the size limit.
    return new TextDecoder("utf-8", { fatal: true }).decode(body, { stream: truncated });
  } catch {
    const head = Buffer.from(body.subarray(0, 2048)).toString("latin1");
    const label =
      /charset\s*=\s*["']?\s*([\w-]+)/i.exec(contentType)?.[1] ??
      /<meta[^>]{0,200}charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1] ??
      /<\?xml[^>]{0,200}encoding\s*=\s*["']([\w-]+)/i.exec(head)?.[1];
    // It is not UTF-8, so a page that says so is wrong.
    return decode(body, !label || /^utf-?8$/i.test(label) ? "windows-1252" : label);
  }
}

function decode(body: Uint8Array, label: string): string {
  try {
    return new TextDecoder(label).decode(body);
  } catch {
    return new TextDecoder("windows-1252").decode(body);
  }
}
