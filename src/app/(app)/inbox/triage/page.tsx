import type { Metadata } from "next";
import Link from "next/link";
import { ListChecks } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { inboxTabs } from "@/components/inbox/inbox-tabs";
import { PutBackButton, TriageCard } from "@/components/inbox/triage-card";
import { Page } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Topbar } from "@/components/nav/topbar";
import { inboxCounts } from "@/lib/email/inbox";
import { listTriage, TRIAGE_PAGE, type TriageItem, type TriageStatus } from "@/lib/email/triage";
import { formatAgo, formatDateTime } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { cn } from "@/lib/utils";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "To triage" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const VIEWS: { status: TriageStatus; label: string; query: string; empty: string }[] = [
  { status: "pending", label: "To file", query: "", empty: "Nothing to file" },
  { status: "processed", label: "Filed", query: "?show=filed", empty: "Nothing has been filed yet" },
  { status: "dismissed", label: "Dismissed", query: "?show=dismissed", empty: "Nothing has been dismissed" },
];

export default async function TriagePage({ searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const show = oneParam(params.show);
  const view = VIEWS.find((v) => v.query === `?show=${show}`) ?? VIEWS[0];
  const page = parsePage(oneParam(params.page));
  const [{ items, total }, counts] = await Promise.all([
    listTriage(workspace.id, view.status, page),
    inboxCounts(workspace.id, workspace.userId),
  ]);

  return (
    <>
      <Topbar crumbs={[{ label: "Inbox" }]} tabs={inboxTabs("triage", counts)} />
      <Page width="narrow">
        <nav aria-label="Show" className="mb-4 flex gap-1">
          {VIEWS.map((v) => (
            <Link
              key={v.status}
              href={`/inbox/triage${v.query}`}
              aria-current={v === view ? "true" : undefined}
              className={cn(
                "rounded-full border px-3 py-1 text-[13px] font-medium pointer-coarse:py-2",
                v === view ? "border-petal bg-petal-soft text-ink" : "border-line text-ink-3 hover:border-line-2 hover:text-ink",
              )}
            >
              {v.label}
            </Link>
          ))}
        </nav>
        {items.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={ListChecks}
              title={view.empty}
              description={
                view.status === "pending"
                  ? "Call transcripts and notes from connected tools wait here when we cannot tell who they are about."
                  : undefined
              }
            />
          </div>
        ) : (
          <>
            {view.status === "pending" ? (
              <div className="grid gap-3">
                {items.map((item) => (
                  <TriageCard key={item.id} item={{ ...item, received: formatDateTime(item.receivedAt) }} />
                ))}
              </div>
            ) : (
              <ul className="card divide-y divide-line-soft overflow-hidden">
                {items.map((item) => (
                  <DoneItem key={item.id} item={item} dismissed={view.status === "dismissed"} />
                ))}
              </ul>
            )}
            <Pagination
              page={page}
              pageSize={TRIAGE_PAGE}
              total={total}
              hrefFor={(n) => `/inbox/triage?${new URLSearchParams({ ...(show ? { show } : {}), page: String(n) })}`}
              noun={total === 1 ? "item" : "items"}
            />
          </>
        )}
      </Page>
    </>
  );
}

function DoneItem({ item, dismissed }: { item: TriageItem; dismissed: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-60">
        <p className="truncate font-medium">{item.title}</p>
        <p className="text-[13px] text-ink-3">
          {dismissed ? `${item.label}, dismissed ${formatAgo(item.processedAt)}` : null}
          {!dismissed && item.filedUnder ? (
            <>
              Filed under{" "}
              <Link className="link" href={item.filedUnder.href}>
                {item.filedUnder.name}
              </Link>{" "}
              {formatAgo(item.processedAt)}
            </>
          ) : null}
          {!dismissed && !item.filedUnder ? `Filed ${formatAgo(item.processedAt)}. What it was filed under has been deleted.` : null}
        </p>
      </div>
      {dismissed ? <PutBackButton itemId={item.id} /> : null}
    </li>
  );
}
