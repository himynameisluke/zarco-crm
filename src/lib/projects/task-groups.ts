import { isOpenTaskStatus, type TaskStatusValue } from "./labels";

type GroupableTask = {
  status: TaskStatusValue;
  dueAt: Date | null;
  projectPhaseId: string | null;
};

export type TaskGroup<T> = { id: string | null; name: string; open: T[]; finished: T[] };

const NEVER = Number.POSITIVE_INFINITY;

/**
 * Tasks under the phase they belong to, in the order of the phases, with those
 * of no phase last. Earliest due first; finished ones apart. Empty phases are
 * left out.
 */
export function groupTasks<T extends GroupableTask>(
  tasks: T[],
  phases: { id: string; name: string }[],
): TaskGroup<T>[] {
  // Sorting is stable, so tasks due together keep the order they came in.
  const byDue = tasks.toSorted((a, b) => {
    const [first, second] = [a.dueAt?.getTime() ?? NEVER, b.dueAt?.getTime() ?? NEVER];
    return first === second ? 0 : first - second;
  });
  return [...phases, { id: null, name: phases.length > 0 ? "No phase" : "Tasks" }]
    .map(({ id, name }) => {
      const own = byDue.filter((task) => task.projectPhaseId === id);
      return {
        id,
        name,
        open: own.filter((task) => isOpenTaskStatus(task.status)),
        finished: own.filter((task) => !isOpenTaskStatus(task.status)),
      };
    })
    .filter((group) => group.open.length + group.finished.length > 0);
}
