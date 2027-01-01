import "server-only";
import { and, asc, count, desc, eq, inArray, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { businessDateString, parseBusinessDateTime } from "@/lib/dates/business";
import { db } from "@/lib/db";
import {
  activities,
  authUsers,
  contracts,
  deals,
  organizations,
  projectLinks,
  projectMilestones,
  projectPhases,
  projectRisks,
  projectSettings,
  projectTemplateItems,
  projectTemplates,
  projects,
  quotes,
  tasks,
} from "@/lib/db/schema";
import { displayNameFromEmail } from "@/lib/workspace/display-name";

import { DEFAULT_PROJECT_PHASES, OPEN_TASK_STATUSES } from "./labels";
import type { ProjectFilters, ProjectSort } from "./list-params";
import { computeProjectMetrics, type ProjectMetrics } from "./metrics";
import { computeProgress } from "./progress";

// --- The list, which the table, the board, the timeline and the export share --

const contains = (column: PgColumn | SQL, query: string) =>
  sql`${column} ilike ${`%${query.replace(/[\\%_]/g, "\\$&")}%`}`;

const tasksWhere = (condition: SQL) => sql<number>`(
  select count(*)::int from ${tasks}
  where ${tasks.workspaceId} = ${projects.workspaceId} and ${tasks.subjectType} = 'project'
    and ${tasks.subjectId} = ${projects.id} and ${condition}
)`;

const openTasks = tasksWhere(sql`${tasks.status} in ('todo', 'in_progress', 'blocked')`);

/** computeProgress() and the manual figure, as a column. */
const progress = sql<number | null>`coalesce(
  ${projects.progressManual},
  round(
    100.0 * ${tasksWhere(sql`${tasks.status} = 'done'`)}
    / nullif(${tasksWhere(sql`${tasks.status} <> 'cancelled'`)}, 0)
  )::int
)`;

const openBlockers = sql<number>`(
  select count(*)::int from ${projectRisks}
  where ${projectRisks.projectId} = ${projects.id}
    and ${projectRisks.kind} = 'blocker' and ${projectRisks.status} <> 'resolved'
)`;

const openMilestones = sql<number>`(
  select count(*)::int from ${projectMilestones}
  where ${projectMilestones.projectId} = ${projects.id} and ${projectMilestones.completedAt} is null
)`;

const lastActivity = sql<Date | null>`(
  select max(${activities.occurredAt}) from ${activities}
  where ${activities.workspaceId} = ${projects.workspaceId} and ${activities.subjectType} = 'project'
    and ${activities.subjectId} = ${projects.id}
)`.mapWith(activities.occurredAt);

const SORT_COLUMNS: Record<ProjectSort["by"], PgColumn | SQL> = {
  name: sql`lower(${projects.name})`,
  progress,
  target: projects.endDate,
  start: projects.startDate,
  activity: lastActivity,
  updated: projects.updatedAt,
};

export async function listProjects({
  workspaceId,
  sort = { by: "updated", direction: "desc" },
  page = 1,
  pageSize = 50,
  ...filters
}: ProjectFilters & { workspaceId: string; sort?: ProjectSort; page?: number; pageSize?: number }) {
  const { q, ownerId, organizationId, status, health, projectType } = filters;
  const where = and(
    eq(projects.workspaceId, workspaceId),
    q ? or(contains(projects.name, q), contains(organizations.name, q)) : undefined,
    ownerId ? eq(projects.ownerId, ownerId) : undefined,
    organizationId ? eq(projects.organizationId, organizationId) : undefined,
    status ? eq(projects.status, status) : undefined,
    health ? eq(projects.health, health) : undefined,
    projectType ? eq(projects.projectType, projectType) : undefined,
  );
  const column = SORT_COLUMNS[sort.by];
  const direction = sort.direction === "asc" ? sql`asc` : sql`desc`;

  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        id: projects.id,
        name: projects.name,
        status: projects.status,
        health: projects.health,
        organizationId: projects.organizationId,
        organizationName: organizations.name,
        ownerId: projects.ownerId,
        ownerEmail: authUsers.email,
        currentPhaseId: projects.currentPhaseId,
        currentPhaseName: projectPhases.name,
        progress,
        startDate: projects.startDate,
        endDate: projects.endDate,
        openTaskCount: openTasks,
        openMilestoneCount: openMilestones,
        blockerCount: openBlockers,
        lastActivityAt: lastActivity,
        completedAt: projects.completedAt,
        updatedAt: projects.updatedAt,
      })
      .from(projects)
      .leftJoin(organizations, eq(projects.organizationId, organizations.id))
      .leftJoin(authUsers, eq(projects.ownerId, authUsers.id))
      .leftJoin(projectPhases, eq(projects.currentPhaseId, projectPhases.id))
      .where(where)
      // The id settles ties, so that no project is on two pages.
      .orderBy(sql`${column} ${direction} nulls last`, asc(projects.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ total: count() })
      .from(projects)
      .leftJoin(organizations, eq(projects.organizationId, organizations.id))
      .where(where),
  ]);

  return {
    rows: rows.map(({ ownerEmail, ...row }) => ({
      ...row,
      ownerName: ownerEmail ? displayNameFromEmail(ownerEmail) : null,
    })),
    total,
  };
}

