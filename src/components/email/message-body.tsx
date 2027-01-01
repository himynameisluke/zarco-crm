"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Ellipsis, ImageOff, Loader2 } from "lucide-react";
import { toast } from "sonner";

import type { ReadableMessage } from "@/lib/email/message-view";

const STYLE = `
  html, body { margin: 0; padding: 0; background: #fff; }
  body { display: flow-root; color: #2b1b0e; font: 14px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; overflow-wrap: anywhere; overflow-x: auto; overflow-y: hidden; }
  img { max-width: 100%; height: auto; }
  a { color: #1b659f; }
  p { margin: 0 0 .85em; }
  blockquote { margin: 0 0 .85em; padding-left: 1em; border-left: 3px solid #ddd; color: #6a5644; }
  pre { white-space: pre-wrap; }
  table { max-width: 100%; }
  .quoted { margin-top: 1em; padding-left: 1em; border-left: 3px solid #e5ddd3; }
`;

/** The page inside the frame. Its policy lets nothing run and, unless asked, nothing load from the web. */
function frameHtml(body: string, quoted: string | null, images: boolean): string {
  const policy = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${images ? " https: http:" : ""}`;
  return (
    `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">` +
    `<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width"><style>${STYLE}</style></head>` +
    `<body>${body}${quoted ? `<div class="quoted">${quoted}</div>` : ""}</body></html>`
  );
}

type MessageBodyProps = {
  message: ReadableMessage;
  /** What the frame holds, for screen readers: "Email from Jo Smith". */
  title: string;
  /** Fetches the message again with its pictures. */
  loadImages: () => Promise<{ body: string; quoted: string | null } | { error: string }>;
};

/**
 * Shows an email from outside. The HTML has been cleaned already
 * (readableMessage); the frame is the second lock. Its sandbox allows no
 * scripts, so it is safe to let us, the page round it, measure its height.
 */
export function MessageBody({ message, title, loadImages }: MessageBodyProps) {
  const [withImages, setWithImages] = useState<{ body: string; quoted: string | null } | null>(null);
  const [showQuoted, setShowQuoted] = useState(false);
  const [loading, start] = useTransition();
  const { body, quoted } = withImages ?? message;

  function showImages() {
    start(async () => {
      const result = await loadImages();
      if ("error" in result) toast.error(result.error);
      else setWithImages(result);
    });
  }

  return (
    <div className="grid grid-cols-1 gap-3">
      {message.blockedImages > 0 && !withImages ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-sunken px-3 py-2 text-[13px] text-ink-3">
          <ImageOff size={15} aria-hidden />
          Images are hidden, so the sender cannot tell that you opened this.
          <button type="button" className="link pointer-coarse:py-2" disabled={loading} onClick={showImages}>
            {loading ? <Loader2 size={13} className="mr-1 inline animate-spin" aria-hidden /> : null}
            Show images
          </button>
        </p>
      ) : null}
      <Frame html={frameHtml(body, showQuoted ? quoted : null, withImages !== null)} title={title} />
      {quoted ? (
        <div>
          <button
            type="button"
            className="btn btn-sm pointer-coarse:h-10"
            aria-expanded={showQuoted}
            onClick={() => setShowQuoted(!showQuoted)}
          >
            <Ellipsis size={15} aria-hidden />
            {showQuoted ? "Hide earlier emails" : "Show earlier emails"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Frame({ html, title }: { html: string; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(60);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let observer: ResizeObserver | undefined;
    const fit = () => {
      const page = frame.contentDocument;
      if (!page?.body) return;
      observer?.disconnect();
      const measure = () => setHeight(Math.ceil(page.body.getBoundingClientRect().height) + scrollbar(page.body));
      observer = new ResizeObserver(measure);
      observer.observe(page.body);
      measure();
    };
    // It may have loaded before this ran.
    if (frame.contentDocument?.readyState === "complete") fit();
    frame.addEventListener("load", fit);
    return () => {
      frame.removeEventListener("load", fit);
      observer?.disconnect();
    };
  }, [html]);

  return (
    <iframe
      ref={ref}
      title={title}
      srcDoc={html}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      height={height}
      className="block w-full border-0"
    />
  );
}

/** Room for the bar along the bottom of a message too wide for the page. */
const scrollbar = (body: HTMLElement) => (body.scrollWidth > body.clientWidth ? 16 : 0);
