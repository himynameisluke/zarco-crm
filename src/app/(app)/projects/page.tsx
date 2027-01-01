import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Download, FolderKanban, Plus } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { SearchFilter, SelectFilter } from "@/components/kit/list-filters";
import { Page } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { StatStrip } from "@/components/kit/stat-strip";
import { Topbar } from "@/components/nav/topbar";
import { ProjectBoard } from "@/components/projects/project-board";
import { ProjectTable } from "@/components/projects/project-table";
import { ProjectTimeline } from "@/components/projects/project-timeline";
import { businessDateString } from "@/lib/dates/business";
import { oneParam } from "@/lib/ids";
import { boardColumns } from "@/lib/projects/board";
import { optionsOf, PROJECT_HEALTH_LABELS, PROJECT_STATUS_LABELS, PROJECT_TYPE_LABELS } from "@/lib/projects/labels";
import {
  isFiltered,
  PROJECT_VIEWS,
  readProjectFilters,
  readProjectSort,
  readProjectView,
  type ProjectFilters,
} from "@/lib/projects/list-params";
import {
  datedMilestones,
  getDefaultPhases,
  listProjectCompanies,
  listProjects,
  overviewMetrics,
  phasesByProject,
} from "@/lib/projects/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

export const metadata: Metadata = { title: "Projects" };

const PAGE_SIZE = 50;
const VIEW_LABELS = { table: "Table", board: "Board", timeline: "Timeline" };
const PARAMS = ["view", "q", "ownerId", "organizationId", "status", "health", "projectType", "sort"];

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const view = readProjectView(params.view);
  const filters = readProjectFilters(params);
  const filtered = isFiltered(filters);

  const hrefWith = (changes: Record<string, string | null>, path = "/projects") => {
    const query = new URLSearchParams();
    for (const name of PARAMS) {
      const value = oneParam(params[name]);
      if (value) query.set(name, value);
    }
    for (const [name, value] of Object.entries(changes)) {
      if (value) query.set(name, value);
      else query.delete(name);
    }
    return query.size > 0 ? `${path}?${query}` : path;
  };
  const clearHref = view === "table" ? "/projects" : `/projects?view=${view}`;

  const page = parsePage(oneParam(params.page));
  const sort = readProjectSort(params.sort);

  const [metrics, members, companies, anything, table] = await Promise.all([
    overviewMetrics(workspace.id),
    getWorkspaceMembers(workspace.id),
    listProjectCompanies(workspace.id),
    listProjects({ workspaceId: workspace.id, pageSize: 1 }),
    view === "table"
      ? listProjects({ workspaceId: workspace.id, ...filters, sort, page, pageSize: PAGE_SIZE })
      : null,
  ]);
  // A page past the end, from an old link or a narrower filter.
  if (table && table.rows.length === 0 && table.total > 0) redirect(hrefWith({}));

  const newProject = (
    <Link href="/projects/new" className="btn btn-primary">
      <Plus size={15} aria-hidden />
      New project
    </Link>
  );

  return (
    <>
      <Topbar
        crumbs={[{ label: "Projects" }]}
        tabs={PROJECT_VIEWS.map((id) => ({
          id,
          label: VIEW_LABELS[id],
          href: hrefWith({ view: id === "table" ? null : id }),
          active: id === view,
        }))}
        actions={
          anything.total === 0 ? null : (
            <>
              <a href={hrefWith({ view: null }, "/projects/export")} className="btn" download>
                <Download size={15} aria-hidden />
                Export
              </a>
              {newProject}
            </>
          )
        }
      />
      <Page>
        {anything.total === 0 ? (
          <div className="card">
            <EmptyState
              icon={FolderKanban}
              title="No projects yet"
              description="Start one when a deal is won, to keep track of its phases, milestones and tasks."
              action={newProject}
            />
          </div>
        ) : (
          <>
            <StatStrip
              className="mb-4"
              stats={[
                {
                  label: "In progress",
                  value: metrics.active,
                  hint: metrics.avgProgress === null ? null : `All unfinished: ${metrics.avgProgress}% done`,
                },
                { label: "At risk", value: metrics.atRisk, tone: metrics.atRisk > 0 ? "warn" : undefined },
                { label: "Open blockers", value: metrics.blocked, tone: metrics.blocked > 0 ? "crit" : undefined },
                {
                  label: "Overdue tasks",
                  value: metrics.overdueTasks,
                  tone: metrics.overdueTasks > 0 ? "crit" : undefined,
                },
                { label: "Tasks due in 7 days", value: metrics.dueThisWeek },
                { label: "Completed this month", value: metrics.completedThisMonth },
              ]}
            />
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <SearchFilter placeholder="Project or company" />
              <SelectFilter
                param="ownerId"
                label="Owner"
                anyLabel="Any owner"
                options={members.map((m) => ({ value: m.id, label: m.name }))}
              />
              <SelectFilter
                param="organizationId"
                label="Company"
                anyLabel="Any company"
                options={companies.map((c) => ({ value: c.id, label: c.name }))}
              />
              <SelectFilter
                param="status"
                label="Status"
                anyLabel="Any status"
                options={optionsOf(PROJECT_STATUS_LABELS)}
              />
              <SelectFilter
                param="health"
                label="Health"
                anyLabel="Any health"
                options={optionsOf(PROJECT_HEALTH_LABELS)}
              />
              <SelectFilter
                param="projectType"
                label="Type"
                anyLabel="Any type"
                options={optionsOf(PROJECT_TYPE_LABELS)}
              />
              {filtered ? (
                <Link href={clearHref} className="btn btn-ghost">
                  Clear
                </Link>
              ) : null}
            </div>
            {table === null ? null : table.rows.length === 0 ? (
              <NoMatch clearHref={clearHref} />
            ) : (
              <>
                <ProjectTable rows={table.rows} sort={sort} hrefFor={(value) => hrefWith({ sort: value })} />
                <Pagination
                  page={page}
                  pageSize={PAGE_SIZE}
                  total={table.total}
                  noun={table.total === 1 ? "project" : "projects"}
                  hrefFor={(n) => hrefWith({ page: String(n) })}
                />
              </>
            )}
            {view === "board" ? <Board workspaceId={workspace.id} filters={filters} /> : null}
            {view === "timeline" ? <Timeline workspaceId={workspace.id} filters={filters} /> : null}
          </>
        )}
      </Page>
    </>
  );
}