export type ProjectRow = Awaited<ReturnType<typeof listProjects>>["rows"][number];

/** Companies that have a project, for the filter. */
export async function listProjectCompanies(workspaceId: string): Promise<{ id: string; name: string }[]> {
  return db
    .selectDistinct({ id: organizations.id, name: organizations.name })
    .from(projects)
    .innerJoin(organizations, eq(projects.organizationId, organizations.id))
    .where(eq(projects.workspaceId, workspaceId))
    .orderBy(asc(organizations.name));
}

/** The phases of several projects, in order, by project. */
export async function phasesByProject(workspaceId: string, ids: string[]): Promise<Map<string, string[]>> {
  const rows = ids.length
    ? await db
        .select({ projectId: projectPhases.projectId, name: projectPhases.name })
        .from(projectPhases)
        .where(and(eq(projectPhases.workspaceId, workspaceId), inArray(projectPhases.projectId, ids)))
        .orderBy(asc(projectPhases.sortOrder))
    : [];
  const phases = new Map<string, string[]>();
  for (const { projectId, name } of rows) phases.set(projectId, [...(phases.get(projectId) ?? []), name]);
  return phases;
}

/** Milestones with a date, earliest first. */
export async function datedMilestones(workspaceId: string, projectIds: string[]) {
  if (projectIds.length === 0) return [];
  return db
    .select({
      id: projectMilestones.id,
      projectId: projectMilestones.projectId,
      name: projectMilestones.name,
      dueDate: sql<string>`${projectMilestones.dueDate}`,
      completedAt: projectMilestones.completedAt,
    })
    .from(projectMilestones)
    .where(
      and(
        eq(projectMilestones.workspaceId, workspaceId),
        inArray(projectMilestones.projectId, projectIds),
        sql`${projectMilestones.dueDate} is not null`,
      ),
    )
    .orderBy(asc(projectMilestones.dueDate));
}

/** The figures along the top, for the whole workspace whatever the filters. */
export async function overviewMetrics(workspaceId: string, now: Date = new Date()): Promise<ProjectMetrics> {
  const [projectRows, taskRows, riskRows] = await Promise.all([
    db
      .select({
        id: projects.id,
        status: projects.status,
        health: projects.health,
        progressManual: projects.progressManual,
        completedAt: projects.completedAt,
      })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId)),
    db
      .select({ projectId: tasks.subjectId, status: tasks.status, dueAt: tasks.dueAt })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.subjectType, "project"))),
    db
      .select({ projectId: projectRisks.projectId, kind: projectRisks.kind, status: projectRisks.status })
      .from(projectRisks)
      .where(eq(projectRisks.workspaceId, workspaceId)),
  ]);
  const tasksOf = Map.groupBy(taskRows, (task) => task.projectId);
  const finished = new Set(projectRows.filter((p) => p.status === "completed").map((p) => p.id));
  return computeProjectMetrics(
    projectRows.map(({ id, progressManual, ...project }) => ({
      ...project,
      progress: progressManual ?? computeProgress(tasksOf.get(id) ?? []),
    })),
    taskRows.map((task) => ({ ...task, projectFinished: task.projectId !== null && finished.has(task.projectId) })),
    riskRows.map((risk) => ({ ...risk, projectFinished: finished.has(risk.projectId) })),
    now,
  );
}

