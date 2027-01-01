import "server-only";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import { formErrors, type FormState, formValues, joinErrors, STALE_ERROR, unchangedSince } from "@/lib/forms";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { isWorkspaceMember } from "@/lib/workspace/members";

import { seenRecords, type SimilarRecord } from "./contacts-save";
import { getCustomFields, mergeCustom, parseCustomFields } from "./custom-fields";
import { keepLookedUp } from "./looked-up";
import { isInside } from "./merge-run";
import { companySchema } from "./organizations-form";
import { companyKey, sameKeys, toDomain } from "./organizations-names";
import type { Viewer } from "./views";

// Saving what the company form sent.

type Saved = { id: string } | { problem: NonNullable<FormState> };

const problem = (field: string, error: string): { problem: NonNullable<FormState> } => ({
  problem: { error, fieldErrors: { [field]: error } },
});

async function readCompanyForm(viewer: Viewer, formData: FormData, existing?: { id: string; custom: unknown }) {
  const parsed = companySchema.safeParse(formValues(formData));
  const fields = await getCustomFields(viewer.id, "organization");
  const custom = parseCustomFields(fields, formData, existing?.custom);
  const errors = joinErrors(parsed.success ? null : formErrors(parsed.error), custom.fieldErrors);
  if (errors) return { problem: errors };
  const values = parsed.data!;
  if (values.ownerId && !(await isWorkspaceMember(viewer.id, values.ownerId))) {
    return problem("ownerId", "That person is not in this team");
  }
  if (values.parentId) {
    if (!(await entityInWorkspace("organization", values.parentId, viewer.id))) {
      return problem("parentId", "That company no longer exists");
    }
    if (existing && (await isInside(db, viewer.id, values.parentId, existing.id))) {
      return problem("parentId", "A company cannot belong to itself or to one of its own");
    }
  }
  return { values, custom: custom.values };
}

/** Stops a second record with the same name or domain, unless the person has been shown the first. */
async function unseenTwin(viewer: Viewer, typed: { name: string; domain?: string | null }, formData: FormData) {
  const similar = await findSimilarCompanies(viewer.id, { name: typed.name, domain: typed.domain ?? "" });
  const seen = seenRecords(formData);
  const twin = similar.find((s) => s.reason !== "Nearly the same name" && !seen.includes(s.id));
  if (!twin) return null;
  return twin.reason === "Same domain"
    ? problem("domain", `${twin.name} already has this domain. Save again to keep both.`)
    : problem("name", `${twin.name} is here already. Save again to keep both.`);
}

export async function saveNewCompany(viewer: Viewer, formData: FormData): Promise<Saved> {
  const form = await readCompanyForm(viewer, formData);
  if ("problem" in form) return form;
  const twin = await unseenTwin(viewer, form.values, formData);
  if (twin) return twin;
  const { ownerId = viewer.userId, ...values } = form.values;
  const [row] = await db
    .insert(organizations)
    .values({ ...values, ownerId, custom: mergeCustom({}, form.custom), workspaceId: viewer.id })
    .returning({ id: organizations.id });
  return row;
}

export async function saveCompany(viewer: Viewer, id: string, formData: FormData): Promise<Saved> {
  const mine = and(eq(organizations.id, id), eq(organizations.workspaceId, viewer.id));
  const [before] = await db.select({ id: organizations.id, custom: organizations.custom }).from(organizations).where(mine);
  if (!before) return { problem: { error: "This company has been deleted or merged. Your changes were not saved." } };
  const form = await readCompanyForm(viewer, formData, before);
  if ("problem" in form) return form;
  const [row] = await db
    .update(organizations)
    .set({
      ...keepLookedUp(form.values, String(formData.get("blank") ?? "")),
      custom: mergeCustom(before.custom, form.custom),
      updatedAt: new Date(),
    })
    .where(and(mine, unchangedSince(organizations.updatedAt, String(formData.get("version")))))
    .returning({ id: organizations.id });
  return row ?? { problem: { error: STALE_ERROR } };
}

/** Companies with the same domain, or the same or nearly the same name, as the one being typed. */
export async function findSimilarCompanies(
  workspaceId: string,
  typed: { name: string; domain: string },
  exceptId?: string,
): Promise<SimilarRecord[]> {
  const domain = toDomain(typed.domain);
  const key = typed.name.trim().length >= 2 ? companyKey(typed.name) : null;
  if (!domain && !key) return [];
  const rows = await db
    .select({ id: organizations.id, name: organizations.name, domain: organizations.domain, city: organizations.city })
    .from(organizations)
    .where(eq(organizations.workspaceId, workspaceId));
  const found: SimilarRecord[] = [];
  for (const row of rows) {
    if (row.id === exceptId) continue;
    const theirs = companyKey(row.name);
    const reason =
      domain && row.domain?.toLowerCase() === domain
        ? "Same domain"
        : key && theirs === key
          ? "Same name"
          : key && sameKeys(theirs, key)
            ? "Nearly the same name"
            : null;
    if (reason) found.push({ id: row.id, name: row.name, detail: [row.domain, row.city].filter(Boolean).join(" · "), reason });
  }
  // "Same…" comes before "Nearly…".
  return found.sort((a, b) => b.reason.localeCompare(a.reason)).slice(0, 5);
}
