import type { Metadata } from "next";
import Link from "next/link";
import { UserPlus } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { inboxTabs } from "@/components/inbox/inbox-tabs";
import { SuggestionList } from "@/components/inbox/suggestion-list";
import { Page } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Topbar } from "@/components/nav/topbar";
import { inboxCounts } from "@/lib/email/inbox";
import { listSuggestions, PEOPLE_PAGE } from "@/lib/email/people";
import { formatAgo } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Suggested people" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function SuggestedPeoplePage({ searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const ignored = oneParam(params.show) === "ignored";
  const page = parsePage(oneParam(params.page));
  const [{ people, total }, counts] = await Promise.all([
    listSuggestions({ workspaceId: workspace.id, userId: workspace.userId }, ignored ? "ignored" : "pending", page),
    inboxCounts(workspace.id, workspace.userId),
  ]);
  const hrefFor = (n: number) => `/inbox/people?${new URLSearchParams({ ...(ignored ? { show: "ignored" } : {}), page: String(n) })}`;

  return (
    <>
      <Topbar crumbs={[{ label: "Inbox" }]} tabs={inboxTabs("people", counts)} />
      <Page>
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="max-w-2xl text-[13.5px] text-ink-3">
            {ignored
              ? "People you chose not to add."
              : "People you have exchanged email with who are not in the CRM. Only you see them here, and their email is not kept until you add them."}
          </p>
          <Link className="link text-[13.5px]" href={ignored ? "/inbox/people" : "/inbox/people?show=ignored"}>
            {ignored ? "Back to suggestions" : "Show ignored people"}
          </Link>
        </div>
        {people.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={UserPlus}
              title={ignored ? "You have not ignored anyone" : "No suggestions"}
              description={
                ignored ? undefined : "When you email somebody who is not in the CRM from your connected mailbox, they show here. Newsletters and no-reply addresses are left out."
              }
            />
          </div>
        ) : (
          <>
            <SuggestionList
              key={`${ignored}-${page}`}
              ignored={ignored}
              people={people.map((p) => ({ ...p, seen: formatAgo(p.lastSeenAt) }))}
            />
            <Pagination page={page} pageSize={PEOPLE_PAGE} total={total} hrefFor={hrefFor} noun={total === 1 ? "person" : "people"} />
          </>
        )}
      </Page>
    </>
  );
}
