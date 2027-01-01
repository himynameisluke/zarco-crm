"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import {
  ArrowRight,
  Calendar,
  CheckSquare,
  FileText,
  Flag,
  Loader2,
  Mail,
  Phone,
  StickyNote,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import { deleteManualActivity, loadOlderActivity } from "@/app/activities/actions";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { codeWords } from "@/lib/code-words";
import type { SubjectRef } from "@/lib/crm/subjects";
import { formatDateTime, formatRelative } from "@/lib/format";
import type { TimelineItem } from "@/lib/timeline/queries";

const ICONS: Record<TimelineItem["type"], LucideIcon> = {
  note: StickyNote,
  call: Phone,
  meeting: Calendar,
  email: Mail,
  status_change: ArrowRight,
  task_completed: CheckSquare,
  quote_sent: FileText,
  quote_viewed: FileText,
  quote_accepted: FileText,
  milestone_completed: Flag,
  risk_raised: TriangleAlert,
  risk_resolved: CheckSquare,
};

type TimelineProps = {
  initial: { items: TimelineItem[]; nextCursor: string | null };
  /** The record it belongs to. Leave out for the whole workspace. */
  subject?: SubjectRef;
  emptyText?: string;
};

/** What has happened, newest first. Feed it getTimeline() and put a composer above it. */
export function Timeline({ initial, subject, emptyText }: TimelineProps) {
  const [older, setOlder] = useState<TimelineItem[]>([]);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [pending, startTransition] = useTransition();

  // Saving something re-renders the page with a new first page, which can
  // overlap what was loaded by "Show older".
  const seen = new Set(initial.items.map((i) => i.id));
  const items = [...initial.items, ...older.filter((i) => !seen.has(i.id))];

  if (items.length === 0) {
    return <p className="py-3 text-ink-3">{emptyText ?? "Nothing yet. Notes, calls and emails will show here."}</p>;
  }
  return (
    <>
      <ol>
        {items.map((item) => (
          <Entry key={item.id} item={item} />
        ))}
      </ol>
      {cursor ? (
        <button
          type="button"
          className="btn mt-2 w-full"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const page = await loadOlderActivity(subject, cursor);
              setOlder((existing) => [...existing, ...page.items]);
              setCursor(page.nextCursor);
            })
          }
        >
          {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
          Show older
        </button>
      ) : null}
    </>
  );
}

const LONG = 400;

/** One thing that happened. Under a heading with the date, `clock` shows the time instead of how long ago. */
export function Entry({ item, clock }: { item: TimelineItem; clock?: string }) {
  const [open, setOpen] = useState(false);
  const Icon = ICONS[item.type];
  const title = item.title ?? codeWords(item.type);
  const isLong = (item.body?.length ?? 0) > LONG;
  const body = isLong && !open ? `${item.body?.slice(0, LONG).trimEnd()}…` : item.body;

  return (
    <li className="group relative flex gap-3 pb-4 last:pb-0">
      <span aria-hidden className="absolute top-8 bottom-0 left-[13.5px] w-px bg-line group-last:hidden" />
      <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-sunken text-ink-3">
        <Icon size={14} />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="flex items-start justify-between gap-2">
          <p className="font-medium break-words">{title}</p>
          {item.source === "manual" ? (
            <ConfirmButton
              action={() => deleteManualActivity(item.id)}
              title="Delete this entry?"
              description="It is removed for everyone and cannot be brought back."
              confirmLabel="Delete entry"
              ariaLabel={`Delete ${title}`}
              className="btn btn-ghost btn-icon btn-sm opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
            >
              <Trash2 size={14} />
            </ConfirmButton>
          ) : null}
        </div>
        <p className="text-[12.5px] text-ink-3">
          {item.author ? `${item.author} · ` : ""}
          {/* The minute can turn over between the server writing this and the browser taking over. */}
          <time
            dateTime={new Date(item.occurredAt).toISOString()}
            title={formatDateTime(item.occurredAt)}
            suppressHydrationWarning
          >
            {clock ?? formatRelative(item.occurredAt)}
          </time>
          {item.about ? (
            <>
              {" · "}
              <Link href={item.about.href} className="link">
                {item.about.name}
              </Link>
            </>
          ) : null}
          {item.source === "mcp" ? " · through the AI assistant" : null}
        </p>
        {body ? <p className="mt-1 break-words whitespace-pre-wrap text-ink-2">{body}</p> : null}
        {isLong ? (
          <button type="button" className="link mt-1 text-[13px]" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Show less" : "Show all"}
          </button>
        ) : null}
      </div>
    </li>
  );
}