// --- One project -------------------------------------------------------------

export async function getProjectDetail(workspaceId: string, id: string) {
  const [found] = await db
    .select({
      project: projects,
      ownerEmail: authUsers.email,
      organization: { id: organizations.id, name: organizations.name, domain: organizations.domain },
      deal: {
        id: deals.id,
        name: deals.name,
        stage: deals.stage,
        valuePence: deals.valuePence,
        currency: deals.currency,
        closeDate: deals.closeDate,
      },
      templateName: projectTemplates.name,
    })
    .from(projects)
    .leftJoin(authUsers, eq(authUsers.id, projects.ownerId))
    .leftJoin(
      organizations,
      and(eq(organizations.id, projects.organizationId), eq(organizations.workspaceId, workspaceId)),
    )
    .leftJoin(deals, and(eq(deals.id, projects.dealId), eq(deals.workspaceId, workspaceId)))
    .leftJoin(projectTemplates, eq(projectTemplates.id, projects.templateId))
    .where(and(eq(projects.id, id), eq(projects.workspaceId, workspaceId)));
  if (!found) return null;
  const { ownerEmail, project, deal, ...rest } = found;
  const dealId = deal?.id ?? null;

  const [phases, milestones, risks, projectTasks, links, recentActivities, dealQuotes, dealContracts] =
    await Promise.all([
      db
        .select()
        .from(projectPhases)
        .where(and(eq(projectPhases.projectId, id), eq(projectPhases.workspaceId, workspaceId)))
        .orderBy(asc(projectPhases.sortOrder)),
      db
        .select()
        .from(projectMilestones)
        .where(and(eq(projectMilestones.projectId, id), eq(projectMilestones.workspaceId, workspaceId)))
        // Dated first, earliest at the top.
        .orderBy(asc(projectMilestones.dueDate), asc(projectMilestones.sortOrder)),
      db
        .select()
        .from(projectRisks)
        .where(and(eq(projectRisks.projectId, id), eq(projectRisks.workspaceId, workspaceId)))
        .orderBy(desc(projectRisks.createdAt)),
      db
        .select()
        .from(tasks)
        .where(and(eq(tasks.subjectType, "project"), eq(tasks.subjectId, id), eq(tasks.workspaceId, workspaceId)))
        .orderBy(asc(tasks.dueAt), asc(tasks.sortOrder), asc(tasks.createdAt)),
      db
        .select()
        .from(projectLinks)
        .where(and(eq(projectLinks.projectId, id), eq(projectLinks.workspaceId, workspaceId)))
        .orderBy(desc(projectLinks.createdAt)),
      db
        .select()
        .from(activities)
        .where(
          and(
            eq(activities.subjectType, "project"),
            eq(activities.subjectId, id),
            eq(activities.workspaceId, workspaceId),
          ),
        )
        .orderBy(desc(activities.occurredAt))
        .limit(20),
      dealId
        ? db
            .select()
            .from(quotes)
            .where(and(eq(quotes.dealId, dealId), eq(quotes.workspaceId, workspaceId)))
            .orderBy(desc(quotes.createdAt))
        : [],
      // The contract this project is for, not whichever the company signed last.
      dealId
        ? db
            .select()
            .from(contracts)
            .where(and(eq(contracts.dealId, dealId), eq(contracts.workspaceId, workspaceId)))
            .orderBy(desc(contracts.endDate))
            .limit(1)
        : [],
    ]);

  return {
    ...rest,
    project,
    ownerName: ownerEmail ? displayNameFromEmail(ownerEmail) : null,
    deal,
    quotes: dealQuotes,
    contract: dealContracts[0] ?? null,
    phases,
    milestones,
    risks,
    tasks: projectTasks,
    links,
    recentActivities,
  };
}

