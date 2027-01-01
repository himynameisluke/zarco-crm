import Link from "next/link";
import { CornerUpLeft, SquareKanban } from "lucide-react";

import { PersonAvatar } from "@/components/kit/avatar";
import type { ThreadRow } from "@/lib/email/inbox";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

type ThreadLinkProps = {
  thread: ThreadRow;
  href: string;
  /** Whose mailbox it is in, where more than one person's are shown. */
  mailboxOf?: string;
  /** Leaves out the company or deal, on their own pages. */
  hideCompany?: boolean;
  hideDeal?: boolean;
};

/** One conversation in a list. The whole row is a link, so J, K and Tab move by conversation. */
export function ThreadLink({ thread: t, href, mailboxOf, hideCompany, hideDeal }: ThreadLinkProps) {
  const company = !hideCompany && t.organizationName !== t.who ? t.organizationName : null;
  return (
    <Link
      href={href}
      data-thread={t.id}
      data-archived={t.archivedAt ? "" : undefined}
      prefetch={false}
      className="@container flex min-w-0 flex-1 outline-offset-[-2px]"
    >
      <span className="flex min-w-0 flex-1 items-start gap-3 px-4 py-3 @2xl:items-center">
      <PersonAvatar name={t.who} size={32} className="mt-0.5 @2xl:mt-0" />
      <span className="grid min-w-0 flex-1 gap-x-4 gap-y-0.5 @2xl:grid-cols-[minmax(150px,210px)_1fr_auto] @2xl:items-center">
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            {t.isUnread ? (
              <span className="dot --info">
                <span className="sr-only">Unread</span>
              </span>
            ) : null}
            <span className={cn("truncate", t.isUnread ? "font-bold" : "font-medium")}>{t.who}</span>
            {t.messageCount > 1 ? (
              <span className="t-num text-[12.5px] text-ink-4" title={`${t.messageCount} emails`}>
                {t.messageCount}
              </span>
            ) : null}
            <span className="t-num ml-auto shrink-0 text-[12.5px] text-ink-3 @2xl:hidden">{formatRelative(t.lastMessageAt)}</span>
          </span>
          {company ? <span className="block truncate text-[12.5px] text-ink-3">{company}</span> : null}
        </span>
        <span className="min-w-0">
          <span className={cn("block truncate", t.isUnread ? "font-bold" : "text-ink-2")}>{t.subject || "(no subject)"}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-ink-3">
            {t.lastDirection === "out" ? (
              <CornerUpLeft size={13} className="shrink-0 text-ink-4" aria-label="We wrote last:" role="img" />
            ) : null}
            <span className="truncate">{t.snippet || "No text"}</span>
          </span>
          {!hideDeal && t.dealName ? (
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-3">
              <SquareKanban size={13} className="shrink-0 text-ink-4" aria-hidden />
              <span className="truncate">{t.dealName}</span>
            </span>
          ) : null}
        </span>
        <span className="hidden text-right text-[12.5px] text-ink-3 @2xl:block">
          <span className="t-num">{formatRelative(t.lastMessageAt)}</span>
          {mailboxOf ? <span className="block">{mailboxOf}</span> : null}
        </span>
        {mailboxOf ? <span className="text-[12.5px] text-ink-3 @2xl:hidden">In {mailboxOf}&apos;s mailbox</span> : null}
      </span>
      </span>
    </Link>
  );
}
