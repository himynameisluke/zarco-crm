"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { getCustomFields, mergeCustom, parseCustomFields } from "@/lib/crm/custom-fields";
import { contactName } from "@/lib/crm/names";
import { deleteSubjectRows } from "@/lib/crm/subjects";
import { DEAL_ROLES, isTerm, normaliseTags } from "@/lib/crm/vocabulary";
import { db } from "@/lib/db";
import { activities, contacts, dealContacts, deals, organizations, quotes } from "@/lib/db/schema";
import { findDeals } from "@/lib/deals/queries";
import { changeDealStage, createDealRecord, type StageResult } from "@/lib/deals/stage";
import { formatMoneyExact } from "@/lib/format";
import { dateField, formErrors, formValues, joinErrors, moneyField, STALE_ERROR, textField, type FormState } from "@/lib/forms";
import { isClosed } from "@/lib/deals/transition";
import { isUuid } from "@/lib/ids";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { notify } from "@/lib/notifications/notify";
import { acceptedInstead } from "@/lib/quotes/accepted";
import { lostReasonText } from "@/lib/reports/lost-reason";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers, isWorkspaceMember } from "@/lib/workspace/members";

import { dealSchema, DEAL_STAGES, DEAL_STAGE_LABELS, probabilityField, type DealStage } from "./schema";

type Result = { error?: string };

const GONE = "This deal has been deleted";

/** A deal shows on the board, on Home and in the reports as well as on its own page. */
function refresh(id?: string) {
  revalidatePath("/deals");
  revalidatePath("/reports");
  revalidatePath("/");
  if (id) revalidatePath(`/deals/${id}`);
}

const lostReason = (choice?: string | null, detail?: string | null) =>
  choice ? lostReasonText(choice, detail ?? "") : detail || null;

async function stageError(result: StageResult, workspaceId: string, dealId: string): Promise<Result> {
  if (result.ok) return {};
  if (result.problem === "gone") return { error: GONE };
  if (result.problem === "stale") return { error: STALE_ERROR };
  if (result.problem === "invalid") return { error: result.message };
  if (result.problem === "valued") return { error: "Somebody has just put a value on this deal. Check it, then mark it as won." };
  const [last] = await db
    .select({ by: activities.createdBy })
    .from(activities)
    .where(
      and(
        eq(activities.workspaceId, workspaceId),
        eq(activities.subjectType, "deal"),
        eq(activities.subjectId, dealId),
        eq(activities.type, "status_change"),
      ),
    )
    .orderBy(sql`${activities.occurredAt} desc`)
    .limit(1);
  const who = (await getWorkspaceMembers(workspaceId)).find((m) => m.id === last?.by)?.name ?? "Someone";
  return { error: `${who} has just moved this to ${result.stage ? DEAL_STAGE_LABELS[result.stage] : "another stage"}. It has been left there.` };
}

async function tellNewOwner(args: {
  workspaceId: string;
  by: string;
  ownerId: string | null | undefined;
  title: string;
  href: string;
}) {
  if (!args.ownerId) return;
  const by = (await getWorkspaceMembers(args.workspaceId)).find((m) => m.id === args.by)?.name ?? "Someone";
  await notify({
    workspaceId: args.workspaceId,
    userIds: [args.ownerId],
    exceptUserId: args.by,
    kind: "deal_assigned",
    title: args.title,
    body: `From ${by}`,
    href: args.href,
  });
}

/**
 * Checks that everything a deal points at belongs to this workspace, and that
 * the contact works at the company unless somebody has said that is fine.
 */
async function checkLinks(
  workspaceId: string,
  links: { organizationId?: string | null; primaryContactId?: string | null; ownerId?: string | null },
  contactConfirmed: boolean,
): Promise<FormState> {
  const fail = (field: string, error: string) => ({ error, fieldErrors: { [field]: error } });
  if (links.ownerId && !(await isWorkspaceMember(workspaceId, links.ownerId))) {
    return fail("ownerId", "That person is not in this workspace");
  }
  if (links.organizationId && !(await entityInWorkspace("organization", links.organizationId, workspaceId))) {
    return fail("organizationId", "That company has been deleted. Choose another.");
  }
  if (!links.primaryContactId) return null;
  const [contact] = await db
    .select({
      organizationId: contacts.organizationId,
      company: organizations.name,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
    })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .where(and(eq(contacts.id, links.primaryContactId), eq(contacts.workspaceId, workspaceId)));
  if (!contact) return fail("primaryContactId", "That contact has been deleted. Choose another.");
  const elsewhere =
    links.organizationId && contact.organizationId && contact.organizationId !== links.organizationId;
  if (elsewhere && !contactConfirmed) {
    return fail("primaryContactId", `${contactName(contact)} works at ${contact.company}. Choose someone else, or keep them if that is right.`);
  }
  return null;
}

