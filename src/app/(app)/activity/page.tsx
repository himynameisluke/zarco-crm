import type { Metadata } from "next";
import Link from "next/link";
import { Activity, Download } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { SelectFilter } from "@/components/kit/list-filters";
import { Page, Section } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { Entry } from "@/components/timeline/timeline";
import { oneParam } from "@/lib/ids";
import { getTimeline } from "@/lib/timeline/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { DateFilter } from "./date-filter";
import { clockTime, dayHeading, groupByDay, KINDS, readActivityFilter, SOURCES, type ActivityParams } from "./filters";

export const metadata: Metadata = { title: "Activity" };

const PAGE_SIZE = 50;

/** Everything that happened in the workspace, newest first, by UK day. */
export default async function ActivityPage({ searchParams }: { searchParams: Promise<ActivityParams> }) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const { filter, query } = readActivityFilter(params);
  // Called "page" so that changing a filter, which drops it, goes back to the newest.
  const before = oneParam(params.page);
  const [{ items, nextCursor }, members] = await Promise.all([
    getTimeline({ workspaceId: workspace.id, filter, limit: PAGE_SIZE, before }),
    getWorkspaceMembers(workspace.id),
  ]);

  const filtered = Object.keys(query).length > 0;
  const href = (path: string, extra: Record<string, string> = {}) => {
    const search = new URLSearchParams({ ...query, ...extra }).toString();
    return search ? `${path}?${search}` : path;
  };
  const backwards = filter.from && filter.until && filter.from >= filter.until;

  return (
    <>
      <Topbar
        crumbs={[{ label: "Activity" }]}
        actions={
          <a href={href("/activity/export")} download className="btn">
            <Download size={15} aria-hidden /> {filtered ? "Export these" : "Export"}
          </a>
        }
      />
      <Page className="grid max-w-4xl content-start gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <SelectFilter
            param="who"
            label="Who"
            anyLabel="Anyone"
            options={members.map((m) => ({ value: m.id, label: m.name }))}
          />
          <SelectFilter
            param="kind"
            label="What kind"
            anyLabel="Everything"
            options={Object.entries(KINDS).map(([value, { label }]) => ({ value, label }))}
          />
          <SelectFilter
            param="source"
            label="How it got here"
            anyLabel="From anywhere"
            options={Object.entries(SOURCES).map(([value, label]) => ({ value, label }))}
          />
          <div className="flex flex-wrap items-center gap-2">
            <DateFilter param="from" label="From" />
            <DateFilter param="to" label="to" />
          </div>
          {filtered ? (
            <Link href="/activity" className="btn btn-ghost">
              Clear
            </Link>
          ) : null}
        </div>

        {items.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={Activity}
              title={before ? "Nothing older" : filtered ? "Nothing matches these filters" : "Nothing has happened yet"}
              description={
                backwards
                  ? "The first date is after the last one."
                  : filtered || before
                    ? null
                    : "Notes, calls, emails, changes of stage and quotes show here as they happen."
              }
            />
          </div>
        ) : null}

        {groupByDay(items).map(({ day, items: entries }) => (
          <Section key={day} title={dayHeading(day)}>
            <ol className="pt-1">
              {entries.map((item) => (
                <Entry key={item.id} item={item} clock={clockTime(item.occurredAt)} />
              ))}
            </ol>
          </Section>
        ))}

        {before || nextCursor ? (
          <nav aria-label="Pages" className="flex justify-between gap-2">
            {before ? (
              <Link className="btn" href={href("/activity")}>
                Back to the newest
              </Link>
            ) : (
              <span />
            )}
            {nextCursor ? (
              <Link className="btn" href={href("/activity", { page: nextCursor })} rel="next">
                Older
              </Link>
            ) : null}
          </nav>
        ) : null}
      </Page>
    </>
  );
}
