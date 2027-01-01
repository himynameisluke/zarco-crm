import type { Metadata } from "next";

import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { ProjectForm } from "@/components/projects/project-form";
import { requireUser } from "@/lib/auth";
import { subjectNames } from "@/lib/crm/subjects";
import { businessDateString } from "@/lib/dates/business";
import { isUuid, oneParam } from "@/lib/ids";
import { listProjectTemplatesForWorkspace, listTemplateItems } from "@/lib/projects/queries";
import { lookUpDeal } from "@/lib/quotes/links";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { createProject } from "../actions";

export const metadata: Metadata = { title: "New project" };

/** `?dealId=` and `?organizationId=` fill in who it is for. */
export default async function NewProjectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [user, workspace] = await Promise.all([requireUser(), requireCurrentWorkspace()]);
  const params = await searchParams;
  const [dealId, companyId] = [oneParam(params.dealId), oneParam(params.organizationId)];

  const [members, list, items, linked, names] = await Promise.all([
    getWorkspaceMembers(workspace.id),
    listProjectTemplatesForWorkspace(workspace.id),
    listTemplateItems(workspace.id),
    dealId ? lookUpDeal(dealId) : null,
    isUuid(companyId) ? subjectNames(workspace.id, [{ type: "organization", id: companyId }]) : null,
  ]);
  const companyName = names?.get(`organization:${companyId}`);

  return (
    <>
      <Topbar crumbs={[{ label: "Projects", href: "/projects" }, { label: "New project" }]} />
      <Page width="narrow">
        <ProjectForm
          action={createProject}
          initial={{
            name: linked?.deal.label ?? "",
            company: companyId && companyName ? { id: companyId, label: companyName } : (linked?.company ?? null),
            deal: linked?.deal ?? null,
            ownerId: user.id,
            projectType: null,
            status: "not_started",
            health: "on_track",
            startDate: businessDateString(),
            endDate: null,
            description: null,
            successCriteria: null,
            notes: null,
          }}
          people={members.map((m) => ({ value: m.id, label: m.name }))}
          today={businessDateString()}
          templates={{ list, items }}
          submitLabel="Create project"
          cancelHref="/projects"
        />
      </Page>
    </>
  );
}