/** What the deal form sent, or what is wrong with it. */
async function readDealForm(workspaceId: string, formData: FormData, existing?: unknown) {
  const parsed = dealSchema.safeParse(formValues(formData));
  const custom = parseCustomFields(await getCustomFields(workspaceId, "deal"), formData, existing);
  const problem = joinErrors(parsed.success ? null : formErrors(parsed.error), custom.fieldErrors);
  if (problem) return { problem };
  return { data: parsed.data!, custom: mergeCustom(existing, custom.values) };
}

export async function createDeal(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const form = await readDealForm(workspace.id, formData);
  if (form.problem) return form.problem;
  const { stage, value, closeDate, lostChoice, lostDetail, tags, currency, type, ...fields } = form.data;
  const ownerId = fields.ownerId ?? user.id;

  const broken = await checkLinks(workspace.id, { ...fields, ownerId }, formData.get("contactConfirmed") === "yes");
  if (broken) return broken;

  const result = await createDealRecord({
    workspaceId: workspace.id,
    userId: user.id,
    move: { to: stage, closeDate, lostReason: lostReason(lostChoice, lostDetail) },
    values: { ...fields, ownerId, type, currency, valuePence: value, tags: normaliseTags(tags), custom: form.custom },
  });
  if (!result.ok) return { error: result.message, fieldErrors: { closeDate: result.message } };

  await tellNewOwner({
    workspaceId: workspace.id,
    by: user.id,
    ownerId,
    title: `You have a new deal: ${result.deal.name}`,
    href: `/deals/${result.deal.id}`,
  });
  refresh();
  redirect(`/deals/${result.deal.id}`);
}

export async function updateDeal(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(id)) return { error: GONE };
  const [before] = await db
    .select({ custom: deals.custom })
    .from(deals)
    .where(and(eq(deals.id, id), eq(deals.workspaceId, workspace.id)));
  if (!before) return { error: GONE };
  const form = await readDealForm(workspace.id, formData, before.custom);
  if (form.problem) return form.problem;
  const { stage, value, closeDate, lostChoice, lostDetail, tags, ...fields } = form.data;

  const broken = await checkLinks(workspace.id, fields, formData.get("contactConfirmed") === "yes");
  if (broken) return broken;

  const previousOwner = formData.get("previousOwnerId");
  const result = await changeDealStage({
    workspaceId: workspace.id,
    dealId: id,
    userId: user.id,
    version: String(formData.get("version") ?? ""),
    move: { to: stage, closeDate, lostReason: stage === "lost" ? lostReason(lostChoice, lostDetail) : undefined },
    set: { ...fields, valuePence: value, tags: normaliseTags(tags), custom: form.custom },
  });
  if (!result.ok) return stageError(result, workspace.id, id);

  if (fields.ownerId !== previousOwner) {
    await tellNewOwner({
      workspaceId: workspace.id,
      by: user.id,
      ownerId: fields.ownerId,
      title: `${result.deal.name} is now yours`,
      href: `/deals/${id}`,
    });
  }
  refresh(id);
  redirect(`/deals/${id}`);
}

const moveSchema = z.object({
  from: z.enum(DEAL_STAGES),
  to: z.enum(DEAL_STAGES),
  closeDate: dateField,
  lostChoice: textField(40),
  lostDetail: textField(1900),
  value: moneyField,
});
export type MoveInput = z.input<typeof moveSchema>;

/** Moves one deal, from the board or from its own page. */
export async function moveDeal(id: string, input: MoveInput): Promise<Result> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const parsed = moveSchema.safeParse(input);
  if (!isUuid(id)) return { error: GONE };
  if (!parsed.success) return { error: formErrors(parsed.error).error };
  const { from, to, closeDate, lostChoice, lostDetail, value } = parsed.data;

  const result = await changeDealStage({
    workspaceId: workspace.id,
    dealId: id,
    userId: user.id,
    from,
    move: { to, closeDate: closeDate ?? undefined, lostReason: lostReason(lostChoice, lostDetail) },
    // Only asked for when a deal is won without one.
    valueIfEmpty: value == null ? undefined : { pence: value, orStop: true },
  });
  refresh(id);
  return stageError(result, workspace.id, id);
}

const bulkSchema = z.object({
  deals: z.array(z.object({ id: z.uuid(), stage: z.enum(DEAL_STAGES) })).min(1).max(5000),
  ownerId: z.uuid().optional(),
  closeDate: dateField,
  stage: z.enum(DEAL_STAGES).optional(),
  lostChoice: textField(40),
  lostDetail: textField(1900),
});

