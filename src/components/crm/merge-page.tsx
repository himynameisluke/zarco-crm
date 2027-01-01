import { notFound } from "next/navigation";

import { Page, Section } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { requireUser } from "@/lib/auth";
import { compareRecords } from "@/lib/crm/merge-pages";
import type { SearchParams } from "@/lib/crm/views";
import { idParam, oneParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

import type { Listed } from "./actions";
import { MergeForm } from "./merge-form";
import { MergePicker } from "./merge-picker";

/** /contacts/merge and /organizations/merge. Without `other` it asks which record to merge with. */
export async function MergePage({ entity, params }: { entity: Listed; params: SearchParams }) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const kind = entity === "contacts" ? "contact" : "organization";
  const keepId = idParam(oneParam(params.keep) ?? "");
  const otherId = oneParam(params.other) ? idParam(oneParam(params.other)!) : null;
  // Compared with itself when there is no other yet: the page still needs its name.
  const comparison = await compareRecords(workspace.id, kind, keepId, otherId ?? keepId);
  if (!comparison) notFound();
  const { keep } = comparison;

  return (
    <>
      <Topbar
        crumbs={[
          { label: entity === "contacts" ? "Contacts" : "Companies", href: `/${entity}` },
          { label: keep.name, href: `/${entity}/${keepId}` },
          { label: "Merge" },
        ]}
      />
      <Page width="narrow">
        {otherId && otherId !== keepId ? (
          // A new form for a new pair, or the choices made for the last one would stay.
          <MergeForm key={`${keepId}${otherId}${keep.version}${comparison.other.version}`} entity={entity} comparison={comparison} />
        ) : (
          <Section
            title={`Merge ${keep.name} with…`}
            description={`Choose the other record of the same ${kind === "contact" ? "person" : "company"}. You see what will happen before anything does.`}
          >
            <MergePicker kind={kind} entity={entity} keepId={keepId} />
          </Section>
        )}
      </Page>
    </>
  );
}
