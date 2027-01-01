import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";

import { LinkTabs } from "@/components/kit/link-tabs";
import { Page, Section } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { LinksPanel } from "@/components/projects/links-panel";
import { MilestonesPanel } from "@/components/projects/milestones-panel";
import { OverviewPanel } from "@/components/projects/overview-panel";
import { ProjectHeader } from "@/components/projects/project-header";
import { RisksPanel } from "@/components/projects/risks-panel";
import { TasksPanel } from "@/components/projects/tasks-panel";
import { ActivityComposer } from "@/components/timeline/composer";
import { RecordTimeline } from "@/components/timeline/record-timeline";
import { Timeline } from "@/components/timeline/timeline";
import { subjectNames } from "@/lib/crm/subjects";
import { idParam, isUuid, oneParam } from "@/lib/ids";
import { healthAdvisories } from "@/lib/projects/health";
import { isOpenTaskStatus, type Option } from "@/lib/projects/labels";
import { isWrittenByPerson, WRITTEN_TYPES } from "@/lib/projects/notes";
import { effectiveProgress } from "@/lib/projects/progress";
import { getProjectDetail } from "@/lib/projects/queries";
import { getTimeline } from "@/lib/timeline/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "tasks", label: "Tasks" },
  { id: "milestones", label: "Milestones" },
  { id: "risks", label: "Risks" },
  { id: "links", label: "Links" },
  { id: "notes", label: "Notes" },
  { id: "activity", label: "Activity" },
] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const workspace = await requireCurrentWorkspace();
  const { id } = await params;
  const names = isUuid(id) ? await subjectNames(workspace.id, [{ type: "project", id }]) : null;
  return { title: names?.get(`project:${id}`) ?? "Project" };
}

export default async function ProjectPage({ params, searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const wanted = oneParam((await searchParams).tab);
  const tab = TABS.find((t) => t.id === wanted)?.id ?? "overview";

  const [detail, members] = await Promise.all([
    getProjectDetail(workspace.id, id),
    getWorkspaceMembers(workspace.id),
  ]);
  if (!detail) notFound();
  const { project, phases, milestones, risks, tasks, links } = detail;

  const people: Option[] = members.map((m) => ({ value: m.id, label: m.name }));
  const phaseOptions: Option[] = phases.map((p) => ({ value: p.id, label: p.name }));
  const open = {
    tasks: tasks.filter((t) => isOpenTaskStatus(t.status)).length,
    milestones: milestones.filter((m) => !m.completedAt).length,
    blockers: risks.filter((r) => r.kind === "blocker" && r.status !== "resolved").length,
  };
  const counts: Partial<Record<(typeof TABS)[number]["id"], number>> = {
    tasks: open.tasks,
    milestones: open.milestones,
    risks: risks.filter((r) => r.status !== "resolved").length,
    links: links.length,
  };

  const latest =
    tab === "overview"
      ? (await getTimeline({ workspaceId: workspace.id, subject: { type: "project", id }, limit: 3 })).items
      : [];

  return (
    <>
      <Topbar
        crumbs={[{ label: "Projects", href: "/projects" }, { label: project.name }]}
        actions={
          <Link href={`/projects/${id}/edit`} className="btn">
            <Pencil size={15} aria-hidden />
            Edit
          </Link>
        }
      />
      <Page>
        <ProjectHeader
          project={project}
          phases={phases.map((p) => ({ id: p.id, name: p.name }))}
          people={people}
          progress={effectiveProgress(project, tasks)}
          work={open}
          advice={healthAdvisories({ project, milestones, risks, tasks, now: new Date() })}
        />
        <div className="mb-4 border-b border-line">
          <LinkTabs
            label="Parts of the project"
            items={TABS.map((t) => ({
              ...t,
              href: t.id === "overview" ? `/projects/${id}` : `/projects/${id}?tab=${t.id}`,
              active: t.id === tab,
              count: counts[t.id],
            }))}
          />
        </div>

        {tab === "overview" ? (
          <OverviewPanel detail={detail} latest={latest} />
        ) : null}
        {tab === "tasks" ? (
          <TasksPanel
            projectId={id}
            tasks={tasks}
            phases={phaseOptions}
            milestones={milestones.map((m) => ({ value: m.id, label: m.name }))}
            people={people}
          />
        ) : null}
        {tab === "milestones" ? (
          <MilestonesPanel projectId={id} milestones={milestones} phases={phaseOptions} people={people} />
        ) : null}
        {tab === "risks" ? <RisksPanel projectId={id} risks={risks} people={people} /> : null}
        {tab === "links" ? <LinksPanel projectId={id} links={links} /> : null}
        {tab === "notes" ? <Notes workspaceId={workspace.id} projectId={id} /> : null}
        {tab === "activity" ? (
          <RecordTimeline workspaceId={workspace.id} subject={{ type: "project", id }} />
        ) : null}
      </Page>
    </>
  );
}

const NOTES_SHOWN = 200;

/** What people have written about the project, without what the CRM logs itself. */
async function Notes({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const subject = { type: "project" as const, id: projectId };
  const { items, nextCursor } = await getTimeline({
    workspaceId,
    subject,
    filter: { types: [...WRITTEN_TYPES] },
    limit: NOTES_SHOWN,
  });
  return (
    <Section title="Notes">
      <ActivityComposer subject={subject} />
      <hr className="my-4 border-line" />
      <Timeline
        initial={{ items: items.filter(isWrittenByPerson), nextCursor: null }}
        subject={subject}
        emptyText="No notes yet. Write one above, or log a call or a meeting."
      />
      {nextCursor ? (
        <p className="mt-3 text-[13px] text-ink-3">
          Older notes are in the{" "}
          <Link href={`/projects/${projectId}?tab=activity`} className="link">
            activity
          </Link>
          .
        </p>
      ) : null}
    </Section>
  );
}
