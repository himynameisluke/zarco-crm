import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { deleteSubjectRows } from "@/lib/crm/subjects";
import { businessDateString, parseBusinessDateTime } from "@/lib/dates/business";
import { db } from "@/lib/db";
import {
  activities,
  projectLinks,
  projectMilestones,
  projectPhases,
  projectRisks,
  projectSettings,
  projectTemplateItems,
  projectTemplates,
  projects,
  tasks,
  workspaces,
} from "@/lib/db/schema";
import { formVersion, STALE_ERROR } from "@/lib/forms";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { planMove } from "./board";
import { DEFAULT_PROJECT_PHASES, PROJECT_RISK_SEVERITY_LABELS, PROJECT_STATUS_LABELS } from "./labels";
import { expandTemplate, type TemplateItemInput } from "./template";
import { SEED_TEMPLATES } from "./templates-seed";

// Every change to a project, for the pages and the assistant alike. A change and
// its timeline entry are saved together or not at all. Callers check who is
// asking; this checks that everything named is in the workspace, and that a
// phase or milestone belongs to the project it is used on.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Project = typeof projects.$inferSelect;
type Task = typeof tasks.$inferSelect;
type Milestone = typeof projectMilestones.$inferSelect;
type Risk = typeof projectRisks.$inferSelect;

/** Entries made from the pages count as the system's, so nobody can delete them as if they were notes. */
export type Actor = { workspaceId: string; userId: string; source?: "mcp" };

/** Something the person can put right. The message is for them to read. */
export class ProjectError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

/** What can be empty may be left out: a new record has none, and an old one keeps what it has. */
type Values<T> = { [K in keyof T as null extends T[K] ? never : K]: T[K] } & {
  [K in keyof T as null extends T[K] ? K : never]?: T[K];
};

type Gone = { error: "not_found" };
const GONE: Gone = { error: "not_found" };

type LogEntry = {
  type: (typeof activities.$inferInsert)["type"];
  /** Tells these apart from notes people write, which have none. */
  kind: string;
  subject: string;
  body?: string | null;
  from?: string | null;
  to?: string | null;
};

async function log(tx: Tx, actor: Actor, projectId: string, entries: LogEntry[]) {
  if (entries.length === 0) return;
  await tx.insert(activities).values(
    entries.map(({ type, subject, body, ...metadata }) => ({
      workspaceId: actor.workspaceId,
      type,
      source: actor.source ?? ("system" as const),
      subjectType: "project" as const,
      subjectId: projectId,
      subject,
      body,
      metadata,
      createdBy: actor.userId,
    })),
  );
}

async function auditDelete(
  tx: Tx,
  actor: Actor,
  entityType: string,
  row: { id: string } & Record<string, unknown>,
  name: string,
) {
  await audit(
    {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      via: actor.source ?? "web",
      action: `${entityType}.delete`,
      entityType,
      entityId: row.id,
      summary: `Deleted ${entityType.replace("_", " ")} ${name}`,
      before: row,
    },
    tx,
  );
}

const inWorkspace = (table: typeof projects | typeof projectTemplates, workspaceId: string, id: string) =>
  and(eq(table.id, id), eq(table.workspaceId, workspaceId));

/** Holds the project for the rest of the transaction, so that two changes to it take turns. */
async function lockProject(tx: Tx, workspaceId: string, id: string): Promise<Project | undefined> {
  const [project] = await tx.select().from(projects).where(inWorkspace(projects, workspaceId, id)).for("update");
  return project;
}

async function requireProject(tx: Tx, workspaceId: string, id: string): Promise<Project> {
  const project = await lockProject(tx, workspaceId, id);
  if (!project) throw new ProjectError("This project has been deleted.");
  return project;
}

function checkVersion(row: { updatedAt: Date }, version: string | undefined) {
  if (version && version !== formVersion(row.updatedAt)) throw new ProjectError(STALE_ERROR);
}