export type ProjectDetail = NonNullable<Awaited<ReturnType<typeof getProjectDetail>>>;

/** Work that should have been finished before today (UK), on any project. */
export async function listOverdueProjectWork(workspaceId: string, now: Date = new Date()) {
  const today = businessDateString(now);
  const [overdueTasks, overdueMilestones] = await Promise.all([
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        projectId: projects.id,
        projectName: projects.name,
        dueAt: tasks.dueAt,
      })
      .from(tasks)
      .innerJoin(projects, and(eq(tasks.subjectId, projects.id), eq(projects.workspaceId, workspaceId)))
      .where(
        and(
          eq(tasks.workspaceId, workspaceId),
          eq(tasks.subjectType, "project"),
          inArray(tasks.status, [...OPEN_TASK_STATUSES]),
          ne(projects.status, "completed"),
          lt(tasks.dueAt, parseBusinessDateTime(`${today}T00:00`) as Date),
        ),
      )
      .orderBy(asc(tasks.dueAt)),
    db
      .select({
        id: projectMilestones.id,
        name: projectMilestones.name,
        projectId: projectMilestones.projectId,
        projectName: projects.name,
        dueDate: projectMilestones.dueDate,
      })
      .from(projectMilestones)
      .innerJoin(projects, eq(projectMilestones.projectId, projects.id))
      .where(
        and(
          eq(projectMilestones.workspaceId, workspaceId),
          isNull(projectMilestones.completedAt),
          ne(projects.status, "completed"),
          lt(projectMilestones.dueDate, today),
        ),
      )
      .orderBy(asc(projectMilestones.dueDate)),
  ]);
  return { overdueTasks, overdueMilestones };
}

// --- Templates and the usual phases ------------------------------------------

const countOf = (kind: "phase" | "milestone" | "task") =>
  sql<number>`count(*) filter (where ${projectTemplateItems.kind} = ${kind})::int`;

/** Templates, with how much of each kind is in them. */
export async function listProjectTemplatesForWorkspace(workspaceId: string) {
  return db
    .select({
      id: projectTemplates.id,
      name: projectTemplates.name,
      description: projectTemplates.description,
      projectType: projectTemplates.projectType,
      phaseCount: countOf("phase"),
      milestoneCount: countOf("milestone"),
      taskCount: countOf("task"),
    })
    .from(projectTemplates)
    .leftJoin(projectTemplateItems, eq(projectTemplateItems.templateId, projectTemplates.id))
    .where(eq(projectTemplates.workspaceId, workspaceId))
    .groupBy(projectTemplates.id)
    .orderBy(asc(projectTemplates.name));
}

/** Everything in every template, for the preview on the new project form. */
export async function listTemplateItems(workspaceId: string) {
  return db
    .select()
    .from(projectTemplateItems)
    .where(eq(projectTemplateItems.workspaceId, workspaceId))
    .orderBy(asc(projectTemplateItems.kind), asc(projectTemplateItems.sortOrder));
}

export type TemplateItem = Awaited<ReturnType<typeof listTemplateItems>>[number];

export async function getTemplateDetail(workspaceId: string, id: string) {
  const [template] = await db
    .select()
    .from(projectTemplates)
    .where(and(eq(projectTemplates.id, id), eq(projectTemplates.workspaceId, workspaceId)));
  if (!template) return null;
  const items = await db
    .select()
    .from(projectTemplateItems)
    .where(and(eq(projectTemplateItems.templateId, id), eq(projectTemplateItems.workspaceId, workspaceId)))
    .orderBy(asc(projectTemplateItems.kind), asc(projectTemplateItems.sortOrder));
  return { template, items };
}

/** The workspace's usual phases, and when they were last changed. */
export async function getDefaultPhases(
  workspaceId: string,
): Promise<{ phases: string[]; updatedAt: Date | null }> {
  const [settings] = await db
    .select()
    .from(projectSettings)
    .where(eq(projectSettings.workspaceId, workspaceId));
  return { phases: settings?.defaultPhases ?? [...DEFAULT_PROJECT_PHASES], updatedAt: settings?.updatedAt ?? null };
}
