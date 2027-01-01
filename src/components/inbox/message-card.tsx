"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Download, Forward, MoreHorizontal, Paperclip, Reply, ReplyAll } from "lucide-react";

import { messageWithImages } from "@/app/(app)/inbox/actions";
import { MessageBody } from "@/components/email/message-body";
import { PersonAvatar } from "@/components/kit/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Attachment } from "@/lib/email/attachments";
import type { ReadableMessage } from "@/lib/email/message-view";
import { cn } from "@/lib/utils";

import { useReply } from "./reply-area";

export type ShownMessage = {
  id: string;
  from: string;
  fromEmail: string;
  to: string;
  cc: string;
  sentAt: string;
  sentAgo: string;
  snippet: string;
  isRead: boolean;
  hasAttachments: boolean;
  content: ReadableMessage;
};

/** One email in a conversation. Earlier ones start closed, as a line each. */
export function MessageCard({
  message: m,
  startOpen,
  results,
}: {
  message: ShownMessage;
  startOpen: boolean;
  /** How it did, for one the CRM sent. */
  results?: ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  const { answer } = useReply();
  return (
    <article className="card overflow-hidden" aria-label={`Email from ${m.from}, ${m.sentAt}`}>
      <div className={cn("flex items-start gap-3 px-4", open ? "pt-3.5" : "py-3")}>
        <PersonAvatar name={m.from} size={32} className="mt-0.5" />
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-w-0 flex-1 rounded text-left">
          <span className="flex items-baseline gap-2">
            {m.isRead ? null : (
              <span className="dot --info self-center">
                <span className="sr-only">Unread</span>
              </span>
            )}
            <span className="truncate font-semibold">{m.from}</span>
            {open ? <span className="hidden truncate text-[13px] text-ink-3 sm:inline">{m.fromEmail}</span> : null}
            <span className="ml-auto shrink-0 text-[12.5px] text-ink-3" title={m.sentAt}>
              <span className={open ? "max-sm:hidden" : "hidden"}>{m.sentAt}</span>
              <span className={open ? "sm:hidden" : ""}>{m.sentAgo}</span>
            </span>
          </span>
          {open ? null : <span className="block truncate text-[13px] text-ink-3">{m.snippet || "No text"}</span>}
        </button>
        {open ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              className="btn btn-ghost btn-icon btn-sm shrink-0"
              aria-label={`Answer this email from ${m.from}`}
              title="Answer this email"
            >
              <MoreHorizontal size={16} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => answer("reply", m.id)}>
                <Reply size={15} /> Reply
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => answer("replyAll", m.id)}>
                <ReplyAll size={15} /> Reply all
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => answer("forward", m.id)}>
                <Forward size={15} /> Forward
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {open ? (
        <div className="grid grid-cols-1 gap-3 px-4 pt-1 pb-4">
          <p className="text-[12.5px] text-ink-3 [overflow-wrap:anywhere] sm:pl-[calc(32px+0.75rem)]">
            To {m.to}
            {m.cc ? `. Cc ${m.cc}` : ""}
          </p>
          <MessageBody message={m.content} title={`Email from ${m.from}`} loadImages={() => messageWithImages(m.id)} />
          {m.hasAttachments ? <Attachments messageId={m.id} /> : null}
          {results ? <div className="border-t border-line-soft pt-3">{results}</div> : null}
        </div>
      ) : null}
    </article>
  );
}

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Names of the files, asked for from Microsoft when the email is opened. The CRM keeps no copy. */
function Attachments({ messageId }: { messageId: string }) {
  const [files, setFiles] = useState<Attachment[] | "failed" | null>(null);
  useEffect(() => {
    let current = true;
    fetch(`/api/mailbox/attachments/${messageId}`)
      .then(async (r) => (r.ok ? ((await r.json()) as { files: Attachment[] }).files : ("failed" as const)))
      .catch(() => "failed" as const)
      .then((result) => current && setFiles(result));
    return () => {
      current = false;
    };
  }, [messageId]);

  if (files === null) return <p className="text-[13px] text-ink-3">Looking for attachments…</p>;
  if (files === "failed") {
    return (
      <p className="flex items-center gap-1.5 text-[13px] text-ink-3">
        <Paperclip size={14} aria-hidden />
        It has attachments, but Microsoft did not list them. Open the email in Outlook to see them.
      </p>
    );
  }
  if (files.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Attachments">
      {files.map((f) => (
        <li key={f.id} className="max-w-full">
          {f.canDownload ? (
            <a href={`/api/mailbox/attachments/${messageId}/${encodeURIComponent(f.id)}`} download className="btn max-w-full">
              <Paperclip size={14} className="shrink-0" aria-hidden />
              <span className="truncate">{f.name}</span>
              <span className="shrink-0 font-normal text-ink-3">{size(f.size)}</span>
              <Download size={14} className="shrink-0 text-ink-3" aria-label="Download" />
            </a>
          ) : (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] text-ink-3">
              <Paperclip size={14} className="shrink-0" aria-hidden />
              <span className="truncate">{f.name}</span>
              <span className="shrink-0">(a link, open it in Outlook)</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