function checkDates(startDate: string | null | undefined, endDate: string | null | undefined) {
  if (startDate && endDate && endDate < startDate) {
    throw new ProjectError("The target end is before the start", "endDate");
  }
}

/** Checks that what a form or the assistant points at is in this workspace. */
async function checkLinks(
  workspaceId: string,
  links: {
    organizationId?: string | null;
    dealId?: string | null;
    templateId?: string | null;
    ownerId?: string | null;
    assignedTo?: string | null;
  },
) {
  const records = [
    ["organization", "organizationId", "company"],
    ["deal", "dealId", "deal"],
    ["template", "templateId", "template"],
  ] as const;
  for (const [type, field, noun] of records) {
    const id = links[field];
    if (id && !(await entityInWorkspace(type, id, workspaceId))) {
      throw new ProjectError(`That ${noun} has been deleted. Choose another.`, field);
    }
  }
  const people = (["ownerId", "assignedTo"] as const).filter((field) => links[field]);
  if (people.length === 0) return;
  const members = await getWorkspaceMembers(workspaceId);
  for (const field of people) {
    if (!members.some((m) => m.id === links[field])) {
      throw new ProjectError("That person is no longer in this workspace. Choose someone else.", field);
    }
  }
}

/** Checks that a phase and a milestone belong to this project, not to another one. */
async function checkPlace(
  tx: Tx,
  projectId: string,
  place: { phaseId?: string | null; milestoneId?: string | null },
  phaseField: string,
) {
  if (place.phaseId) {
    const [phase] = await tx
      .select({ id: projectPhases.id })
      .from(projectPhases)
      .where(and(eq(projectPhases.id, place.phaseId), eq(projectPhases.projectId, projectId)));
    if (!phase) throw new ProjectError("That phase is not one of this project's. Choose another.", phaseField);
  }
  if (place.milestoneId) {
    const [milestone] = await tx
      .select({ id: projectMilestones.id })
      .from(projectMilestones)
      .where(and(eq(projectMilestones.id, place.milestoneId), eq(projectMilestones.projectId, projectId)));
    if (!milestone) {
      throw new ProjectError("That milestone is not one of this project's. Choose another.", "milestoneId");
    }
  }
}

// --- Projects --------------------------------------------------------------

type ProjectValues = Values<
  Pick<
    Project,
    | "name"
    | "organizationId"
    | "dealId"
    | "ownerId"
    | "status"
    | "health"
    | "description"
    | "successCriteria"
    | "startDate"
    | "endDate"
    | "projectType"
    | "notes"
  >
>;

/** With a template, the project starts with the template's phases, milestones and tasks. */
export async function createProjectCore(
  input: Actor & ProjectValues & { templateId?: string | null },
): Promise<{ id: string }> {
  const { workspaceId, userId, source, ...values } = input;
  const actor = { workspaceId, userId, source };
  checkDates(values.startDate, values.endDate);
  await checkLinks(workspaceId, values);

  return db.transaction(async (tx) => {
    const [project] = await tx
      .insert(projects)
      .values({ ...values, workspaceId, completedAt: values.status === "completed" ? new Date() : null })
      .returning();
    const template = values.templateId ? await fillFromTemplate(tx, actor, project, values.templateId) : null;
    await log(tx, actor, project.id, [
      {
        type: "note",
        kind: "created",
        subject: "Project created",
        body: template ? `From the template ${template}` : null,
      },
    ]);
    return { id: project.id };
  });
}

