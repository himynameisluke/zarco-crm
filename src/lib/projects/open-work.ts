/** What is not finished on a project. */
export type OpenWork = { tasks: number; milestones: number; blockers: number };

const count = (n: number, noun: string) => (n > 0 ? [`${n} open ${noun}${n === 1 ? "" : "s"}`] : []);

/** "3 open tasks, 1 open milestone and 1 open blocker". Null when everything is done. */
export function openWork({ tasks, milestones, blockers }: OpenWork): string | null {
  const parts = [...count(tasks, "task"), ...count(milestones, "milestone"), ...count(blockers, "blocker")];
  const last = parts.pop();
  if (!last) return null;
  return parts.length > 0 ? `${parts.join(", ")} and ${last}` : last;
}
