import { z } from "zod";

import { dateField, idField, requiredText, textField, urlField } from "@/lib/forms";

import {
  PROJECT_HEALTHS,
  PROJECT_LINK_KINDS,
  PROJECT_RISK_KINDS,
  PROJECT_RISK_LIKELIHOODS,
  PROJECT_RISK_SEVERITIES,
  PROJECT_STATUSES,
  PROJECT_TYPES,
  TASK_PRIORITIES,
} from "./labels";
import type { TemplateItemInput } from "./template";

// What the project forms send. No database here.

const choice = <const T extends readonly string[]>(values: T) =>
  z.enum(values, { error: "Choose one from the list" });

/** A dropdown with an empty first option. */
const optionalChoice = <const T extends readonly string[]>(values: T) =>
  z.preprocess((v) => (v === "" ? null : v), choice(values).nullish());

const projectFields = {
  name: requiredText("Give the project a name", 200),
  organizationId: idField,
  dealId: idField,
  ownerId: idField,
  projectType: optionalChoice(PROJECT_TYPES),
  status: choice(PROJECT_STATUSES),
  health: choice(PROJECT_HEALTHS),
  startDate: dateField,
  endDate: dateField,
  description: textField(10_000),
  successCriteria: textField(10_000),
  notes: textField(5000),
};

/** The whole form, for a new project or an old one. */
export const projectSchema = z
  .object(projectFields)
  .refine((p) => !p.startDate || !p.endDate || p.endDate >= p.startDate, {
    message: "The target end is before the start",
    path: ["endDate"],
  });

/** One change made on the project's own page. Anything left out stays as it is. */
export const projectPatchSchema = z
  .strictObject({
    status: projectFields.status,
    health: projectFields.health,
    ownerId: idField,
    startDate: dateField,
    endDate: dateField,
    currentPhaseId: idField,
    /** Left empty, the figure goes back to being worked out from the tasks. */
    progressManual: z.preprocess(
      (v) => (v === "" ? null : typeof v === "string" ? Number(v) : v),
      z
        .int("Enter a whole number from 0 to 100")
        .min(0, "Enter a whole number from 0 to 100")
        .max(100, "Enter a whole number from 0 to 100")
        .nullish(),
    ),
  })
  .partial();

export const taskSchema = z.object({
  title: requiredText("Say what needs doing", 500),
  description: textField(5000),
  dueDay: dateField,
  priority: choice(TASK_PRIORITIES),
  assignedTo: idField,
  projectPhaseId: idField,
  milestoneId: idField,
});

export const milestoneSchema = z.object({
  name: requiredText("Give the milestone a name", 200),
  description: textField(5000),
  dueDate: dateField,
  phaseId: idField,
  ownerId: idField,
});

export const riskSchema = z.object({
  kind: choice(PROJECT_RISK_KINDS),
  title: requiredText("Say what the problem is", 200),
  description: textField(5000),
  severity: choice(PROJECT_RISK_SEVERITIES),
  likelihood: optionalChoice(PROJECT_RISK_LIKELIHOODS),
  ownerId: idField,
  mitigation: textField(5000),
});

export const linkSchema = z.object({
  title: requiredText("Give the link a name", 200),
  url: urlField.refine((v) => Boolean(v), "Enter a web address").transform((v) => v as string),
  kind: optionalChoice(PROJECT_LINK_KINDS),
});

export const templateSchema = z.object({
  name: requiredText("Give the template a name", 200),
  description: textField(2000),
  projectType: optionalChoice(PROJECT_TYPES),
});

// --- Lists edited as a whole -------------------------------------------------

/**
 * What is wrong with a list of phases, or null. A name has to be given once
 * only: the board has one column for each, and templates go by the name.
 */
export function phasesProblem(names: string[]): string | null {
  const seen = new Set<string>();
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (!key) return "Give every phase a name, or remove it.";
    if (key.length > 200) return "Keep each phase's name under 200 characters.";
    if (seen.has(key)) return `“${name.trim()}” is there twice. Give each phase a name of its own.`;
    seen.add(key);
  }
  return names.length > 50 ? "Keep it to 50 phases." : null;
}

/** A template's milestone or task, as it stands in the editor. */
export type WorkDraft = {
  kind: "milestone" | "task";
  name: string;
  description: string;
  phaseName: string;
  /** Days after the start, as typed. */
  offsetDays: string;
};

export const MAX_TEMPLATE_WORK = 500;

/** What is wrong with a milestone or task, by field. Empty when nothing is. */
export function workProblems(work: WorkDraft, phases: string[]): Partial<Record<keyof WorkDraft, string>> {
  const problems: Partial<Record<keyof WorkDraft, string>> = {};
  if (!work.name.trim()) problems.name = `Give the ${work.kind} a name, or remove it`;
  else if (work.name.trim().length > 200) problems.name = "Keep this under 200 characters";
  if (work.description.trim().length > 2000) problems.description = "Keep this under 2000 characters";
  if (work.phaseName && !phases.includes(work.phaseName)) problems.phaseName = "Choose one of the phases above";
  const days = work.offsetDays.trim();
  if (days && !(/^\d{1,4}$/.test(days) && Number(days) <= 3650)) {
    problems.offsetDays = "Enter a whole number of days, up to 3650";
  }
  return problems;
}

const editorSchema = z.object({
  phases: z.array(z.string()),
  work: z
    .array(
      z.object({
        kind: z.enum(["milestone", "task"]),
        name: z.string(),
        description: z.string(),
        phaseName: z.string(),
        offsetDays: z.string(),
      }),
    )
    .max(MAX_TEMPLATE_WORK, `Keep it to ${MAX_TEMPLATE_WORK} milestones and tasks.`),
});

/** Parses JSON from a hidden field. Null when it is not JSON at all. */
function parseJson(value: unknown): unknown {
  try {
    return JSON.parse(String(value));
  } catch {
    return null;
  }
}

/** Reads the template editor's list. `error` is for the person to read. */
export function readTemplateItems(
  json: unknown,
): { items: Omit<TemplateItemInput, "sortOrder">[]; error?: undefined } | { error: string } {
  const parsed = editorSchema.safeParse(parseJson(json));
  if (!parsed.success) {
    const message = parsed.error.issues[0];
    return { error: message?.code === "too_big" ? message.message : "That did not arrive in one piece. Try again." };
  }
  const phases = parsed.data.phases.map((name) => name.trim());
  const problem = phasesProblem(phases);
  if (problem) return { error: problem };
  for (const work of parsed.data.work) {
    const [first] = Object.values(workProblems(work, phases));
    if (first) return { error: `${work.name.trim() || "One with no name"}: ${first}.` };
  }
  return {
    items: [
      ...phases.map((name) => ({
        kind: "phase" as const,
        name,
        description: null,
        phaseName: null,
        offsetDays: null,
      })),
      ...parsed.data.work.map((work) => ({
        kind: work.kind,
        name: work.name.trim(),
        description: work.description.trim() || null,
        phaseName: work.phaseName || null,
        offsetDays: work.offsetDays.trim() ? Number(work.offsetDays) : null,
      })),
    ],
  };
}

/** Reads the list of usual phases. */
export function readPhases(json: unknown): { phases: string[]; error?: undefined } | { error: string } {
  const parsed = z.array(z.string()).safeParse(parseJson(json));
  if (!parsed.success) return { error: "That did not arrive in one piece. Try again." };
  const phases = parsed.data.map((name) => name.trim());
  if (phases.length === 0) return { error: "Keep at least one phase." };
  const problem = phasesProblem(phases);
  return problem ? { error: problem } : { phases };
}