/** Adds a template's phases, milestones and tasks to a new project. Returns the template's name. */
async function fillFromTemplate(tx: Tx, actor: Actor, project: Project, templateId: string): Promise<string> {
  const { workspaceId } = actor;
  const [template] = await tx
    .select({ name: projectTemplates.name })
    .from(projectTemplates)
    .where(inWorkspace(projectTemplates, workspaceId, templateId));
  if (!template) throw new ProjectError("That template has been deleted. Choose another.", "templateId");

  const items: TemplateItemInput[] = await tx
    .select()
    .from(projectTemplateItems)
    .where(
      and(eq(projectTemplateItems.templateId, templateId), eq(projectTemplateItems.workspaceId, workspaceId)),
    );
  const plan = expandTemplate(items, project.startDate ?? businessDateString());

  const phases = await addPhases(tx, project, plan.phases);
  const phaseId = (name: string | null) => phases.find((p) => p.name === name)?.id ?? null;

  if (plan.milestones.length > 0) {
    await tx.insert(projectMilestones).values(
      plan.milestones.map((m) => ({
        workspaceId,
        projectId: project.id,
        phaseId: phaseId(m.phaseName),
        name: m.name,
        description: m.description,
        dueDate: m.due,
        sortOrder: m.sortOrder,
      })),
    );
  }
  if (plan.tasks.length > 0) {
    await tx.insert(tasks).values(
      plan.tasks.map((t) => ({
        workspaceId,
        title: t.name,
        description: t.description,
        subjectType: "project" as const,
        subjectId: project.id,
        projectPhaseId: phaseId(t.phaseName),
        dueAt: parseBusinessDateTime(t.due),
        sortOrder: t.sortOrder,
        createdBy: actor.userId,
      })),
    );
  }
  if (phases.length > 0) {
    await tx.update(projects).set({ currentPhaseId: phases[0].id }).where(eq(projects.id, project.id));
  }
  return template.name;
}

/** Adds phases to a project that has none, and returns them in order. */
async function addPhases(tx: Tx, project: Project, phases: { name: string; sortOrder: number }[]) {
  if (phases.length === 0) return [];
  const rows = await tx
    .insert(projectPhases)
    .values(phases.map((phase) => ({ ...phase, workspaceId: project.workspaceId, projectId: project.id })))
    .returning();
  return rows.sort((a, b) => a.sortOrder - b.sortOrder);
}

export type ProjectPatch = Partial<ProjectValues> & {
  currentPhaseId?: string | null;
  /** 0 to 100, in place of the figure worked out from the tasks. Null goes back to that. */
  progressManual?: number | null;
};

/** Changes only what `patch` mentions. */
export async function updateProjectCore(
  args: Actor & { id: string; patch: ProjectPatch; version?: string },
): Promise<{ updated: Project } | Gone> {
  const { id, patch, version, ...actor } = args;
  await checkLinks(actor.workspaceId, patch);
  return db.transaction(async (tx) => {
    const before = await lockProject(tx, actor.workspaceId, id);
    if (!before) return GONE;
    checkVersion(before, version);
    const after = { ...before, ...definedOnly(patch) };
    checkDates(after.startDate, after.endDate);
    await checkPlace(tx, id, { phaseId: patch.currentPhaseId }, "currentPhaseId");
    return { updated: await applyPatch(tx, actor, before, patch) };
  });
}

const definedOnly = <T extends object>(patch: T): Partial<T> =>
  Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<T>;

