"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { becomeCustomer } from "@/lib/crm/customers";
import { db } from "@/lib/db";
import { activities, contacts, contracts, deals } from "@/lib/db/schema";
import { announceWin, changeDealStageIn } from "@/lib/deals/stage";
import { formErrors, formValues, moneyField, STALE_ERROR, type FormState } from "@/lib/forms";
import { formatDateShort, formatMoney } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { updateSyncState } from "@/lib/licensing/connection";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { nextTerm } from "@/lib/renewals/dates";
import { requireCurrentWorkspace, type CurrentWorkspace } from "@/lib/workspace/current";
import { isWorkspaceMember } from "@/lib/workspace/members";

import {
  contractFormSchema,
  contractProblem,
  contractStatus,
  PER_PERIOD,
  renewFormSchema,
  yearlyPence,
  type ContractStatus,
} from "./schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Contract = typeof contracts.$inferSelect;
type Deal = typeof deals.$inferSelect;
type Result = { error?: string } | void;

const GONE = "This contract has been deleted.";

function revalidate(id?: string) {
  revalidatePath("/renewals");
  if (id) revalidatePath(`/renewals/${id}`);
}

/** The contract, locked until the transaction ends, so that two people cannot act on it at once. */
async function lockContract(tx: Tx, workspaceId: string, id: string): Promise<Contract | undefined> {
  if (!isUuid(id)) return undefined;
  const [contract] = await tx
    .select()
    .from(contracts)
    .where(and(eq(contracts.id, id), eq(contracts.workspaceId, workspaceId)))
    .for("update");
  return contract;
}

/** Writes on the timelines of the company and the deal a contract belongs to, and of the deal it was renewed by. */
async function record(
  tx: Tx,
  workspace: CurrentWorkspace,
  contract: Pick<Contract, "id" | "organizationId" | "dealId"> & { renewalDealId?: string | null },
  entry: { subject: string; body?: string; type?: "note" | "status_change" },
) {
  const dealIds = new Set([contract.dealId, contract.renewalDealId].filter((d) => typeof d === "string"));
  const subjects = [
    ...(contract.organizationId ? [{ subjectType: "organization" as const, subjectId: contract.organizationId }] : []),
    ...[...dealIds].map((subjectId) => ({ subjectType: "deal" as const, subjectId })),
  ];
  if (subjects.length === 0) return;
  await tx.insert(activities).values(
    subjects.map((subject) => ({
      ...subject,
      workspaceId: workspace.id,
      type: entry.type ?? "note",
      // Written by the CRM: a record of what was done, not a note to edit.
      source: "system" as const,
      subject: entry.subject.slice(0, 200),
      body: entry.body,
      metadata: { contractId: contract.id },
      createdBy: workspace.userId,
    })),
  );
}

async function readContractForm(workspaceId: string, formData: FormData) {
  const parsed = contractFormSchema.safeParse(formValues(formData));
  if (!parsed.success) return { errors: formErrors(parsed.error) };
  const { data } = parsed;
  const refuse = (field: string, message: string) => ({ errors: { error: message, fieldErrors: { [field]: message } } });

  const problem = contractProblem(data);
  if (problem) return refuse(problem.field, problem.message);
  if (data.organizationId && !(await entityInWorkspace("organization", data.organizationId, workspaceId))) {
    return refuse("organizationId", "That company has been deleted. Choose another.");
  }
  if (data.dealId && !(await entityInWorkspace("deal", data.dealId, workspaceId))) {
    return refuse("dealId", "That deal has been deleted. Choose another.");
  }
  if (data.ownerId && !(await isWorkspaceMember(workspaceId, data.ownerId))) {
    return refuse("ownerId", "That person is no longer in the workspace.");
  }
  return {
    values: {
      ...data,
      organizationId: data.organizationId ?? null,
      dealId: data.dealId ?? null,
      ownerId: data.ownerId ?? null,
      valuePence: data.valuePence ?? null,
      notes: data.notes ?? null,
    },
  };
}

const terms = (c: Pick<Contract, "startDate" | "endDate" | "valuePence" | "currency" | "billingPeriod">) =>
  `${formatDateShort(c.startDate)} to ${formatDateShort(c.endDate)}` +
  (c.valuePence ? `, ${formatMoney(c.valuePence, c.currency)} ${PER_PERIOD[c.billingPeriod]}` : "");

