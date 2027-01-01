"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { mailingListMembers, mailingLists } from "@/lib/db/schema";
import { formErrors, formValues, requiredText, STALE_ERROR, textField, unchangedSince, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { MAX_PASTED, parseAddresses } from "@/lib/marketing/addresses";
import { countAudience, getList, listAudience, listOptions, sourceOf, type AudienceCounts, type AudiencePerson } from "@/lib/marketing/audience";
import { people } from "@/lib/marketing/figures";
import { parseFiltersJson } from "@/lib/marketing/filters";
import { addMembers, addPasted, contactsByEmail, createListOf, unsentCampaignsUsing } from "@/lib/marketing/lists";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

const listSchema = z.object({
  name: requiredText("Give the list a name", 120),
  description: textField(300),
  kind: z.enum(["static", "dynamic"]).default("static"),
  filters: z.string().max(20_000).optional(),
  version: z.string().optional(),
});

const BAD_FILTERS = "One of the filters is not filled in. Finish it or take it off.";

export async function createList(_: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const parsed = listSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { name, description, kind } = parsed.data;
  const filters = kind === "dynamic" ? parseFiltersJson(parsed.data.filters) : {};
  if (!filters) return { error: BAD_FILTERS };
  const [list] = await db
    .insert(mailingLists)
    .values({ workspaceId: workspace.id, name, description: description ?? null, kind, filters, createdBy: workspace.userId })
    .returning({ id: mailingLists.id });
  revalidatePath("/lists");
  redirect(`/lists/${list.id}`);
}

export async function updateList(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const list = isUuid(id) ? await getList(workspace.id, id) : null;
  if (!list) return { error: "That list is not there any more" };
  const parsed = listSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const filters = list.kind === "dynamic" ? parseFiltersJson(parsed.data.filters) : {};
  if (!filters) return { error: BAD_FILTERS };
  const rows = await db
    .update(mailingLists)
    .set({ name: parsed.data.name, description: parsed.data.description ?? null, filters, updatedAt: new Date() })
    .where(
      and(
        eq(mailingLists.id, id),
        eq(mailingLists.workspaceId, workspace.id),
        unchangedSince(mailingLists.updatedAt, parsed.data.version),
      ),
    )
    .returning({ id: mailingLists.id });
  if (rows.length === 0) return { error: STALE_ERROR };
  revalidatePath("/lists");
  redirect(`/lists/${id}`);
}

export async function deleteList(id: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  const list = isUuid(id) ? await getList(workspace.id, id) : null;
  if (!list) redirect("/lists");
  const scheduled = (await unsentCampaignsUsing(workspace.id, id)).filter((c) => c.status === "scheduled");
  if (scheduled.length > 0) {
    return { error: `"${scheduled[0].name}" is scheduled to go to this list. Unschedule it first.` };
  }
  await db.transaction(async (tx) => {
    await tx.delete(mailingLists).where(and(eq(mailingLists.id, id), eq(mailingLists.workspaceId, workspace.id)));
    await audit(
      {
        workspaceId: workspace.id, actorId: workspace.userId, via: "web", action: "list.delete",
        entityType: "list", entityId: id, summary: `Deleted the list "${list.name}"`, before: list,
      },
      tx,
    );
  });
  revalidatePath("/lists");
  redirect("/lists");
}

export type FilterPreview = { counts: AudienceCounts; people: AudiencePerson[] } | null;

/** Who matches, for the filter builder. Null while a filter is half filled in. */
export async function previewFilters(filtersJson: string): Promise<FilterPreview> {
  const workspace = await requireCurrentWorkspace();
  const filters = parseFiltersJson(filtersJson);
  if (!filters) return null;
  const [counts, { people: first }] = await Promise.all([
    countAudience(workspace.id, { filters }),
    listAudience(workspace.id, { filters }, { limit: 12 }),
  ]);
  return { counts, people: first };
}

/** The fixed list with this id, for the actions that add to it or take away. */
async function fixedList(workspaceId: string, id: string) {
  const list = isUuid(id) ? await getList(workspaceId, id) : null;
  return list?.kind === "static" ? list : null;
}

const NOT_FIXED = { error: "That list is not there any more" };

type Done = { error?: string; message?: string };

export async function addContactToList(listId: string, contactId: string): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(contactId) || !(await fixedList(workspace.id, listId))) return NOT_FIXED;
  const added = await addMembers(db, { workspaceId: workspace.id, listId, contactIds: [contactId], userId: workspace.userId });
  revalidatePath(`/lists/${listId}`);
  revalidatePath(`/contacts/${contactId}`);
  return { message: added > 0 ? "Added to the list" : "They are on the list already" };
}

