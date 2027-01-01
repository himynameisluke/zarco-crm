import "server-only";
import { convert } from "html-to-text";
import sanitizeHtml from "sanitize-html";

const TEXT_TAGS = [
  "p", "br", "div", "span", "a", "b", "strong", "i", "em", "u", "s", "small", "sub", "sup",
  "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "hr",
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "center", "font", "img",
];

const SAFE_STYLE = {
  "*": {
    color: [/^[#a-z0-9(),.%\s]+$/i],
    "background-color": [/^[#a-z0-9(),.%\s]+$/i],
    "text-align": [/^(left|right|center|justify)$/],
    "font-weight": [/^(bold|normal|\d{3})$/],
    "font-style": [/^(italic|normal)$/],
    "text-decoration": [/^(underline|line-through|none)$/],
    "font-size": [/^\d+(\.\d+)?(px|pt|em|rem|%)$/],
    "line-height": [/^\d+(\.\d+)?(px|pt|em|rem|%)?$/],
    "font-family": [/^[\w\s,'"-]+$/],
    margin: [/^[\d.\spxemt%auto-]+$/],
    padding: [/^[\d.\spxemt%]+$/],
    border: [/^[\w\s#.,()-]+$/],
    "border-radius": [/^\d+(px|%)$/],
    display: [/^(block|inline-block|inline)$/],
    "max-width": [/^\d+(px|%)$/],
    width: [/^\d+(px|%)$/],
  },
};

/** What we write ourselves: the editor's output, before it is stored or sent. */
export function sanitizeOutgoing(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: TEXT_TAGS,
    allowedAttributes: {
      a: ["href", "title"],
      img: ["src", "alt", "width", "height"],
      td: ["colspan", "rowspan", "align", "valign", "width"],
      th: ["colspan", "rowspan", "align", "valign", "width"],
      table: ["width", "cellpadding", "cellspacing", "border", "align"],
      "*": ["style"],
    },
    allowedStyles: SAFE_STYLE,
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["https", "data"] },
    allowProtocolRelative: false,
  });
}

/**
 * An email somebody sent us, made safe to show. Scripts, forms, styles sheets
 * and frames go. Remote images are replaced unless `images` is true, because
 * loading one tells the sender their email was read. Show the result inside a
 * sandboxed iframe as well (components/email/message-body): this is the first
 * of two locks.
 */
export function sanitizeIncoming(
  html: string,
  { images = false }: { images?: boolean } = {},
): { html: string; blockedImages: number } {
  let blockedImages = 0;
  const clean = sanitizeHtml(html, {
    allowedTags: TEXT_TAGS,
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      img: ["src", "alt", "width", "height"],
      td: ["colspan", "rowspan", "align", "valign", "width", "bgcolor"],
      th: ["colspan", "rowspan", "align", "valign", "width", "bgcolor"],
      table: ["width", "cellpadding", "cellspacing", "border", "align", "bgcolor"],
      font: ["color", "size", "face"],
      "*": ["style"],
    },
    allowedStyles: SAFE_STYLE,
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["https", "http", "data"] },
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer nofollow" },
      }),
      img: (tagName, attribs) => {
        if (images || attribs.src?.startsWith("data:image/")) return { tagName, attribs };
        blockedImages += 1;
        return { tagName: "span", attribs: {}, text: attribs.alt ? `[${attribs.alt}]` : "" };
      },
    },
  });
  return { html: clean, blockedImages };
}

/** The plain-text half of an email, and the source of every snippet. */
export function htmlToText(html: string): string {
  return convert(html, {
    wordwrap: false,
    selectors: [
      { selector: "img", format: "skip" },
      { selector: "a", options: { hideLinkHrefIfSameAsText: true, ignoreHref: false } },
      ...["h1", "h2", "h3", "h4", "h5", "h6"].map((selector) => ({
        selector,
        options: { uppercase: false },
      })),
    ],
  }).trim();
}

/** The first line or two, for lists. */
export function snippetOf(text: string, length = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, length - 1).trimEnd()}…` : flat;
}
