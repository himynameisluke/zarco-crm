const tasks = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

/** The morning notification: "3 tasks due today", with "2 more are overdue" under it. */
export function reminderText({ today, overdue }: { today: number; overdue: number }): {
  title: string;
  body: string | null;
} {
  if (today === 0) return { title: `${tasks(overdue)} overdue`, body: "Nothing else is due today" };
  return {
    title: `${tasks(today)} due today`,
    body: overdue === 0 ? null : `${overdue} more ${overdue === 1 ? "is" : "are"} overdue`,
  };
}
