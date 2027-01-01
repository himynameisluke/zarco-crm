import type { Metadata } from "next";
import { and, eq } from "drizzle-orm";

import { DealForm } from "@/components/deals/deal-form";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { requireUser } from "@/lib/auth";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { contactName } from "@/lib/crm/names";
import { db } from "@/lib/db";
import { contacts, organizations } from "@/lib/db/schema";
import { isUuid, oneParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { DEAL_STAGES } from "../schema";

export const metadata: Metadata = { title: "New deal" };

async function findContact(workspaceId: string, id: string) {
  const [row] = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      organizationId: contacts.organizationId,
    })
    .from(contacts)
    .where(and(eq(contacts.id, id), eq(contacts.workspaceId, workspaceId)));
  return row;
}

async function findCompany(workspaceId: string, id: string) {
  const [row] = await db
    .select({ id: organizations.id, label: organizations.name })
    .from(organizations)
    .where(and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId)));
  return row ?? null;
}

/** Other pages link here with `organizationId`, `contactId` and `stage` already known. */
export default async function NewDealPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const contactId = oneParam(params.contactId);
  const contact = isUuid(contactId) ? await findContact(workspace.id, contactId) : undefined;
  const companyId = oneParam(params.organizationId) ?? contact?.organizationId;
  const [company, members, fields] = await Promise.all([
    isUuid(companyId) ? findCompany(workspace.id, companyId) : null,
    getWorkspaceMembers(workspace.id),
    getCustomFields(workspace.id, "deal"),
  ]);

  return (
    <>
      <Topbar crumbs={[{ label: "Deals", href: "/deals" }, { label: "New deal" }]} />
      <Page width="narrow">
        <DealForm
          members={members.map(({ id, name }) => ({ id, name }))}
          fields={fields}
          values={{
            name: "",
            stage: DEAL_STAGES.find((s) => s === oneParam(params.stage)) ?? "lead",
            type: "sale",
            value: "",
            currency: "GBP",
            closeDate: "",
            expectedCloseDate: "",
            lostReason: null,
            company,
            contact: contact ? { id: contact.id, label: contactName(contact) } : null,
            ownerId: user.id,
            leadSource: "",
            nextStep: "",
            nextStepDate: "",
            probability: "",
            description: "",
            tags: "",
          }}
        />
      </Page>
    </>
  );
}
