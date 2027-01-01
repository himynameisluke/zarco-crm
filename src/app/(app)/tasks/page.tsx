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
import { TASK_GROUPS, type TaskGroupKey } from "@/lib/tasks/groups";
import { getTaskGroups, getTasks } from "@/lib/tasks/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

export const metadata: Metadata = { title: "Tasks" };

/** Under each heading, before "See all". */
const GROUP_SHOWN = 50;
const DONE_SHOWN = 10;
const PAGE_SIZE = 50;

/** One list by itself: the open tasks under one heading, or the closed ones. */
type Shown = TaskGroupKey | "done";
const ONE_LIST: { show: Shown; label: string }[] = [
  ...TASK_GROUPS.map(({ key, label }) => ({ show: key, label })),
  { show: "done", label: "Done" },
];

/** "/tasks" with who it is for, and which list. Mine and every open one are the defaults. */
function tasksHref(who: string, show?: Shown, page = 1) {
  const params = new URLSearchParams();
  if (who !== "me") params.set("who", who);
  if (show) params.set("show", show);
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
  const one = ONE_LIST.find((l) => l.show === oneParam(params.show));
  const page = parsePage(params.page);

  const members = await getWorkspaceMembers(workspace.id);
  const people = members.map(({ id, name }) => ({ id, name }));
  const assignee = who === "me" ? user.id : who === "all" ? undefined : who;
  const scope = { workspaceId: workspace.id, assignee };
  const lists = { who, scope, list: { people, hideAssignee: who !== "all" } };
  const whose =
    who === "me" ? "you" : who === "none" ? "nobody in particular" : who === "all" ? "anyone" : (people.find((p) => p.id === who)?.name ?? "them");

  return (
    <>
      <Topbar
        crumbs={[{ label: "Tasks" }]}
        tabs={[
          { id: "me", label: "Mine", href: tasksHref("me", one?.show), active: who === "me" },
          { id: "all", label: "Everyone's", href: tasksHref("all", one?.show), active: who === "all" },
          ...people
            .filter((p) => p.id !== user.id)
            .map((p) => ({ id: p.id, label: p.name, href: tasksHref(p.id, one?.show), active: who === p.id })),
          { id: "none", label: "Nobody's", href: tasksHref("none", one?.show), active: who === "none" },
        ]}
      />
      <Page width="wide" className="max-w-5xl space-y-5">
        <div className="card p-3">
          <TaskAdd people={people} userId={user.id} primary />
        </div>
        {one ? <OneList {...lists} {...one} page={page} /> : <EveryList {...lists} whose={whose} />}
      </Page>
    </>
  );
}

type ListProps = {
  who: string;
  scope: { workspaceId: string; assignee?: string };
  list: { people: { id: string; name: string }[]; hideAssignee: boolean };
};

async function OneList({ who, scope, list, show, label, page }: ListProps & (typeof ONE_LIST)[number] & { page: number }) {
  const { tasks, total } = await getTasks({
    ...scope,
    ...(show === "done" ? { state: "done" } : { state: "open", group: show }),
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  return (
    <Section
      title={label}
      flush
      action={
        <Link href={tasksHref(who)} className="btn btn-sm">
          Back to open tasks
        </Link>
      }
    >
      {tasks.length > 0 ? (
        <div className="border-t border-line-soft">
          <TaskList tasks={tasks} {...list} label={label} />
        </div>
      ) : null}
      <div className="border-t border-line-soft px-3">
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          noun={total === 1 ? "task" : "tasks"}
          hrefFor={(n) => tasksHref(who, show, n)}
        />
      </div>
    </Section>
  );
}

async function EveryList({ who, scope, list, whose }: ListProps & { whose: string }) {
  const [open, done] = await Promise.all([
    getTaskGroups({ ...scope, perGroup: GROUP_SHOWN }),
    getTasks({ ...scope, state: "done", limit: DONE_SHOWN }),
  ]);
  const lists = [
    ...TASK_GROUPS.map((g) => ({ ...g, ...open[g.key], shown: GROUP_SHOWN })),
    { key: "done" as const, label: "Done", ...done, shown: DONE_SHOWN },
  ];
  return (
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
      {lists
        .filter((l) => l.total > 0)
        .map((l) => (
          <Section
            key={l.key}
            id={l.key}
            title={`${l.label} (${l.total.toLocaleString("en-GB")})`}
            description={l.total > l.shown ? `The ${l.key === "done" ? "latest" : "first"} ${l.shown} are here.` : undefined}
            flush
            action={
              l.total > l.shown ? (
                <Link href={tasksHref(who, l.key)} className="btn btn-sm">
                  See all
                </Link>
              ) : null
            }
          >
            <div className="border-t border-line-soft">
              <TaskList tasks={l.tasks} {...list} label={l.label} />
            </div>
          </Section>
        ))}
    </>
  );
}