/** Saves the change, and notes a new status, phase or owner on the timeline. */
async function applyPatch(tx: Tx, actor: Actor, before: Project, patch: ProjectPatch): Promise<Project> {
  const newStatus = patch.status !== undefined && patch.status !== before.status ? patch.status : null;
  const [updated] = await tx
    .update(projects)
    .set({
      ...patch,
      ...(newStatus ? { completedAt: newStatus === "completed" ? new Date() : null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(projects.id, before.id))
    .returning();

  const entries: LogEntry[] = [];
  if (newStatus) {
    entries.push({
      type: "status_change",
      kind: "status",
      subject: `Status changed from ${PROJECT_STATUS_LABELS[before.status]} to ${PROJECT_STATUS_LABELS[newStatus]}`,
      from: before.status,
      to: newStatus,
    });
  }
  if (updated.currentPhaseId !== before.currentPhaseId) {
    const phases = await tx.select().from(projectPhases).where(eq(projectPhases.projectId, before.id));
    const nameOf = (id: string | null) => phases.find((p) => p.id === id)?.name ?? "no phase";
    entries.push({
      type: "status_change",
      kind: "phase",
      subject: `Phase changed from ${nameOf(before.currentPhaseId)} to ${nameOf(updated.currentPhaseId)}`,
      from: before.currentPhaseId,
      to: updated.currentPhaseId,
    });
  }
  if (updated.ownerId !== before.ownerId) {
    const members = await getWorkspaceMembers(actor.workspaceId);
    const nameOf = (id: string | null) =>
      id ? (members.find((m) => m.id === id)?.name ?? "someone who has left") : "nobody";
    entries.push({
      type: "note",
      kind: "owner",
      subject: `Owner changed from ${nameOf(before.ownerId)} to ${nameOf(updated.ownerId)}`,
      from: before.ownerId,
      to: updated.ownerId,
    });
  }
  await log(tx, actor, before.id, entries);
  return updated;
}

/** Puts a project in a column of the board: one of its phases, no phase, or completed. */
export async function moveProjectOnBoardCore(
  args: Actor & { projectId: string; targetColumn: string },
): Promise<{ updated: Project } | Gone> {
  const { projectId, targetColumn, ...actor } = args;
  return db.transaction(async (tx) => {
    const project = await lockProject(tx, actor.workspaceId, projectId);
    if (!project) return GONE;
    let phases = await tx
      .select({ id: projectPhases.id, name: projectPhases.name })
      .from(projectPhases)
      .where(eq(projectPhases.projectId, projectId))
      .orderBy(asc(projectPhases.sortOrder));
    const [settings] = await tx
      .select({ defaultPhases: projectSettings.defaultPhases })
      .from(projectSettings)
      .where(eq(projectSettings.workspaceId, actor.workspaceId));
    const defaults = settings?.defaultPhases ?? [...DEFAULT_PROJECT_PHASES];

    const plan = planMove({ status: project.status, phases: phases.map((p) => p.name) }, targetColumn, defaults);
    if (!plan) throw new ProjectError(`This project has no phase called ${targetColumn}.`);
    if (plan.adoptDefaults) {
      phases = await addPhases(tx, project, defaults.map((name, sortOrder) => ({ name, sortOrder })));
    }
    const currentPhaseId = plan.phase && phases.find((p) => p.name === plan.phase)?.id;
    return { updated: await applyPatch(tx, actor, project, { status: plan.status ?? undefined, currentPhaseId }) };
  });
}

/** Deletes a project with its tasks and timeline, which no foreign key would take with it. */
export async function deleteProjectCore(args: Actor & { id: string }): Promise<void> {
  const { id, ...actor } = args;
  await db.transaction(async (tx) => {
    const project = await lockProject(tx, actor.workspaceId, id);
    if (!project) return;
    await deleteSubjectRows(tx, actor.workspaceId, { type: "project", id });
    await tx.delete(projects).where(eq(projects.id, id));
    await auditDelete(tx, actor, "project", project, project.name);
  });
}

// --- Tasks -----------------------------------------------------------------

type TaskValues = Values<
  Pick<Task, "title" | "description" | "dueAt" | "priority" | "assignedTo" | "projectPhaseId" | "milestoneId">
>;

export async function createProjectTaskCore(
  input: Actor & TaskValues & { projectId: string },
): Promise<{ id: string }> {
  const { workspaceId, userId, source, projectId, ...values } = input;
  await checkLinks(workspaceId, values);
  return db.transaction(async (tx) => {
    await requireProject(tx, workspaceId, projectId);
    await checkPlace(
      tx,
      projectId,
      { phaseId: values.projectPhaseId, milestoneId: values.milestoneId },
      "projectPhaseId",
    );
    const [task] = await tx
      .insert(tasks)
      .values({ ...values, workspaceId, subjectType: "project", subjectId: projectId, createdBy: userId })
      .returning({ id: tasks.id });
    await log(tx, { workspaceId, userId, source }, projectId, [
      { type: "note", kind: "task_added", subject: `Task added: ${values.title}` },
    ]);
    return task;
  });
}

const projectTasks = (actor: Actor, projectId: string, ids: string[]) =>
  and(
    eq(tasks.workspaceId, actor.workspaceId),
    eq(tasks.subjectType, "project"),
    eq(tasks.subjectId, projectId),
    inArray(tasks.id, ids),
  );

/** `dueDay` is YYYY-MM-DD. A task that was due at a certain time keeps it when the day stays the same. */
export async function updateProjectTaskCore(
  args: Actor & {
    projectId: string;
    id: string;
    patch: Omit<TaskValues, "dueAt"> & { dueDay?: string | null };
    version?: string;
  },
): Promise<{ updated: Task } | Gone> {
  const { projectId, id, patch, version, ...actor } = args;
  await checkLinks(actor.workspaceId, patch);
  return db.transaction(async (tx) => {
    const mine = projectTasks(actor, projectId, [id]);
    const [before] = await tx.select().from(tasks).where(mine).for("update");
    if (!before) return GONE;
    checkVersion(before, version);
    await checkPlace(
      tx,
      projectId,
      { phaseId: patch.projectPhaseId, milestoneId: patch.milestoneId },
      "projectPhaseId",
    );
    const { dueDay, ...values } = patch;
    const sameDay = before.dueAt && dueDay === businessDateString(before.dueAt);
    const dueAt = dueDay === undefined || sameDay ? undefined : parseBusinessDateTime(dueDay);
    const [updated] = await tx
      .update(tasks)
      .set({ ...values, dueAt, updatedAt: new Date() })
      .where(mine)
      .returning();
    return { updated };
  });
}

/**
 * Sets the status, the person, or both, on one task or many. Each task that
 * becomes done goes on the timeline, however it was marked.
 */
export async function setProjectTasksCore(
  args: Actor & { projectId: string; ids: string[]; status?: Task["status"]; assignedTo?: string | null },
): Promise<{ count: number }> {
  const { projectId, ids, status, assignedTo, ...actor } = args;
  if (ids.length === 0) return { count: 0 };
  await checkLinks(actor.workspaceId, { assignedTo });
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(tasks).where(projectTasks(actor, projectId, ids)).for("update");
    const now = new Date();
    if (assignedTo !== undefined) {
      await tx
        .update(tasks)
        .set({ assignedTo, updatedAt: now })
        .where(projectTasks(actor, projectId, ids));
    }
    const changing = status ? rows.filter((t) => t.status !== status) : [];
    if (status && changing.length > 0) {
      await tx
        .update(tasks)
        .set({ status, completedAt: status === "done" ? now : null, updatedAt: now })
        .where(projectTasks(actor, projectId, changing.map((t) => t.id)));
    }
    if (status === "done") {
      await log(
        tx,
        actor,
        projectId,
        changing.map((t) => ({ type: "task_completed", kind: "task_done", subject: `Task done: ${t.title}` })),
      );
    }
    return { count: rows.length };
  });
}

export async function deleteProjectTaskCore(args: Actor & { projectId: string; id: string }): Promise<void> {
  const { projectId, id, ...actor } = args;
  await db.transaction(async (tx) => {
    const [task] = await tx.delete(tasks).where(projectTasks(actor, projectId, [id])).returning();
    if (task) await auditDelete(tx, actor, "task", task, task.title);
  });
}

// --- Milestones ------------------------------------------------------------

type MilestoneValues = Values<
  Pick<Milestone, "name" | "description" | "dueDate" | "phaseId" | "ownerId">
>;

const oneMilestone = (actor: Actor, id: string) =>
  and(eq(projectMilestones.id, id), eq(projectMilestones.workspaceId, actor.workspaceId));

export async function createMilestoneCore(
  input: Actor & MilestoneValues & { projectId: string },
): Promise<{ id: string }> {
  const { workspaceId, projectId, name, description, dueDate, phaseId, ownerId } = input;
  await checkLinks(workspaceId, { ownerId });
  return db.transaction(async (tx) => {
    await requireProject(tx, workspaceId, projectId);
    await checkPlace(tx, projectId, { phaseId }, "phaseId");
    const [milestone] = await tx
      .insert(projectMilestones)
      .values({ workspaceId, projectId, name, description, dueDate, phaseId, ownerId })
      .returning({ id: projectMilestones.id });
    return milestone;
  });
}

export async function updateMilestoneCore(
  args: Actor & { id: string; patch: MilestoneValues; version?: string },
): Promise<{ updated: Milestone } | Gone> {
  const { id, patch, version, ...actor } = args;
  await checkLinks(actor.workspaceId, { ownerId: patch.ownerId });
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(projectMilestones).where(oneMilestone(actor, id)).for("update");
    if (!before) return GONE;
    checkVersion(before, version);
    await checkPlace(tx, before.projectId, { phaseId: patch.phaseId }, "phaseId");
    const [updated] = await tx
      .update(projectMilestones)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(projectMilestones.id, id))
      .returning();
    return { updated };
  });
}