/**
 * Changes the owner, close date or stage of many deals. Each deal comes with
 * the stage it was showing, and any that a colleague has moved are left alone
 * and counted in the message.
 */
export async function bulkUpdateDeals(input: z.input<typeof bulkSchema>): Promise<{ error?: string; message?: string }> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const parsed = bulkSchema.safeParse(input);
  if (!parsed.success) return { error: formErrors(parsed.error).error };
  const { deals: chosen, ownerId, closeDate, stage, lostChoice, lostDetail } = parsed.data;
  const ids = chosen.map((d) => d.id);
  const many = (n: number) => `${n.toLocaleString("en-GB")} ${n === 1 ? "deal" : "deals"}`;

  if (ownerId) {
    if (!(await isWorkspaceMember(workspace.id, ownerId))) return { error: "That person is not in this workspace" };
    const moved = await db
      .update(deals)
      .set({ ownerId, updatedAt: new Date() })
      .where(and(eq(deals.workspaceId, workspace.id), inArray(deals.id, ids), sql`${deals.ownerId} is distinct from ${ownerId}`))
      .returning({ id: deals.id });
    if (moved.length > 0) {
      await tellNewOwner({
        workspaceId: workspace.id,
        by: user.id,
        ownerId,
        title: moved.length === 1 ? "You have been given a deal" : `You have been given ${moved.length} deals`,
        href: moved.length === 1 ? `/deals/${moved[0].id}` : "/deals?view=table&owner=me",
      });
    }
    refresh();
    return { message: `${many(ids.length)} given to ${(await getWorkspaceMembers(workspace.id)).find((m) => m.id === ownerId)?.name}` };
  }

  if (closeDate && !stage) {
    // An expected date only means something while a deal is open.
    const changed = await db
      .update(deals)
      .set({ closeDate, updatedAt: new Date() })
      .where(and(eq(deals.workspaceId, workspace.id), inArray(deals.id, ids), sql`${deals.stage} not in ('won', 'lost')`))
      .returning({ id: deals.id });
    refresh();
    const left = ids.length - changed.length;
    return { message: `Close date changed on ${many(changed.length)}${left ? `. ${many(left)} already won or lost left as they were.` : ""}` };
  }

  if (!stage) return { error: "Choose what to change" };
  let moved = 0;
  let left = 0;
  for (const { id, stage: from } of chosen) {
    if (from === stage) continue;
    const result = await changeDealStage({
      workspaceId: workspace.id,
      dealId: id,
      userId: user.id,
      from,
      move: { to: stage, closeDate: closeDate ?? undefined, lostReason: lostReason(lostChoice, lostDetail) },
      announce: false,
    });
    if (result.ok) moved += 1;
    else if (result.problem === "invalid") return { error: result.message };
    else left += 1;
  }
  refresh();
  return {
    message: `${many(moved)} moved to ${DEAL_STAGE_LABELS[stage]}${left ? `. ${many(left)} changed by someone else left as they were.` : ""}`,
  };
}

/** The deals that match the table's filters, on every page of it. */
export async function dealsMatching(query: string): Promise<{ id: string; stage: DealStage }[]> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const { deals: matching } = await findDeals(workspace.id, user.id, Object.fromEntries(new URLSearchParams(query)));
  return matching.map((d) => ({ id: d.id, stage: d.stage }));
}

const INLINE = {
  value: { schema: moneyField, column: "valuePence" },
  closeDate: { schema: dateField, column: "closeDate" },
  ownerId: { schema: z.uuid(), column: "ownerId" },
  probability: { schema: probabilityField, column: "probability" },
} as const;
export type InlineField = keyof typeof INLINE;

/**
 * Saves one field from the deal page. `was` is the value that was on screen: if
 * a colleague has changed it since, theirs stays and the person is told.
 */
