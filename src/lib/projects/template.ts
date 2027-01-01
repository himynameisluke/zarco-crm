// Turns a template's items into the phases, milestones and tasks a new project
// starts with. Milestones and tasks name their phase, because the phases have
// no ids until they are saved. No database here.

import { addDays } from "@/lib/dates/calendar";

export type TemplateItemKind = "phase" | "milestone" | "task";

export type TemplateItemInput = {
  kind: TemplateItemKind;
  name: string;
  description: string | null;
  phaseName: string | null;
  /** Days after the project starts. */
  offsetDays: number | null;
  sortOrder: number;
};

export type ExpandedPhase = { name: string; sortOrder: number };
export type ExpandedWork = {
  name: string;
  description: string | null;
  /** YYYY-MM-DD */
  due: string | null;
  phaseName: string | null;
  sortOrder: number;
};
export type ExpandedTemplate = { phases: ExpandedPhase[]; milestones: ExpandedWork[]; tasks: ExpandedWork[] };

/** `startDate` is YYYY-MM-DD. */
export function expandTemplate(items: TemplateItemInput[], startDate: string): ExpandedTemplate {
  const inOrder = (kind: TemplateItemKind) =>
    items.filter((i) => i.kind === kind).sort((a, b) => a.sortOrder - b.sortOrder);
  const work = (item: TemplateItemInput): ExpandedWork => ({
    name: item.name,
    description: item.description,
    due: item.offsetDays === null ? null : addDays(startDate, item.offsetDays),
    phaseName: item.phaseName,
    sortOrder: item.sortOrder,
  });
  return {
    phases: inOrder("phase").map(({ name, sortOrder }) => ({ name, sortOrder })),
    milestones: inOrder("milestone").map(work),
    tasks: inOrder("task").map(work),
  };
}

/** The day the last of a template's work is due, or null if none of it has a day. */
export function lastDay(items: Pick<TemplateItemInput, "offsetDays">[], startDate: string): string | null {
  const offsets = items.map((i) => i.offsetDays).filter((d) => d !== null);
  return offsets.length ? addDays(startDate, Math.max(...offsets)) : null;
}

/**
 * A template's milestones and tasks in the order its editor shows them. The
 * built-in templates count from 0 again in every phase, so theirs go by phase
 * first. Once a template is saved in the editor, its numbers never repeat.
 */
export function workInOrder<T extends TemplateItemInput>(items: T[]): T[] {
  const phases = items.filter((item) => item.kind === "phase").map((item) => item.name);
  const work = items.filter((item) => item.kind !== "phase");
  const countedByPhase = new Set(work.map((item) => `${item.kind} ${item.sortOrder}`)).size < work.length;
  const phaseAt = (item: T) => (countedByPhase ? phases.indexOf(item.phaseName ?? "") : 0);
  return work.toSorted((a, b) => phaseAt(a) - phaseAt(b) || a.sortOrder - b.sortOrder);
}
