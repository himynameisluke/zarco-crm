import type { Metadata } from "next";
import Link from "next/link";
import { ListChecks } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Page, Section } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Topbar } from "@/components/nav/topbar";
import { TaskAdd } from "@/components/tasks/task-add";
import { TaskList } from "@/components/tasks/task-list";
import { requireUser } from "@/lib/auth";
import { isUuid, oneParam } from "@/lib/ids";
import { groupTasks, TASK_GROUPS } from "@/lib/tasks/groups";
import { getTasks } from "@/lib/tasks/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

export const metadata: Metadata = { title: "Tasks" };

const OPEN_LIMIT = 500;
const DONE_SHOWN = 10;
const DONE_PAGE = 50;

/** "/tasks" with who it is for, and what state. Mine and open are the defaults. */
function tasksHref(who: string, done = false, page = 1) {
  const params = new URLSearchParams();
  if (who !== "me") params.set("who", who);
  if (done) params.set("show", "done");
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/tasks?${query}` : "/tasks";
}

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const asked = oneParam(params.who);
  const who = asked === user.id ? "me" : asked === "all" || asked === "none" || isUuid(asked) ? asked : "me";
  const showDone = oneParam(params.show) === "done";
  const page = parsePage(params.page);

  const members = await getWorkspaceMembers(workspace.id);
  const people = members.map(({ id, name }) => ({ id, name }));
  const assignee = who === "me" ? user.id : who === "all" ? undefined : who;
  const scope = { workspaceId: workspace.id, assignee };
  const [open, done] = await Promise.all([
    getTasks({ ...scope, state: "open", limit: showDone ? 0 : OPEN_LIMIT }),
    getTasks({
      ...scope,
      state: "done",
      limit: showDone ? DONE_PAGE : DONE_SHOWN,
      offset: showDone ? (page - 1) * DONE_PAGE : 0,
    }),
  ]);
  const groups = groupTasks(open.tasks, new Date());
  const list = { people, hideAssignee: who !== "all" };
  const whose =
    who === "me" ? "you" : who === "none" ? "nobody in particular" : who === "all" ? "anyone" : (people.find((p) => p.id === who)?.name ?? "them");

  return (
    <>
      <Topbar
        crumbs={[{ label: "Tasks" }]}
        tabs={[
          { id: "me", label: "Mine", href: tasksHref("me", showDone), active: who === "me" },
          { id: "all", label: "Everyone's", href: tasksHref("all", showDone), active: who === "all" },
          ...people
            .filter((p) => p.id !== user.id)
            .map((p) => ({ id: p.id, label: p.name, href: tasksHref(p.id, showDone), active: who === p.id })),
          { id: "none", label: "Nobody's", href: tasksHref("none", showDone), active: who === "none" },
        ]}
      />
      <Page width="wide" className="max-w-5xl space-y-5">
        <div className="card p-3">
          <TaskAdd people={people} userId={user.id} primary />
        </div>

        {showDone ? (
          <Section
            title="Done"
            flush
            action={
              <Link href={tasksHref(who)} className="btn btn-sm">
                Back to open tasks
              </Link>
            }
          >
            <TaskList tasks={done.tasks} {...list} label="Done" />
            <div className="border-t border-line-soft px-3">
              <Pagination
                page={page}
                pageSize={DONE_PAGE}
                total={done.total}
                noun="done"
                hrefFor={(n) => tasksHref(who, true, n)}
              />
            </div>
          </Section>
        ) : (
          <>
            {open.total === 0 ? (
              <div className="card">
                <EmptyState
                  icon={ListChecks}
                  title="Nothing to do"
                  description={`There are no open tasks for ${whose}. Add one above, or from any contact, company, deal or project.`}
                />
              </div>
            ) : null}
            {TASK_GROUPS.filter((g) => groups[g.key].length > 0).map((g) => (
              <Section key={g.key} title={`${g.label} (${groups[g.key].length})`} id={g.key} flush>
                <div className="border-t border-line-soft">
                  <TaskList tasks={groups[g.key]} {...list} label={g.label} />
                </div>
              </Section>
            ))}
            {open.total > open.tasks.length ? (
              <p className="text-[13px] text-ink-3">
                Showing the {OPEN_LIMIT} due soonest of {open.total.toLocaleString("en-GB")}. Choose one person to see
                fewer.
              </p>
            ) : null}
            {done.total > 0 ? (
              <Section
                title={`Done (${done.total.toLocaleString("en-GB")})`}
                flush
                action={
                  done.total > DONE_SHOWN ? (
                    <Link href={tasksHref(who, true)} className="btn btn-sm">
                      See all
                    </Link>
                  ) : null
                }
              >
                <div className="border-t border-line-soft">
                  <TaskList tasks={done.tasks} {...list} label="Done" />
                </div>
              </Section>
            ) : null}
          </>
        )}
      </Page>
    </>
  );
}