export async function createContract(_: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const { errors, values } = await readContractForm(workspace.id, formData);
  if (!values) return errors;

  const id = await db.transaction(async (tx) => {
    const [contract] = await tx
      .insert(contracts)
      .values({ ...values, workspaceId: workspace.id })
      .returning();
    await record(tx, workspace, contract, { subject: `Contract added: ${contract.name}`, body: terms(contract) });
    if (contract.status === "active") await becomeCustomer(tx, workspace.id, contract);
    return contract.id;
  });
  revalidate();
  redirect(`/renewals/${id}?saved=new`);
}

export async function updateContract(id: string, version: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const { errors, values } = await readContractForm(workspace.id, formData);
  if (!values) return errors;

  const error = await db.transaction(async (tx) => {
    const before = await lockContract(tx, workspace.id, id);
    if (!before) return GONE;
    if (before.updatedAt.toISOString() !== version) return STALE_ERROR;
    const now = new Date();
    const statusChanged = before.status !== values.status;
    await tx
      .update(contracts)
      .set({ ...values, updatedAt: now, ...(statusChanged ? { statusChangedAt: now } : {}) })
      .where(eq(contracts.id, id));
    if (statusChanged) await recordStatus(tx, workspace, { ...before, ...values }, before.status);
  });
  if (error) return { error };
  revalidate(id);
  redirect(`/renewals/${id}?saved=changes`);
}

async function recordStatus(tx: Tx, workspace: CurrentWorkspace, contract: Contract, from: ContractStatus) {
  const was = contractStatus({ ...contract, status: from }).label;
  await record(tx, workspace, contract, {
    type: "status_change",
    subject: `${contract.name}: ${contractStatus(contract).label.toLowerCase()}`,
    body: `Was ${was.toLowerCase()}.`,
  });
}

/**
 * Starts a new term on the same contract. The term it replaces is kept in its
 * history, and goes on counting from there if it has not run out yet. The
 * renewal deal is done with, so the next renewal can have its own. If it is
 * still open it is marked as won, unless the person unticked that.
 */
export async function renewContract(id: string, version: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const parsed = renewFormSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { winDealFrom } = parsed.data;

  const { error, won } = await db.transaction(async (tx): Promise<{ error?: string; won?: Deal }> => {
    const before = await lockContract(tx, workspace.id, id);
    if (!before) return { error: GONE };
    if (before.updatedAt.toISOString() !== version) return { error: STALE_ERROR };
    if (before.billingPeriod === "one_off") return { error: "One-off work does not renew. Add a new contract instead." };
    const next = {
      startDate: nextTerm({ start: before.startDate, end: before.endDate }).start,
      endDate: parsed.data.endDate,
      valuePence: parsed.data.valuePence ?? null,
    };
    const problem = contractProblem({ ...before, ...next });
    if (problem) return { error: `The new term starts on ${formatDateShort(next.startDate)}, so it must end after that.` };

    let won: Deal | undefined;
    if (winDealFrom && before.renewalDealId) {
      const yearly = yearlyPence(next.valuePence, before.billingPeriod);
      const result = await changeDealStageIn(tx, {
        workspaceId: workspace.id,
        dealId: before.renewalDealId,
        userId: workspace.userId,
        from: winDealFrom,
        move: { to: "won" },
        valueIfEmpty: yearly ? { pence: yearly, currency: before.currency } : undefined,
      });
      if (!result.ok) return { error: "Somebody has just changed the renewal deal. Reload the page to see it, then renew." };
      won = result.deal;
    }

    const now = new Date();
    await tx
      .update(contracts)
      .set({
        ...next,
        status: "active",
        renewalDealId: null,
        updatedAt: now,
        ...(before.status === "active" ? {} : { statusChangedAt: now }),
      })
      .where(eq(contracts.id, id));
    await audit(
      {
        workspaceId: workspace.id,
        actorId: workspace.userId,
        via: "web",
        action: "contract.renewed",
        entityType: "contract",
        entityId: id,
        summary: `Renewed ${before.name} until ${formatDateShort(next.endDate)}`,
        before,
      },
      tx,
    );
    await record(tx, workspace, before, { subject: `Contract renewed: ${before.name}`, body: terms({ ...before, ...next }) });
    return { won };
  });
  if (error) return { error };
  if (won) await announceWin(won, workspace.userId);
  revalidate(id);
  for (const path of ["/", "/deals", "/reports"]) revalidatePath(path);
  return null;
}

/** Ends a contract, or brings one back. Does nothing if somebody else has changed its status first. */
export async function setContractStatus(id: string, from: ContractStatus, to: ContractStatus): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  const error = await db.transaction(async (tx) => {
    const before = await lockContract(tx, workspace.id, id);
    if (!before) return GONE;
    if (before.status === to) return;
    if (before.status !== from) return STALE_ERROR;
    const now = new Date();
    await tx.update(contracts).set({ status: to, statusChangedAt: now, updatedAt: now }).where(eq(contracts.id, id));
    await recordStatus(tx, workspace, { ...before, status: to }, from);
  });
  if (error) return { error };
  revalidate(id);
}