export const completeMilestoneCore = (args: Actor & { id: string }) => setMilestoneDone(args, true);
export const reopenMilestoneCore = (args: Actor & { id: string }) => setMilestoneDone(args, false);

async function setMilestoneDone(
  { id, ...actor }: Actor & { id: string },
  done: boolean,
): Promise<{ updated: Milestone } | Gone> {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(projectMilestones).where(oneMilestone(actor, id)).for("update");
    if (!before) return GONE;
    // Somebody else got there first. Once on the timeline is enough.
    if (Boolean(before.completedAt) === done) return { updated: before };
    const [updated] = await tx
      .update(projectMilestones)
      .set({ completedAt: done ? new Date() : null, updatedAt: new Date() })
      .where(eq(projectMilestones.id, id))
      .returning();
    await log(tx, actor, before.projectId, [
      done
        ? { type: "milestone_completed", kind: "milestone_done", subject: `Milestone reached: ${before.name}` }
        : { type: "status_change", kind: "milestone_reopened", subject: `Milestone reopened: ${before.name}` },
    ]);
    return { updated };
  });
}

export async function deleteMilestoneCore({ id, ...actor }: Actor & { id: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const [milestone] = await tx.delete(projectMilestones).where(oneMilestone(actor, id)).returning();
    if (milestone) await auditDelete(tx, actor, "project_milestone", milestone, milestone.name);
  });
}

