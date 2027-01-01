"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { parseBusinessDateTime } from "@/lib/dates/business";
import { db } from "@/lib/db";
import { activities, deals, invoices, licenceAccounts, organizations, tasks } from "@/lib/db/schema";
import { dateField, formErrors, formValues, idField, moneyField, requiredText, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { productLabel, usageLabel } from "@/lib/licensing/labels";
import { afterLink } from "@/lib/licensing/link";
import { workDomain } from "@/lib/licensing/match";
import { GROWTH_TAG, openGrowthDeals } from "@/lib/licensing/queries";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { notify } from "@/lib/notifications/notify";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { isWorkspaceMember } from "@/lib/workspace/members";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Result = { error?: string } | void;

const GONE = "This account is no longer here. Reload the page.";

async function lockAccount(tx: Tx, workspaceId: string, id: string) {
  if (!isUuid(id)) return undefined;
  const [account] = await tx
    .select()
    .from(licenceAccounts)
    .where(and(eq(licenceAccounts.id, id), eq(licenceAccounts.workspaceId, workspaceId)))
    .for("update");
  return account;
}

function revalidate(accountId: string, ...companyIds: (string | null | undefined)[]) {
  revalidatePath("/licences");
  revalidatePath(`/licences/${accountId}`);
  revalidatePath("/invoices");
  for (const id of companyIds) if (id) revalidatePath(`/organizations/${id}`);
}

/** Says which company an account belongs to. The sync never changes what a person has chosen. */
export async function linkAccount(accountId: string, organizationId: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(organizationId) || !(await entityInWorkspace("organization", organizationId, workspace.id))) {
    return { error: "That company has been deleted. Choose another." };
  }
  const before = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, workspace.id, accountId);
    if (!account) return null;
    await tx
      .update(licenceAccounts)
      .set({ organizationId, linkedBy: workspace.userId })
      .where(eq(licenceAccounts.id, accountId));
    await afterLink(tx, account, organizationId, workspace.userId);
    return account;
  });
  if (!before) return { error: GONE };
  revalidate(accountId, before.organizationId, organizationId);
}

/** Takes an account off a company, and stops the sync from putting it back. */
export async function unlinkAccount(accountId: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  const before = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, workspace.id, accountId);
    if (!account) return null;
    await tx
      .update(licenceAccounts)
      .set({ organizationId: null, linkedBy: workspace.userId })
      .where(eq(licenceAccounts.id, accountId));
    await tx
      .update(invoices)
      .set({ organizationId: null })
      .where(and(eq(invoices.workspaceId, workspace.id), eq(invoices.licenceAccountId, accountId)));
    await audit(
      {
        workspaceId: workspace.id,
        actorId: workspace.userId,
        via: "web",
        action: "licence.unlinked",
        entityType: "licence_account",
        entityId: accountId,
        summary: `Took the licence account ${account.name} off its company`,
        before: { organizationId: account.organizationId },
      },
      tx,
    );
    return account;
  });
  if (!before) return { error: GONE };
  revalidate(accountId, before.organizationId);
}

/** Makes a company out of an account and links the two. An MSP's customer goes under the MSP. */
export async function createCompanyForAccount(accountId: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  const result = await db.transaction(async (tx): Promise<{ error?: string; id?: string }> => {
    const account = await lockAccount(tx, workspace.id, accountId);
    if (!account) return { error: GONE };
    if (account.organizationId) return { error: "Somebody has just linked this account. Reload the page." };
    const [parent] = account.parentExternalId
      ? await tx
          .select({ organizationId: licenceAccounts.organizationId, billingEmail: licenceAccounts.billingEmail })
          .from(licenceAccounts)
          .where(and(eq(licenceAccounts.workspaceId, workspace.id), eq(licenceAccounts.externalId, account.parentExternalId)))
      : [];
    const domain = workDomain(account.billingEmail);
    const [company] = await tx
      .insert(organizations)
      .values({
        workspaceId: workspace.id,
        name: account.name,
        // When the MSP pays the bills, the address is the MSP's and not theirs.
        domain: domain && domain !== workDomain(parent?.billingEmail) ? domain : null,
        kind: "prospect",
        parentId: parent?.organizationId ?? null,
        ownerId: workspace.userId,
      })
      .returning({ id: organizations.id });
    await tx
      .update(licenceAccounts)
      .set({ organizationId: company.id, linkedBy: workspace.userId })
      .where(eq(licenceAccounts.id, accountId));
    await afterLink(tx, account, company.id, workspace.userId);
    return { id: company.id };
  });
  if (result.error) return { error: result.error };
  revalidate(accountId, result.id);
  revalidatePath("/organizations");
}