export async function removeFromList(listId: string, contactId: string): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(contactId) || !(await fixedList(workspace.id, listId))) return NOT_FIXED;
  await db
    .delete(mailingListMembers)
    .where(
      and(
        eq(mailingListMembers.listId, listId),
        eq(mailingListMembers.contactId, contactId),
        eq(mailingListMembers.workspaceId, workspace.id),
      ),
    );
  revalidatePath(`/lists/${listId}`);
  revalidatePath(`/contacts/${contactId}`);
  return { message: "Taken off the list" };
}

export async function addFromList(listId: string, fromListId: string): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  const from = isUuid(fromListId) ? await getList(workspace.id, fromListId) : null;
  if (!from || !(await fixedList(workspace.id, listId))) return NOT_FIXED;
  let added = 0;
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    const page = await listAudience(workspace.id, sourceOf(from), { limit: PAGE, offset });
    added += await addMembers(db, {
      workspaceId: workspace.id, listId, contactIds: page.people.map((p) => p.id), userId: workspace.userId,
    });
    if (page.people.length < PAGE) break;
  }
  revalidatePath(`/lists/${listId}`);
  return { message: added > 0 ? `Added ${people(added)}` : "Everybody on it was here already" };
}

export type PastePreview = { known: number; unknown: number; unreadable: string[]; tooMany: boolean };

/** What a pasted block of text holds, before anything is saved. */
export async function previewPaste(text: string): Promise<PastePreview> {
  const workspace = await requireCurrentWorkspace();
  const pasted = parseAddresses(text.slice(0, 1_000_000));
  const known = await contactsByEmail(db, workspace.id, pasted.people.map((p) => p.email));
  return {
    known: known.size,
    unknown: pasted.people.length - known.size,
    unreadable: pasted.unreadable,
    tooMany: pasted.people.length >= MAX_PASTED,
  };
}

export async function addPastedToList(listId: string, text: string, createUnknown: boolean): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  if (!(await fixedList(workspace.id, listId))) return NOT_FIXED;
  const pasted = parseAddresses(text.slice(0, 1_000_000));
  if (pasted.people.length === 0) return { error: "There are no email addresses in that" };
  const result = await addPasted({
    workspaceId: workspace.id, userId: workspace.userId, listId, people: pasted.people, createUnknown,
  });
  revalidatePath(`/lists/${listId}`);
  const parts = [result.added > 0 ? `Added ${people(result.added)}` : "Nobody new to add"];
  if (result.created > 0) parts.push(`${result.created} of them new contacts`);
  if (result.unknown > 0) parts.push(`${result.unknown} unknown addresses left out`);
  return { message: parts.join(", ") };
}

/** The fixed lists a contact can be put on, for the menus on the contacts table. */
export async function fixedLists(): Promise<Array<{ id: string; name: string }>> {
  const workspace = await requireCurrentWorkspace();
  const lists = await listOptions(workspace.id);
  return lists.filter((l) => l.kind === "static").map(({ id, name }) => ({ id, name }));
}

/** Puts contacts on a fixed list: one there is, or a new one with this name. */
export async function addContactsToList(
  target: { listId: string } | { newName: string },
  contactIds: string[],
): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  const ids = Array.isArray(contactIds) ? contactIds.filter(isUuid) : [];
  if (ids.length === 0) return { error: "Choose somebody first" };
  if ("newName" in target) {
    const name = String(target.newName).trim();
    if (!name) return { error: "Give the list a name" };
    const made = await createListOf({ workspaceId: workspace.id, userId: workspace.userId, name, contactIds: ids });
    revalidatePath("/lists");
    return { message: `Added ${people(made.added)} to the new list "${name}"` };
  }
  const list = await fixedList(workspace.id, target.listId);
  if (!list) return NOT_FIXED;
  const added = await addMembers(db, { workspaceId: workspace.id, listId: list.id, contactIds: ids, userId: workspace.userId });
  revalidatePath(`/lists/${list.id}`);
  return { message: added > 0 ? `Added ${people(added)} to "${list.name}"` : `They are all on "${list.name}" already` };
}
