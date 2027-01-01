import Link from "next/link";

import { Section } from "@/components/kit/page";
import type { SubjectRef } from "@/lib/crm/subjects";
import { getTasks } from "@/lib/tasks/queries";
import { requireUser } from "@/lib/auth";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { TaskAdd } from "./task-add";
import { TaskList } from "./task-list";

const SHOWN = 20;

/** The open tasks about one record, with a box to add another. For its detail page. */
export async function RecordTasks({ workspaceId, subject }: { workspaceId: string; subject: SubjectRef }) {
  const [user, members, { tasks, total }] = await Promise.all([
    requireUser(),
    getWorkspaceMembers(workspaceId),
    getTasks({ workspaceId, subject, state: "open", limit: SHOWN }),
  ]);
  const people = members.map(({ id, name }) => ({ id, name }));
  return (
    <Section title="Tasks" flush>
      <div className="px-4 pb-3">
        <TaskAdd people={people} userId={user.id} subject={subject} />
      </div>
      {tasks.length > 0 ? (
        <div className="border-t border-line-soft">
          <TaskList tasks={tasks} people={people} hideSubject label="Open tasks" />
        </div>
      ) : (
        <p className="px-4 pb-4 text-[13.5px] text-ink-3">Nothing to do here at the moment.</p>
      )}
      {total > tasks.length ? (
        <p className="border-t border-line-soft px-4 py-3 text-[13px] text-ink-3">
          Showing the {SHOWN} due soonest of {total}. The rest are in{" "}
          <Link href="/tasks?who=all" className="link">
            Tasks
          </Link>
          .
        </p>
      ) : null}
    </Section>
  );
}