const NoMatch = ({ clearHref }: { clearHref: string }) => (
  <div className="card">
    <EmptyState
      icon={FolderKanban}
      title="No projects match"
      description="Try a different search, or clear the filters."
      action={
        <Link href={clearHref} className="btn">
          Clear filters
        </Link>
      }
    />
  </div>
);

/** Enough for the board and the timeline to show every project at once. */
const ALL = 1000;

async function Board({ workspaceId, filters }: { workspaceId: string; filters: ProjectFilters }) {
  const [{ rows }, defaults] = await Promise.all([
    listProjects({ workspaceId, ...filters, sort: { by: "target", direction: "asc" }, pageSize: ALL }),
    getDefaultPhases(workspaceId),
  ]);
  if (rows.length === 0) return <NoMatch clearHref="/projects?view=board" />;
  const phases = await phasesByProject(workspaceId, rows.map((p) => p.id));
  const cards = rows.map((p) => ({ ...p, phases: phases.get(p.id) ?? [] }));
  return (
    <ProjectBoard
      cards={cards}
      defaultPhases={defaults.phases}
      columns={boardColumns(
        defaults.phases,
        cards.filter((c) => c.status !== "completed").map((c) => c.phases),
      )}
    />
  );
}

async function Timeline({ workspaceId, filters }: { workspaceId: string; filters: ProjectFilters }) {
  const { rows } = await listProjects({
    workspaceId,
    ...filters,
    sort: { by: "start", direction: "asc" },
    pageSize: ALL,
  });
  if (rows.length === 0) return <NoMatch clearHref="/projects?view=timeline" />;
  const milestones = Map.groupBy(
    await datedMilestones(workspaceId, rows.map((p) => p.id)),
    (m) => m.projectId,
  );
  return (
    <ProjectTimeline
      today={businessDateString()}
      projects={rows.map((p) => ({ ...p, milestones: milestones.get(p.id) ?? [] }))}
    />
  );
}
