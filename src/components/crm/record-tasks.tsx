import { Section } from "@/components/kit/page";
import { TaskCheckbox } from "@/components/tasks/task-checkbox";
import { getOpenTasks } from "@/lib/crm/contacts-related";
import type { SubjectRef } from "@/lib/crm/subjects";
import { daysUntil, dueLabel } from "@/lib/dates/business";
import { cn } from "@/lib/utils";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { TaskAdd } from "./task-add";

/** The open tasks about one record, with a box to add another. */
export async function RecordTasks({ workspaceId, subject }: { workspaceId: string; subject: SubjectRef }) {
  const [tasks, members] = await Promise.all([getOpenTasks(workspaceId, subject), getWorkspaceMembers(workspaceId)]);
  const total = tasks[0]?.total ?? 0;
  return (
    <Section title="Tasks">
      <TaskAdd subject={subject} />
      <ul className="mt-3 grid gap-2.5 empty:hidden">
        {tasks.map((task) => {
          const late = task.dueAt !== null && daysUntil(task.dueAt) < 0;
          const who = members.find((m) => m.id === task.assignedTo)?.name;
          return (
            <li key={task.id} className="flex gap-2.5 text-[13.5px]">
              <TaskCheckbox taskId={task.id} status={task.status} overdue={late} />
              <div className="min-w-0 [overflow-wrap:anywhere]">
                {task.title}
                <p className={cn("text-[12.5px]", late ? "text-crit-text" : "text-ink-3")}>
                  {[task.dueAt ? dueLabel(task.dueAt) : null, who].filter(Boolean).join(", ")}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
      {total > tasks.length ? (
        <p className="mt-3 text-[12.5px] text-ink-3">
          Showing {tasks.length} of {total}.
        </p>
      ) : null}
    </Section>
  );
}