// --- Risks and blockers ----------------------------------------------------

type RiskValues = Values<
  Pick<Risk, "kind" | "title" | "description" | "severity" | "likelihood" | "ownerId" | "mitigation">
>;

const oneRisk = (actor: Actor, id: string) =>
  and(eq(projectRisks.id, id), eq(projectRisks.workspaceId, actor.workspaceId));

const riskNoun = (kind: Risk["kind"]) => (kind === "blocker" ? "Blocker" : "Risk");

/** A blocker has already happened, so it has no likelihood. */
const riskValues = (values: RiskValues): RiskValues => ({
  kind: values.kind,
  title: values.title,
  description: values.description,
  severity: values.severity,
  likelihood: values.kind === "blocker" ? null : values.likelihood,
  ownerId: values.ownerId,
  mitigation: values.mitigation,
});

export async function raiseRiskCore(
  input: Actor & RiskValues & { projectId: string },
): Promise<{ id: string }> {
  const { workspaceId, userId, source, projectId, kind, title, severity } = input;
  await checkLinks(workspaceId, { ownerId: input.ownerId });
  return db.transaction(async (tx) => {
    await requireProject(tx, workspaceId, projectId);
    const [risk] = await tx
      .insert(projectRisks)
      .values({ ...riskValues(input), workspaceId, projectId })
      .returning({ id: projectRisks.id });
    await log(tx, { workspaceId, userId, source }, projectId, [
      {
        type: "risk_raised",
        kind: "risk_raised",
        subject: `${riskNoun(kind)} raised: ${title}`,
        body: `Severity: ${PROJECT_RISK_SEVERITY_LABELS[severity].toLowerCase()}`,
      },
    ]);
    return risk;
  });
}