export async function updateDealField(id: string, field: InlineField, was: string, value: string): Promise<Result> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const inline = INLINE[field];
  if (!inline || !isUuid(id)) return { error: GONE };
  const next = inline.schema.safeParse(value);
  const before = inline.schema.safeParse(was);
  if (!next.success) return { error: next.error.issues[0]?.message };
  if (field === "ownerId" && !(await isWorkspaceMember(workspace.id, value))) {
    return { error: "That person is not in this workspace" };
  }

  const [deal] = await db
    .select({ name: deals.name, stage: deals.stage, current: deals[inline.column] })
    .from(deals)
    .where(and(eq(deals.id, id), eq(deals.workspaceId, workspace.id)));
  if (!deal) return { error: GONE };
  const known = before.success ? (before.data ?? null) : null;
  if (deal.current !== known) {
    refresh(id);
    return { error: "Someone else has just changed this. Their change is now showing." };
  }

  if (field === "closeDate") {
    if (isClosed(deal.stage) && !next.data) return { error: "Enter the day it closed" };
    const result = await changeDealStage({
      workspaceId: workspace.id,
      dealId: id,
      userId: user.id,
      from: deal.stage,
      move: { to: deal.stage, closeDate: (next.data as string | null | undefined) ?? null },
    });
    refresh(id);
    return stageError(result, workspace.id, id);
  }
  const [saved] = await db
    .update(deals)
    .set({ [inline.column]: next.data ?? null, updatedAt: new Date() })
    .where(
      and(
        eq(deals.id, id),
        eq(deals.workspaceId, workspace.id),
        sql`${deals[inline.column]} is not distinct from ${known}`,
      ),
    )
    .returning({ id: deals.id });
  if (!saved) return { error: "Someone else has just changed this. Reload the page to see it." };
  if (field === "ownerId" && value !== was) {
    await tellNewOwner({ workspaceId: workspace.id, by: user.id, ownerId: value, title: `${deal.name} is now yours`, href: `/deals/${id}` });
  }
  refresh(id);
  return {};
}

const valueSchema = z.object({ valuePence: z.int().nullable(), currency: z.string() });
const amountSchema = z.object({ pence: z.int(), currency: z.string() });

/**
 * Puts what the client accepted on the deal. Both amounts are the ones that
 * were on screen: if the deal or its quotes have changed since, nothing is saved.
 */
export async function takeAcceptedValue(
  id: string,
  was: z.input<typeof valueSchema>,
  accepted: z.input<typeof amountSchema>,
): Promise<Result> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const shown = z.object({ was: valueSchema, accepted: amountSchema }).safeParse({ was, accepted });
  if (!isUuid(id) || !shown.success) return { error: GONE };

  const error = await db.transaction(async (tx) => {
    const [deal] = await tx
      .select({ valuePence: deals.valuePence, currency: deals.currency })
      .from(deals)
      .where(and(eq(deals.id, id), eq(deals.workspaceId, workspace.id)))
      .for("update");
    if (!deal) return GONE;
    const onDeal = await tx
      .select({
        id: quotes.id,
        status: quotes.status,
        subtotalPence: quotes.subtotalPence,
        currency: quotes.currency,
        revisionOfId: quotes.revisionOfId,
      })
      .from(quotes)
      .where(and(eq(quotes.dealId, id), eq(quotes.workspaceId, workspace.id)));
    const use = acceptedInstead(deal, onDeal)?.use;
    const same =
      deal.valuePence === shown.data.was.valuePence &&
      deal.currency === shown.data.was.currency &&
      use?.pence === shown.data.accepted.pence &&
      use.currency === shown.data.accepted.currency;
    if (!same) return "Someone else has just changed this. Their change is now showing.";
    const now = new Date();
    await tx.update(deals).set({ valuePence: use.pence, currency: use.currency, updatedAt: now }).where(eq(deals.id, id));
    await tx.insert(activities).values({
      workspaceId: workspace.id,
      type: "note",
      source: "system",
      subjectType: "deal",
      subjectId: id,
      subject: `Value set to what the client accepted, ${formatMoneyExact(use.pence, use.currency)}`,
      body: deal.valuePence === null ? null : `It was ${formatMoneyExact(deal.valuePence, deal.currency)}.`,
      createdBy: user.id,
    });
    return null;
  });
  refresh(id);
  return error ? { error } : {};
}

const nextStepSchema = z.object({ nextStep: textField(300), nextStepDate: dateField, was: textField(300) });

/** Saves the next step. With `done=yes` it also records the old one as done on the timeline. */
export async function saveNextStep(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const parsed = nextStepSchema.safeParse(formValues(formData));
  if (!isUuid(id)) return { error: GONE };
  if (!parsed.success) return formErrors(parsed.error);
  const { nextStep, nextStepDate, was } = parsed.data;
  if (nextStepDate && !nextStep) {
    return { error: "Say what the next step is", fieldErrors: { nextStep: "Say what the next step is" } };
  }
  const done = formData.get("done") === "yes" && Boolean(was);
  const now = new Date();

  const saved = await db.transaction(async (tx) => {
    const [deal] = await tx
      .update(deals)
      .set({
        nextStep: nextStep ?? null,
        nextStepDate: nextStepDate ?? null,
        updatedAt: now,
        ...(done ? { lastActivityAt: now } : {}),
      })
      .where(
        and(
          eq(deals.id, id),
          eq(deals.workspaceId, workspace.id),
          sql`coalesce(${deals.nextStep}, '') = ${was ?? ""}`,
        ),
      )
      .returning({ id: deals.id });
    if (deal && done) {
      await tx.insert(activities).values({
        workspaceId: workspace.id,
        type: "task_completed",
        source: "system",
        subjectType: "deal",
        subjectId: id,
        subject: `Done: ${was}`,
        createdBy: user.id,
      });
    }
    return deal;
  });
  refresh(id);
  if (!saved) return { error: "Someone else has just changed the next step. Close this to see theirs." };
  return null;
}

