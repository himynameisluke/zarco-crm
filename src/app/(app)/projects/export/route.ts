import type { NextRequest } from "next/server";

import { csvResponse } from "@/lib/csv";
import { businessDateString } from "@/lib/dates/business";
import { PROJECT_HEALTH_LABELS, PROJECT_STATUS_LABELS } from "@/lib/projects/labels";
import { readProjectFilters, readProjectSort } from "@/lib/projects/list-params";
import { listProjects } from "@/lib/projects/queries";
import { getCurrentWorkspace } from "@/lib/workspace/current";

const MAX_ROWS = 50_000;

/** The list of projects as a spreadsheet, with the filters and order of the page it was asked for from. */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return new Response("Sign in to see this.", { status: 401 });
  const params = Object.fromEntries(request.nextUrl.searchParams);
  const { rows } = await listProjects({
    workspaceId: workspace.id,
    ...readProjectFilters(params),
    sort: readProjectSort(params.sort),
    pageSize: MAX_ROWS,
  });
  return csvResponse(
    `projects-${businessDateString()}.csv`,
    [
      "Name",
      "Company",
      "Owner",
      "Phase",
      "Status",
      "Health",
      "Progress (%)",
      "Start",
      "Target end",
      "Open tasks",
      "Open blockers",
      "Latest activity",
    ],
    rows.map((p) => [
      p.name,
      p.organizationName,
      p.ownerName,
      p.currentPhaseName,
      PROJECT_STATUS_LABELS[p.status],
      PROJECT_HEALTH_LABELS[p.health],
      p.progress,
      p.startDate,
      p.endDate,
      p.openTaskCount,
      p.blockerCount,
      p.lastActivityAt ? businessDateString(p.lastActivityAt) : null,
    ]),
  );
}