export async function deleteContract(id: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  await db.transaction(async (tx) => {
    const contract = await lockContract(tx, workspace.id, id);
    if (!contract) return;
    await tx.delete(contracts).where(eq(contracts.id, id));
    await audit(
      {
        workspaceId: workspace.id,
        actorId: workspace.userId,
        via: "web",
        action: "contract.deleted",
        entityType: "contract",
        entityId: id,
        summary: `Deleted the contract ${contract.name}`,
        before: contract,
      },
      tx,
    );
  });
  revalidate();
  redirect("/renewals");
}

/**
 * Opens a deal for renewing a contract, for its value over a year, due to close
 * when it ends. A contract has one renewal deal at a time: the row is locked, so
 * a second click, or a second person, is taken to the deal the first one made.
 */
export async function createRenewalDeal(
  contractId: string,
  _: FormState,
  formData: FormData,
): Promise<{ error?: string; fieldErrors?: Record<string, string>; href?: string }> {
  const workspace = await requireCurrentWorkspace();
  const typed = moneyField.safeParse(formData.get("valuePence") ?? undefined);
  if (!typed.success) {
    const message = typed.error.issues[0].message;
    return { error: message, fieldErrors: { valuePence: message } };
  }

  const result = await db.transaction(async (tx) => {
    const contract = await lockContract(tx, workspace.id, contractId);
    if (!contract) return { error: GONE };
    if (contract.billingPeriod === "one_off") return { error: "One-off work does not renew. Create a new deal instead." };
    if (contract.renewalDealId) return { href: `/deals/${contract.renewalDealId}` };

    const yearly = contract.valuePence ? yearlyPence(contract.valuePence, contract.billingPeriod) : (typed.data ?? null);
    if (!yearly) {
      const message = "Enter what the renewal is worth over a year";
      return { error: message, fieldErrors: { valuePence: message } };
    }
    // Whoever we dealt with last time, if they are still at the company.
    const [contact] = contract.dealId && contract.organizationId
      ? await tx
          .select({ id: contacts.id })
          .from(deals)
          .innerJoin(contacts, eq(contacts.id, deals.primaryContactId))
          .where(
            and(
              eq(deals.id, contract.dealId),
              eq(deals.workspaceId, workspace.id),
              eq(contacts.organizationId, contract.organizationId),
            ),
          )
      : [];
    const [deal] = await tx
      .insert(deals)
      .values({
        workspaceId: workspace.id,
        name: `Renewal: ${contract.name}`.slice(0, 200),
        type: "retainer",
        stage: "qualified",
        valuePence: yearly,
        currency: contract.currency,
        closeDate: contract.endDate,
        organizationId: contract.organizationId,
        primaryContactId: contact?.id,
        ownerId: contract.ownerId ?? workspace.userId,
      })
      .returning({ id: deals.id });
    await tx.update(contracts).set({ renewalDealId: deal.id, updatedAt: new Date() }).where(eq(contracts.id, contractId));
    await tx.insert(activities).values({
      workspaceId: workspace.id,
      type: "note",
      source: "system",
      subjectType: "deal",
      subjectId: deal.id,
      subject: `Renewal of ${contract.name}`.slice(0, 200),
      body: `The contract runs ${terms(contract)}. The deal is for its value over a year.`,
      metadata: { contractId },
      createdBy: workspace.userId,
    });
    return { href: `/deals/${deal.id}` };
  });

  revalidate(contractId);
  revalidatePath("/deals");
  return result;
}

/**
 * Says whether a contract and a licence of the same company are the same money.
 * Null goes back to working it out from the amounts.
 */
export async function setContractOverlap(contractId: string, answer: "same" | "separate" | null): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(contractId) || (answer !== null && !["same", "separate"].includes(answer))) return { error: "That did not work. Reload the page." };
  const known = new Set(
    (await db.select({ id: contracts.id }).from(contracts).where(eq(contracts.workspaceId, workspace.id))).map((c) => c.id),
  );
  if (!known.has(contractId)) return { error: GONE };
  await updateSyncState(workspace.id, ({ overlap }) => {
    const next = { ...overlap };
    if (answer) next[contractId] = answer;
    else delete next[contractId];
    // Answers about contracts that have since been deleted are dropped here.
    return { overlap: Object.fromEntries(Object.entries(next).filter(([id]) => known.has(id))) };
  });
  revalidate(contractId);
}