/** Deletes a deal with its timeline and tasks. A deal with quotes stays: they are records of what was offered. */
export async function deleteDeal(id: string): Promise<Result | void> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(id)) return { error: GONE };

  const error = await db.transaction(async (tx) => {
    const mine = and(eq(deals.id, id), eq(deals.workspaceId, workspace.id));
    const [deal] = await tx.select().from(deals).where(mine).for("update");
    if (!deal) return GONE;
    const [{ n }] = await tx
      .select({ n: count() })
      .from(quotes)
      .where(and(eq(quotes.dealId, id), eq(quotes.workspaceId, workspace.id)));
    if (n > 0) return `This deal has ${n} ${n === 1 ? "quote" : "quotes"}. Delete ${n === 1 ? "it" : "them"} first.`;
    await deleteSubjectRows(tx, workspace.id, { type: "deal", id });
    await tx.delete(deals).where(mine);
    await audit(
      {
        workspaceId: workspace.id,
        actorId: user.id,
        via: "web",
        action: "deal.deleted",
        entityType: "deal",
        entityId: id,
        summary: `Deleted the deal "${deal.name}"`,
        before: deal,
      },
      tx,
    );
  });
  if (error) return { error };
  refresh();
  redirect("/deals");
}

// People on a deal ----------------------------------------------------------

/** Adds somebody to a deal, or changes what they do on it. */
export async function setDealPerson(dealId: string, contactId: string, role: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  const [dealOk, contactOk] = await Promise.all([
    entityInWorkspace("deal", dealId, workspace.id),
    entityInWorkspace("contact", contactId, workspace.id),
  ]);
  if (!dealOk) return { error: GONE };
  if (!contactOk) return { error: "That contact has been deleted" };
  const value: string | null = isTerm(DEAL_ROLES, role) ? role : null;
  await db
    .insert(dealContacts)
    .values({ workspaceId: workspace.id, dealId, contactId, role: value })
    .onConflictDoUpdate({ target: [dealContacts.dealId, dealContacts.contactId], set: { role: value } });
  revalidatePath(`/deals/${dealId}`);
  return {};
}

/** Takes somebody off a deal. Their own record is untouched. */
export async function removeDealPerson(dealId: string, contactId: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(dealId) || !isUuid(contactId)) return { error: GONE };
  await db.transaction(async (tx) => {
    await tx
      .delete(dealContacts)
      .where(
        and(
          eq(dealContacts.workspaceId, workspace.id),
          eq(dealContacts.dealId, dealId),
          eq(dealContacts.contactId, contactId),
        ),
      );
    await tx
      .update(deals)
      .set({ primaryContactId: null, updatedAt: new Date() })
      .where(and(eq(deals.id, dealId), eq(deals.workspaceId, workspace.id), eq(deals.primaryContactId, contactId)));
  });
  refresh(dealId);
  return {};
}

/** Makes somebody the main contact. Whoever was before stays on the deal. */
export async function setMainContact(dealId: string, contactId: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  if (!(await entityInWorkspace("contact", contactId, workspace.id))) return { error: "That contact has been deleted" };
  if (!isUuid(dealId)) return { error: GONE };
  const found = await db.transaction(async (tx) => {
    const mine = and(eq(deals.id, dealId), eq(deals.workspaceId, workspace.id));
    const [deal] = await tx.select({ before: deals.primaryContactId }).from(deals).where(mine).for("update");
    if (!deal) return false;
    const people = [contactId, deal.before].filter((c): c is string => Boolean(c));
    await tx
      .insert(dealContacts)
      .values(people.map((c) => ({ workspaceId: workspace.id, dealId, contactId: c })))
      .onConflictDoNothing();
    await tx.update(deals).set({ primaryContactId: contactId, updatedAt: new Date() }).where(mine);
    return true;
  });
  refresh(dealId);
  return found ? {} : { error: GONE };
}