export async function updateRiskCore(
  args: Actor & { id: string; patch: RiskValues; version?: string },
): Promise<{ updated: Risk } | Gone> {
  const { id, patch, version, ...actor } = args;
  await checkLinks(actor.workspaceId, { ownerId: patch.ownerId });
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(projectRisks).where(oneRisk(actor, id)).for("update");
    if (!before) return GONE;
    checkVersion(before, version);
    const [updated] = await tx
      .update(projectRisks)
      .set({ ...riskValues(patch), updatedAt: new Date() })
      .where(eq(projectRisks.id, id))
      .returning();
    return { updated };
  });
}

export const resolveRiskCore = ({ resolution, ...args }: Actor & { id: string; resolution: string | null }) =>
  setRiskResolved(args, { resolution });
export const reopenRiskCore = (args: Actor & { id: string }) => setRiskResolved(args, null);

async function setRiskResolved(
  { id, ...actor }: Actor & { id: string },
  resolved: { resolution: string | null } | null,
): Promise<{ updated: Risk } | Gone> {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(projectRisks).where(oneRisk(actor, id)).for("update");
    if (!before) return GONE;
    if ((before.status === "resolved") === Boolean(resolved)) return { updated: before };
    const [updated] = await tx
      .update(projectRisks)
      .set({
        status: resolved ? "resolved" : "open",
        resolution: resolved?.resolution ?? null,
        resolvedAt: resolved ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(projectRisks.id, id))
      .returning();
    const noun = riskNoun(before.kind);
    await log(tx, actor, before.projectId, [
      resolved
        ? {
            type: "risk_resolved",
            kind: "risk_resolved",
            subject: `${noun} resolved: ${before.title}`,
            body: resolved.resolution,
          }
        : { type: "risk_raised", kind: "risk_reopened", subject: `${noun} reopened: ${before.title}` },
    ]);
    return { updated };
  });
}

export async function deleteRiskCore({ id, ...actor }: Actor & { id: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const [risk] = await tx.delete(projectRisks).where(oneRisk(actor, id)).returning();
    if (risk) await auditDelete(tx, actor, "project_risk", risk, risk.title);
  });
}

// --- Links -----------------------------------------------------------------

export async function addLinkCore(
  input: Actor & { projectId: string; title: string; url: string; kind?: string | null },
): Promise<{ id: string }> {
  const { workspaceId, userId, source, projectId, title, url, kind } = input;
  return db.transaction(async (tx) => {
    await requireProject(tx, workspaceId, projectId);
    const [link] = await tx
      .insert(projectLinks)
      .values({ workspaceId, projectId, title, url, kind, createdBy: userId })
      .returning({ id: projectLinks.id });
    await log(tx, { workspaceId, userId, source }, projectId, [
      { type: "note", kind: "link_added", subject: `Link added: ${title}`, body: url },
    ]);
    return link;
  });
}

export async function deleteLinkCore({ id, ...actor }: Actor & { id: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const [link] = await tx
      .delete(projectLinks)
      .where(and(eq(projectLinks.id, id), eq(projectLinks.workspaceId, actor.workspaceId)))
      .returning();
    if (link) await auditDelete(tx, actor, "project_link", link, link.title);
  });
}

