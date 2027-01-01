import { and, arrayOverlaps, eq, inArray, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { COMPANY_KINDS, LEAD_SOURCES, LIFECYCLE_STAGES, term } from "@/lib/crm/vocabulary";
import { contacts, dealContacts, deals, emailSends, organizations } from "@/lib/db/schema";

// The filters of a live list: what may be stored in mailing_lists.filters, how
// they read in English, and the SQL they become. No database calls here.
//
// A person has to match every filter. Within one filter, any of its values will do.

const MAX_VALUES = 50;
const values = z.array(z.string().trim().min(1).max(200)).min(1).max(MAX_VALUES).optional();
const days = z.number().int().min(1).max(3650);

/** In `owners`: records nobody owns. */
export const NO_OWNER = "none";

const schema = z.strictObject({
  stages: values,
  tags: values,
  companyKinds: values,
  companyTags: values,
  industries: values,
  leadSources: values,
  owners: z.array(z.union([z.uuid(), z.literal(NO_OWNER)])).min(1).max(MAX_VALUES).optional(),
  /** Part of a country or city. Several can be given, with commas between. */
  place: z.string().trim().min(1).max(200).optional(),
  lastContacted: z
    .discriminatedUnion("when", [
      z.strictObject({ when: z.literal("within"), days }),
      z.strictObject({ when: z.literal("before"), days }),
      z.strictObject({ when: z.literal("never") }),
    ])
    .optional(),
  openDeal: z.boolean().optional(),
  customer: z.boolean().optional(),
  /** Opened or clicked an email of ours in this many days. */
  openedWithin: days.optional(),
});

export type ListFilters = z.infer<typeof schema>;
export type FilterKey = keyof ListFilters;

/**
 * Reads stored or submitted filters. Null if any part makes no sense: leaving
 * out the part we cannot read would quietly email more people than intended.
 */
export function parseFilters(input: unknown): ListFilters | null {
  const parsed = schema.safeParse(input ?? {});
  return parsed.success ? parsed.data : null;
}

/** The same, from the JSON a form sends. */
export function parseFiltersJson(json: string | undefined): ListFilters | null {
  try {
    return parseFilters(JSON.parse(json || "{}"));
  } catch {
    return null;
  }
}

const places = (place: string) => place.split(",").map((p) => p.trim()).filter(Boolean);
const lower = (tags: string[]) => tags.map((t) => t.toLowerCase());

/** SQL for the filters. The query must read contacts, with their company left joined. */
export function filterConditions(filters: ListFilters, now: Date = new Date()): SQL[] {
  const daysAgo = (n: number) => sql`${new Date(now.getTime() - n * 86_400_000).toISOString()}::timestamptz`;
  const conditions: Array<SQL | undefined> = [];
  const f = filters;

  if (f.stages) conditions.push(inArray(contacts.lifecycleStage, f.stages));
  if (f.tags) conditions.push(arrayOverlaps(contacts.tags, lower(f.tags)));
  if (f.companyKinds) conditions.push(inArray(organizations.kind, f.companyKinds));
  if (f.companyTags) conditions.push(arrayOverlaps(organizations.tags, lower(f.companyTags)));
  if (f.industries) conditions.push(inArray(organizations.industry, f.industries));
  if (f.leadSources) conditions.push(inArray(contacts.leadSource, f.leadSources));
  if (f.owners) {
    const ids = f.owners.filter((id) => id !== NO_OWNER);
    conditions.push(
      or(
        ids.length > 0 ? inArray(contacts.ownerId, ids) : undefined,
        f.owners.includes(NO_OWNER) ? isNull(contacts.ownerId) : undefined,
      ),
    );
  }
  if (f.place) {
    conditions.push(
      or(
        ...places(f.place).map((place) => {
          const pattern = `%${place.replace(/[\\%_]/g, "\\$&")}%`;
          return sql`concat_ws(' ', ${contacts.location}, ${organizations.city}, ${organizations.country}) ilike ${pattern}`;
        }),
      ) ?? sql`false`,
    );
  }
  if (f.lastContacted?.when === "never") conditions.push(isNull(contacts.lastContactedAt));
  if (f.lastContacted?.when === "within") {
    conditions.push(sql`${contacts.lastContactedAt} >= ${daysAgo(f.lastContacted.days)}`);
  }
  if (f.lastContacted?.when === "before") {
    conditions.push(
      sql`(${isNull(contacts.lastContactedAt)} or ${contacts.lastContactedAt} < ${daysAgo(f.lastContacted.days)})`,
    );
  }
  if (f.openDeal !== undefined) {
    // Theirs, or their company's.
    const open = sql`exists (select 1 from ${deals} where ${and(
      eq(deals.workspaceId, contacts.workspaceId),
      notInArray(deals.stage, ["won", "lost"]),
      or(
        eq(deals.primaryContactId, contacts.id),
        eq(deals.organizationId, contacts.organizationId),
        sql`exists (select 1 from ${dealContacts} where ${dealContacts.dealId} = ${deals.id} and ${dealContacts.contactId} = ${contacts.id})`,
      ),
    )})`;
    conditions.push(f.openDeal ? open : sql`not ${open}`);
  }
  if (f.customer !== undefined) {
    conditions.push(
      f.customer
        ? or(eq(contacts.lifecycleStage, "customer"), eq(organizations.kind, "customer"))
        : and(
            ne(contacts.lifecycleStage, "customer"),
            sql`${organizations.kind} is distinct from 'customer'`,
          ),
    );
  }
  if (f.openedWithin) {
    conditions.push(
      sql`exists (select 1 from ${emailSends} where ${emailSends.workspaceId} = ${contacts.workspaceId}
        and ${emailSends.contactId} = ${contacts.id}
        and greatest(${emailSends.lastOpenedAt}, ${emailSends.lastClickedAt}) >= ${daysAgo(f.openedWithin)})`,
    );
  }
  return conditions.filter((c): c is SQL => c !== undefined);
}

const oneOf = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`;
const inDays = (n: number) => (n === 1 ? "day" : `${n} days`);

/** The filters in words, one phrase each: "Tagged security", "In a deal that is open". */
export function describeFilters(filters: ListFilters, ownerNames: Record<string, string> = {}): string[] {
  const f = filters;
  const labels = (terms: Parameters<typeof term>[0], chosen: string[]) => oneOf(chosen.map((v) => term(terms, v).label));
  const phrases = [
    f.stages && `Stage is ${labels(LIFECYCLE_STAGES, f.stages)}`,
    f.tags && `Tagged ${oneOf(f.tags)}`,
    f.companyKinds && `Company is a ${labels(COMPANY_KINDS, f.companyKinds).toLowerCase()}`,
    f.companyTags && `Company tagged ${oneOf(f.companyTags)}`,
    f.industries && `Industry is ${oneOf(f.industries)}`,
    f.leadSources && `Came from ${labels(LEAD_SOURCES, f.leadSources)}`,
    f.owners && `Owner is ${oneOf(f.owners.map((id) => (id === NO_OWNER ? "nobody" : (ownerNames[id] ?? "someone who has left"))))}`,
    f.place && `In ${oneOf(places(f.place))}`,
    f.lastContacted?.when === "never" && "Never contacted",
    f.lastContacted?.when === "within" && `Contacted in the last ${inDays(f.lastContacted.days)}`,
    f.lastContacted?.when === "before" && `Not contacted in the last ${inDays(f.lastContacted.days)}`,
    f.openDeal !== undefined && (f.openDeal ? "Has an open deal" : "Has no open deal"),
    f.customer !== undefined && (f.customer ? "Is a customer" : "Is not a customer"),
    f.openedWithin && `Opened an email in the last ${inDays(f.openedWithin)}`,
  ];
  return phrases.filter((p): p is string => Boolean(p));
}
