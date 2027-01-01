import { after } from "next/server";
import type { Metadata } from "next";
import Link from "next/link";
import { Mail, PenLine, Search } from "lucide-react";

import { ComposeButton } from "@/components/email/compose-button";
import { EmptyState } from "@/components/empty-state";
import { FilterBar } from "@/components/inbox/filter-bar";
import { inboxTabs } from "@/components/inbox/inbox-tabs";
import { ListKeys } from "@/components/inbox/list-keys";
import { SyncWatcher } from "@/components/inbox/sync-watcher";
import { RowArchiveButton } from "@/components/inbox/thread-actions";
import { ThreadLink } from "@/components/inbox/thread-row";
import { Page } from "@/components/kit/page";
import { Pagination } from "@/components/kit/pagination";
import { Topbar } from "@/components/nav/topbar";
import { SyncNowButton } from "@/components/settings/integrations/microsoft-mailbox-controls";
import { filterQuery, readFilters, type InboxFilters } from "@/lib/email/filters";
import { inboxCounts, listThreads, PAGE_SIZE } from "@/lib/email/inbox";
import { listMailboxes, syncStamp, type MailboxSummary } from "@/lib/email/mailboxes";
import { isStale, syncStaleMailboxes } from "@/lib/email/sync";
import { formatAgo } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

export const metadata: Metadata = { title: "Inbox" };
/** Long enough for the sync that starts once the page has been sent. */
export const maxDuration = 60;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function InboxPage({ searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const boxes = await listMailboxes(workspace.id);
  const mine = boxes.find((b) => b.userId === workspace.userId);
  const filters = readFilters(
    Object.fromEntries(Object.entries(params).map(([key, value]) => [key, oneParam(value)])),
    Boolean(mine),
  );
  const [{ threads, total }, counts, stamp, members] = await Promise.all([
    listThreads(workspace.id, workspace.userId, filters),
    inboxCounts(workspace.id, workspace.userId),
    syncStamp(workspace.id),
    getWorkspaceMembers(workspace.id),
  ]);

  const isSyncing = boxes.some(isStale);
  if (isSyncing) after(() => syncStaleMailboxes(workspace.id));

  const nameOf = (userId: string) =>
    userId === workspace.userId ? "You" : (members.find((m) => m.id === userId)?.name ?? "A former colleague");

  return (
    <>
      <Topbar
        crumbs={[{ label: "Inbox" }]}
        tabs={inboxTabs("email", counts)}
        actions={
          <>
            {mine?.status === "active" ? <SyncNowButton /> : null}
            <ComposeButton className="btn btn-primary">
              <PenLine size={15} aria-hidden />
              Write email
            </ComposeButton>
          </>
        }
      />
      <Page>
        {isSyncing ? <SyncWatcher stamp={stamp} /> : null}
        <MailboxNotice mine={mine} />
        <FilterBar filters={filters} hasMailbox={Boolean(mine)} />
        {threads.length === 0 ? (
          <div className="card">
            <NothingHere filters={filters} boxes={boxes} total={total} />
          </div>
        ) : (
          <>
            <ul className="card divide-y divide-line-soft overflow-hidden">
              {threads.map((t) => (
                <li key={t.id} className="group flex hover:bg-canvas focus-within:bg-link-soft">
                  <ThreadLink
                    thread={t}
                    href={`/inbox/${t.id}${filterQuery(filters)}`}
                    mailboxOf={filters.who === "everyone" ? nameOf(t.mailboxUserId) : undefined}
                  />
                  {t.mailboxUserId === workspace.userId ? (
                    <RowArchiveButton threadId={t.id} archived={Boolean(t.archivedAt)} who={t.who} />
                  ) : null}
                </li>
              ))}
            </ul>
            <Pagination
              page={filters.page}
              pageSize={PAGE_SIZE}
              total={total}
              hrefFor={(page) => filterQuery(filters, { page })}
              noun={total === 1 ? "conversation" : "conversations"}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-[12.5px] text-ink-4">
              <ListKeys canArchive={threads.some((t) => t.mailboxUserId === workspace.userId)} />
              {mine?.lastSyncedAt ? <p>Your mailbox was last synced {formatAgo(mine.lastSyncedAt)}</p> : null}
            </div>
          </>
        )}
      </Page>
    </>
  );
}

/** Says so when this person's own mail is not coming in. */
function MailboxNotice({ mine }: { mine: MailboxSummary | undefined }) {
  const message = !mine
    ? "Connect your mailbox to see your own email with customers here, and to send from the CRM."
    : mine.status === "needs_reconnect"
      ? "Microsoft has signed the CRM out of your mailbox, so new email is not coming in."
      : mine.status === "paused"
        ? "Your mailbox is paused, so new email is not coming in and sequences from it wait."
        : (mine.lastError ?? null);
  if (!message) return null;
  return (
    <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-warn-bg px-4 py-2.5 text-[13.5px] text-warn-text">
      {message}
      <Link className="link" href="/settings/integrations#microsoft">
        {!mine ? "Connect it" : mine.status === "needs_reconnect" ? "Reconnect" : "Open its settings"}
      </Link>
    </p>
  );
}

function NothingHere({ filters, boxes, total }: { filters: InboxFilters; boxes: MailboxSummary[]; total: number }) {
  if (total > 0) {
    return (
      <EmptyState
        icon={Mail}
        title="There is no such page"
        action={<Link className="btn" href={filterQuery(filters, { page: 1 })}>Go to the first page</Link>}
      />
    );
  }
  if (filters.q || filters.show) {
    return (
      <EmptyState
        icon={Search}
        title={filters.q ? `Nothing matches “${filters.q}”` : EMPTY[filters.show ?? "unread"]}
        description={filters.q ? "The search looks at subjects, names, addresses and the text of each email." : undefined}
        action={<Link className="btn" href={filterQuery({ ...filters, q: "", show: null, page: 1 })}>Show all email</Link>}
      />
    );
  }
  if (boxes.length === 0) {
    return (
      <EmptyState
        icon={Mail}
        title="No mailbox is connected yet"
        description="Connect your Microsoft 365 mailbox and your email with contacts and companies shows here, beside their deals. Private email is never copied."
        action={<Link className="btn" href="/settings/integrations#microsoft">Connect your mailbox</Link>}
      />
    );
  }
  if (boxes.some((b) => b.status === "active" && !b.lastSyncedAt)) {
    return (
      <EmptyState
        icon={Mail}
        title="Fetching the last 90 days"
        description="The first time takes a few minutes. This page fills in by itself."
      />
    );
  }
  return (
    <EmptyState
      icon={Mail}
      title="No email with your contacts yet"
      description="Only email with people and companies in the CRM is kept here. Others you write to are under Suggested people."
      action={<Link className="btn" href="/inbox/people">See suggested people</Link>}
    />
  );
}

const EMPTY = {
  unread: "You have read everything",
  ours: "Nobody is waiting for a reply",
  theirs: "You are not waiting for anyone",
  archived: "Nothing is archived",
};