// --- Templates and the usual phases ----------------------------------------

type TemplateValues = { name: string; description?: string | null; projectType?: string | null };

export async function createTemplateCore(input: Actor & TemplateValues): Promise<{ id: string }> {
  const { workspaceId, name, description, projectType } = input;
  const [template] = await db
    .insert(projectTemplates)
    .values({ workspaceId, name, description, projectType })
    .returning({ id: projectTemplates.id });
  return template;
}

async function lockTemplate(tx: Tx, actor: Actor, id: string, version: string | undefined) {
  const [template] = await tx
    .select()
    .from(projectTemplates)
    .where(inWorkspace(projectTemplates, actor.workspaceId, id))
    .for("update");
  if (template) checkVersion(template, version);
  return template;
}

/** Saves a template's details, and swaps everything in it for `items`, in the order given. */
export async function saveTemplateCore(
  args: Actor & {
    id: string;
    values: TemplateValues;
    items: Omit<TemplateItemInput, "sortOrder">[];
    version?: string;
  },
): Promise<{ id: string } | Gone> {
  const { id, values, items, version, ...actor } = args;
  return db.transaction(async (tx) => {
    if (!(await lockTemplate(tx, actor, id, version))) return GONE;
    await tx.update(projectTemplates).set({ ...values, updatedAt: new Date() }).where(eq(projectTemplates.id, id));
    await tx.delete(projectTemplateItems).where(eq(projectTemplateItems.templateId, id));
    if (items.length > 0) {
      const { workspaceId } = actor;
      await tx
        .insert(projectTemplateItems)
        .values(items.map((item, sortOrder) => ({ ...item, sortOrder, workspaceId, templateId: id })));
    }
    return { id };
  });
}

/** Projects made from it keep everything they have. */
export async function deleteTemplateCore({ id, ...actor }: Actor & { id: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const template = await lockTemplate(tx, actor, id, undefined);
    if (!template) return;
    const items = await tx.select().from(projectTemplateItems).where(eq(projectTemplateItems.templateId, id));
    await tx.delete(projectTemplates).where(eq(projectTemplates.id, id));
    await auditDelete(tx, actor, "project_template", { ...template, items }, template.name);
  });
}

/** Gives a workspace with no templates its own copies of the built-in ones. */
export async function seedDefaultTemplatesCore(workspaceId: string): Promise<{ createdCount: number }> {
  return db.transaction(async (tx) => {
    // Two people opening the page at once must not each add a set.
    await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).for("update");
    const [existing] = await tx
      .select({ id: projectTemplates.id })
      .from(projectTemplates)
      .where(eq(projectTemplates.workspaceId, workspaceId))
      .limit(1);
    if (existing) return { createdCount: 0 };
    for (const { items, name, description, projectType } of SEED_TEMPLATES) {
      const [template] = await tx
        .insert(projectTemplates)
        .values({ workspaceId, name, description, projectType })
        .returning({ id: projectTemplates.id });
      await tx
        .insert(projectTemplateItems)
        .values(items.map((item) => ({ ...item, workspaceId, templateId: template.id })));
    }
    return { createdCount: SEED_TEMPLATES.length };
  });
}

export async function updateDefaultPhasesCore(
  args: Actor & { defaultPhases: string[]; version?: string },
): Promise<void> {
  const { workspaceId, defaultPhases, version } = args;
  await db.transaction(async (tx) => {
    const mine = eq(projectSettings.workspaceId, workspaceId);
    const [before] = await tx.select().from(projectSettings).where(mine).for("update");
    if (before) checkVersion(before, version);
    await tx
      .insert(projectSettings)
      .values({ workspaceId, defaultPhases })
      .onConflictDoUpdate({ target: projectSettings.workspaceId, set: { defaultPhases, updatedAt: new Date() } });
  });
}
