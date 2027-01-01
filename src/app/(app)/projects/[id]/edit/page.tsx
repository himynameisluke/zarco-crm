import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Trash2 } from "lucide-react";

import { ConfirmButton } from "@/components/kit/confirm-button";
import { Page, Section } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { ProjectForm } from "@/components/projects/project-form";
import { businessDateString } from "@/lib/dates/business";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { isOpenTaskStatus } from "@/lib/projects/labels";
import { getProjectDetail } from "@/lib/projects/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { deleteProject, saveProject } from "../../actions";

export const metadata: Metadata = { title: "Edit project" };

export default async function EditProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const [detail, members] = await Promise.all([
    getProjectDetail(workspace.id, id),
    getWorkspaceMembers(workspace.id),
  ]);
  if (!detail) notFound();
  const { project, organization, deal, tasks, milestones, risks } = detail;
  const option = (record: { id: string; name: string } | null) =>
    record ? { id: record.id, label: record.name } : null;

  return (
    <>
      <Topbar
        crumbs={[
          { label: "Projects", href: "/projects" },
          { label: project.name, href: `/projects/${id}` },
          { label: "Edit project" },
        ]}
      />
      <Page width="narrow" className="grid gap-8">
        <ProjectForm
          action={saveProject.bind(null, id)}
          initial={{
            ...project,
            company: option(organization),
            deal: option(deal),
            version: formVersion(project.updatedAt),
          }}
          people={members.map((m) => ({ value: m.id, label: m.name }))}
          today={businessDateString()}
          work={{
            tasks: tasks.filter((t) => isOpenTaskStatus(t.status)).length,
            milestones: milestones.filter((m) => !m.completedAt).length,
            blockers: risks.filter((r) => r.kind === "blocker" && r.status !== "resolved").length,
          }}
          submitLabel="Save project"
          cancelHref={`/projects/${id}`}
        />
        <Section
          title="Delete this project"
          description="To keep it on record, set its status to completed instead."
          action={
            <ConfirmButton
              action={deleteProject.bind(null, id)}
              title={`Delete ${project.name}?`}
              description={`This deletes the project with its ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}, its milestones, risks and links, and its whole timeline, notes included. The company, the deal and its quotes stay. It cannot be undone.`}
              confirmLabel="Delete project"
              className="btn"
            >
              <Trash2 size={15} aria-hidden />
              Delete
            </ConfirmButton>
          }
        >
          {null}
        </Section>
      </Page>
    </>
  );
}
