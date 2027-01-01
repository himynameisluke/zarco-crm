import { NextResponse, type NextRequest } from "next/server";

import { appUrl } from "@/lib/app-url";
import { codeWords } from "@/lib/code-words";
import { csvResponse } from "@/lib/csv";
import { businessDateString } from "@/lib/dates/business";
import { getTimeline, type TimelineItem } from "@/lib/timeline/queries";
import { getCurrentWorkspace } from "@/lib/workspace/current";

import { clockTime, readActivityFilter, SOURCES } from "../filters";

const BATCH = 1000;
const MOST = 20_000;

/** The activity page as a CSV, with the same filters. */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { filter } = readActivityFilter(Object.fromEntries(request.nextUrl.searchParams));
  const items: TimelineItem[] = [];
  let before: string | null = null;
  do {
    const page = await getTimeline({ workspaceId: workspace.id, filter, limit: BATCH, before });
    items.push(...page.items);
    before = page.nextCursor;
  } while (before && items.length < MOST);

  const rows = items.map((item) => [
    businessDateString(item.occurredAt),
    clockTime(item.occurredAt),
    item.author,
    codeWords(item.type),
    item.title,
    item.body,
    item.about?.name,
    item.about ? appUrl(item.about.href) : null,
    SOURCES[item.source],
  ]);
  if (before) {
    rows.push([null, null, null, null, `Only the newest ${MOST.toLocaleString("en-GB")} are here. Choose dates on the page to export the rest.`]);
  }
  return csvResponse(
    `activity-${businessDateString(new Date())}.csv`,
    ["Date", "Time", "Who", "Kind", "What", "Details", "About", "Link", "How it got here"],
    rows,
  );
}
