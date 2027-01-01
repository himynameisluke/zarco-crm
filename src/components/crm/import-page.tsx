import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { requireUser } from "@/lib/auth";
import { contactTags } from "@/lib/crm/contacts-queries";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { companyTags } from "@/lib/crm/organizations-queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import type { Listed } from "./actions";
import { ImportWizard } from "./import-wizard";

/** /contacts/import and /organizations/import. */
export async function ImportPage({ entity }: { entity: Listed }) {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const isContacts = entity === "contacts";
  const [fields, members, tags] = await Promise.all([
    getCustomFields(workspace.id, isContacts ? "contact" : "organization"),
    getWorkspaceMembers(workspace.id),
    isContacts ? contactTags(workspace.id) : companyTags(workspace.id),
  ]);
  return (
    <>
      <Topbar crumbs={[{ label: isContacts ? "Contacts" : "Companies", href: `/${entity}` }, { label: "Import" }]} />
      <Page width="narrow">
        <ImportWizard
          entity={entity}
          customFields={fields}
          members={members.map((m) => ({ id: m.id, name: m.name, email: m.email }))}
          tags={tags}
          me={user.id}
        />
      </Page>
    </>
  );
}
