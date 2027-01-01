import type { Metadata } from "next";

import { Section } from "@/components/kit/page";
import { SettingsPage } from "@/components/settings/settings-page";
import { requireUser } from "@/lib/auth";
import { countFieldUse } from "@/lib/crm/custom-fields-admin";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

import { FieldDialogButton } from "./field-dialog";
import { FieldList } from "./field-list";

export const metadata: Metadata = { title: "Custom fields" };

const ENTITIES = [
  { entity: "contact", title: "Contacts", example: "Preferred name, Birthday" },
  { entity: "organization", title: "Companies", example: "Region, Number of sites" },
  { entity: "deal", title: "Deals", example: "Competitor, Go-live date" },
] as const;

export default async function FieldsPage() {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const canEdit = workspace.role !== "member";
  const [used, ...lists] = await Promise.all([
    countFieldUse(workspace.id),
    ...ENTITIES.map(({ entity }) => getCustomFields(workspace.id, entity)),
  ]);

  return (
    <SettingsPage tab="fields">
      <p className="text-[13.5px] text-ink-3">
        Anything you want to keep that the CRM has no place for. The fields show on forms and pages, and in imports and exports.
        {canEdit ? "" : " An owner or admin can change them."}
      </p>
      {ENTITIES.map(({ entity, title, example }, i) => (
        <Section key={entity} title={title} flush action={canEdit ? <FieldDialogButton entity={entity} /> : undefined}>
          {lists[i].length > 0 ? (
            <FieldList
              entity={entity}
              fields={lists[i].map((f) => ({ ...f, used: used.get(f.id) ?? 0 }))}
              canEdit={canEdit}
            />
          ) : (
            <p className="px-4 pb-4 text-[13.5px] text-ink-3">None yet. For example: {example}.</p>
          )}
        </Section>
      ))}
    </SettingsPage>
  );
}
