// The board's columns come from the phases projects have, plus one for
// projects with no phase yet and one for finished ones. No database here.

export const UNPHASED_COLUMN = "__unphased";
export const COMPLETE_COLUMN = "__complete";

export type BoardColumn = { key: string; label: string };

/** "Solution Design" and "Solution design" are one phase, and share a column. */
const phaseKey = (name: string) => name.trim().toLowerCase();

/**
 * Every phase that one of the unfinished projects has, between "no phase yet"
 * and "completed". The workspace's usual phases give the order, and a phase that
 * only some project has goes after the one that comes before it there.
 */
export function boardColumns(defaultPhases: string[], projectPhases: string[][]): BoardColumn[] {
  // The first spelling of a name is the one on the column.
  const labels = new Map([...projectPhases.flat().toReversed(), ...defaultPhases.toReversed()].map((n) => [phaseKey(n), n]));
  const keys = [...new Set(defaultPhases.map(phaseKey))];
  for (const phases of projectPhases) {
    let last = -1;
    for (const key of phases.map(phaseKey)) {
      const at = keys.indexOf(key);
      if (at === -1) keys.splice(++last, 0, key);
      else last = at;
    }
  }
  const used = keys.filter(
    (key) => projectPhases.length === 0 || projectPhases.some((phases) => canMoveTo(key, phases, defaultPhases)),
  );
  return [
    { key: UNPHASED_COLUMN, label: "No phase yet" },
    ...used.map((key) => ({ key, label: labels.get(key) ?? key })),
    { key: COMPLETE_COLUMN, label: "Completed" },
  ];
}

/** Which column a project sits in. */
export function columnForProject(project: { currentPhaseName: string | null; status: string }): string {
  if (project.status === "completed") return COMPLETE_COLUMN;
  return project.currentPhaseName === null ? UNPHASED_COLUMN : phaseKey(project.currentPhaseName);
}

/** A project's own name for the phase of a column. One with no phases goes by the workspace's. */
const phaseIn = (column: string, projectPhases: string[], defaultPhases: string[]) =>
  (projectPhases.length > 0 ? projectPhases : defaultPhases).find((name) => phaseKey(name) === phaseKey(column));

/** Whether a project can be dropped in a column: only on a phase of its own. */
export function canMoveTo(column: string, projectPhases: string[], defaultPhases: string[]): boolean {
  if (column === UNPHASED_COLUMN || column === COMPLETE_COLUMN) return true;
  return phaseIn(column, projectPhases, defaultPhases) !== undefined;
}

export type MovePlan = {
  /** The phase to put it in, by name. Null for none, undefined to leave it where it is. */
  phase: string | null | undefined;
  /** The project has no phases, so it takes the workspace's first. */
  adoptDefaults: boolean;
  /** Null when the status stays as it is. */
  status: "in_progress" | "completed" | null;
};

/** What moving a project to a column does, or null if it has no such phase. */
export function planMove(
  project: { status: string; phases: string[] },
  column: string,
  defaultPhases: string[],
): MovePlan | null {
  if (!canMoveTo(column, project.phases, defaultPhases)) return null;
  if (column === COMPLETE_COLUMN) {
    return { phase: undefined, adoptDefaults: false, status: project.status === "completed" ? null : "completed" };
  }
  const reopened = project.status === "completed";
  if (column === UNPHASED_COLUMN) {
    return { phase: null, adoptDefaults: false, status: reopened ? "in_progress" : null };
  }
  return {
    phase: phaseIn(column, project.phases, defaultPhases),
    adoptDefaults: project.phases.length === 0,
    // Being in a phase means the work has begun.
    status: reopened || project.status === "not_started" ? "in_progress" : null,
  };
}