const dealSchema = z.object({
  name: requiredText("Give the deal a name"),
  valuePence: moneyField,
  closeDate: dateField,
});

/**
 * Opens a deal for more licences. The account is locked, so a second click is
 * taken to the deal the first one made.
 */
export async function createGrowthDeal(
  accountId: string,
  _: FormState,
  formData: FormData,
): Promise<{ error?: string; fieldErrors?: Record<string, string>; href?: string }> {
  const workspace = await requireCurrentWorkspace();
  const parsed = dealSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);

  const result = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, workspace.id, accountId);
    if (!account) return { error: GONE };
    if (!account.organizationId) return { error: "Link this account to a company first." };
    const [company] = await tx
      .select({ id: organizations.id, ownerId: organizations.ownerId })
      .from(organizations)
      .where(and(eq(organizations.id, account.organizationId), eq(organizations.workspaceId, workspace.id)))
      // Two accounts of one company share one deal, so the company is what has to be locked.
      .for("update");
    if (!company) return { error: "Link this account to a company first." };
    const open = (await openGrowthDeals(workspace.id, company.id, tx)).get(company.id);
    if (open) return { href: `/deals/${open}` };
    const [deal] = await tx
      .insert(deals)
      .values({
        workspaceId: workspace.id,
        name: parsed.data.name,
        type: "sale",
        stage: "qualified",
        valuePence: parsed.data.valuePence ?? null,
        closeDate: parsed.data.closeDate ?? null,
        organizationId: company.id,
        ownerId: company.ownerId ?? workspace.userId,
        tags: [GROWTH_TAG],
      })
      .returning({ id: deals.id });
    await tx.insert(activities).values({
      workspaceId: workspace.id,
      type: "note",
      source: "manual",
      subjectType: "deal",
      subjectId: deal.id,
      subject: `Opened from ${account.name}'s licence`.slice(0, 200),
      body: account.products.map((p) => `${productLabel(p.product)}: ${usageLabel(p)}`).join("\n"),
      metadata: { licenceAccountId: account.id },
      createdBy: workspace.userId,
    });
    return { href: `/deals/${deal.id}` };
  });
  if (result.href) {
    revalidate(accountId);
    revalidatePath("/deals");
  }
  return result;
}

const taskSchema = z.object({
  title: requiredText("Say what has to be done", 500),
  dueOn: dateField,
  assignedTo: idField,
});

/** A task about a customer's account, on the company it is linked to. */
export async function createAccountTask(accountId: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const parsed = taskSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const assignedTo = parsed.data.assignedTo ?? workspace.userId;
  if (!(await isWorkspaceMember(workspace.id, assignedTo))) {
    return { error: "That person is no longer in the workspace.", fieldErrors: { assignedTo: "Choose somebody else." } };
  }
  const [account] = isUuid(accountId)
    ? await db
        .select({ organizationId: licenceAccounts.organizationId, name: licenceAccounts.name })
        .from(licenceAccounts)
        .where(and(eq(licenceAccounts.id, accountId), eq(licenceAccounts.workspaceId, workspace.id)))
    : [];
  if (!account) return { error: GONE };
  const [task] = await db
    .insert(tasks)
    .values({
      workspaceId: workspace.id,
      title: parsed.data.title,
      description: account.organizationId ? null : `About the licence account ${account.name}.`,
      dueAt: parseBusinessDateTime(parsed.data.dueOn),
      subjectType: account.organizationId ? "organization" : null,
      subjectId: account.organizationId,
      createdBy: workspace.userId,
      assignedTo,
    })
    .returning({ id: tasks.id });
  await notify({
    workspaceId: workspace.id,
    userIds: [assignedTo],
    exceptUserId: workspace.userId,
    kind: "task_assigned",
    title: "You have a new task",
    body: parsed.data.title,
    href: "/tasks",
    dedupeKey: `task-assigned:${task.id}:${assignedTo}`,
  });
  revalidatePath("/tasks");
  if (account.organizationId) revalidatePath(`/organizations/${account.organizationId}`);
  return null;
}
