import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, LayoutTemplate } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Section } from "@/components/kit/page";
import { AddBuiltInTemplates } from "@/components/projects/settings/add-built-in-templates";
import { DefaultPhasesForm } from "@/components/projects/settings/default-phases-form";
import { NewTemplate } from "@/components/projects/settings/new-template";
import { SettingsPage } from "@/components/settings/settings-page";
import { formVersion } from "@/lib/forms";
import { PROJECT_TYPE_LABELS, type ProjectTypeValue } from "@/lib/projects/labels";
import { getDefaultPhases, listProjectTemplatesForWorkspace } from "@/lib/projects/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Project templates" };

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export default async function ProjectSettingsPage() {
  const workspace = await requireCurrentWorkspace();
  const [templates, usual] = await Promise.all([
    listProjectTemplatesForWorkspace(workspace.id),
    getDefaultPhases(workspace.id),
  ]);
  const version = usual.updatedAt ? formVersion(usual.updatedAt) : undefined;

  return (
    <SettingsPage tab="projects" actions={<NewTemplate />}>
      <Section
        title="Templates"
        description="A template gives a new project its phases, milestones and tasks. Changing one leaves the projects made from it as they are."
        flush
      >
        {templates.length === 0 ? (
          <EmptyState
            icon={LayoutTemplate}
            title="No templates yet"
            description="Start from the two that come with the CRM, or make your own."
            action={<AddBuiltInTemplates />}
          />
        ) : (
          <ul className="border-t border-line-soft">
            {templates.map((t) => (
              <li
                key={t.id}
                className="relative flex items-center justify-between gap-3 border-b border-line-soft px-4 py-3 last:border-b-0 hover:bg-sunken"
              >
                <div className="min-w-0">
                  <Link href={`/settings/projects/${t.id}`} className="link font-semibold break-words after:absolute after:inset-0">
                    {t.name}
                  </Link>
                  {t.description ? <p className="line-clamp-2 text-[13.5px] text-ink-2">{t.description}</p> : null}
                  <p className="text-[13px] text-ink-3">
                    {[
                      t.projectType && PROJECT_TYPE_LABELS[t.projectType as ProjectTypeValue],
                      count(t.phaseCount, "phase"),
                      count(t.milestoneCount, "milestone"),
                      count(t.taskCount, "task"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <ChevronRight size={16} className="shrink-0 text-ink-4" aria-hidden />
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section
        title="Usual phases"
        description="For a project without a template. They are also the columns of the project board."
      >
        <DefaultPhasesForm key={version} phases={usual.phases} version={version} />
      </Section>
    </SettingsPage>
  );
}
