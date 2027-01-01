import "server-only";
import { sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { statusInSql } from "@/lib/finance/overdue";

import { hasEveryWord, hasPhone, matchRank } from "./match";
import { describe, RECORD_KINDS, type RecordKind, type RecordRef, type RecordRow, type SearchHit } from "./records";
import type { Suggestions } from "./suggestions";
import { RANK, searchTerms, type SearchTerms } from "./text";

// One statement searches every kind of record, so that the palette makes one
// trip to the database for each pause in typing.

/** The columns every kind gives, plus the words to match on and when it last mattered. */
type Source = {
  /** A function when it depends on what day it is. */
  select: SQL | (() => SQL);
  phone?: SQL;
  /** Something else that only one record has, so that typing it in full is the very thing. */
  exact?: SQL;
  /** Where in the title a word is says nothing, so the newest comes first. */
  newestFirst?: boolean;
};

const contactName = sql`coalesce(nullif(trim(concat_ws(' ', c.first_name, c.last_name)), ''), c.email)`;

const SOURCES: Record<RecordKind, Source> = {
  contact: {
    select: sql`c.id, ${contactName} as title, o.name as company, c.title as extra, null as code, null::bigint as pence,
      null as currency, null::timestamptz as day, null as about_type, null::uuid as about_id, c.updated_at as at,
      concat_ws(' ', c.first_name, c.last_name, c.email, o.name, c.title) as words
      from contacts c left join organizations o on o.id = c.organization_id where c.workspace_id = `,
    phone: sql`c.phone`,
    exact: sql`c.email`,
  },
  organization: {
    select: sql`o.id, o.name as title, null as company, coalesce(o.domain, o.industry) as extra, null as code, null::bigint as pence,
      null as currency, null::timestamptz as day, null as about_type, null::uuid as about_id, o.updated_at as at,
      concat_ws(' ', o.name, o.domain, o.company_number, o.city, o.postcode) as words
      from organizations o where o.workspace_id = `,
    phone: sql`o.phone`,
    exact: sql`o.domain`,
  },
  deal: {
    select: sql`d.id, d.name as title, o.name as company, null as extra, d.stage::text as code, d.value_pence as pence,
      d.currency, null::timestamptz as day, null as about_type, null::uuid as about_id, d.updated_at as at,
      concat_ws(' ', d.name, o.name) as words
      from deals d left join organizations o on o.id = d.organization_id where d.workspace_id = `,
  },
  quote: {
    select: sql`q.id, q.quote_number as title, o.name as company, q.valid_until::text as extra, q.status::text as code, q.total_pence as pence,
      q.currency, null::timestamptz as day, null as about_type, null::uuid as about_id, q.updated_at as at,
      concat_ws(' ', q.quote_number, o.name, d.name, q.recipient_name) as words
      from quotes q join organizations o on o.id = q.organization_id join deals d on d.id = q.deal_id where q.workspace_id = `,
  },
  contract: {
    select: sql`r.id, r.name as title, o.name as company, null as extra, r.status::text as code, null::bigint as pence,
      null as currency, r.end_date::timestamptz as day, null as about_type, null::uuid as about_id, r.updated_at as at,
      concat_ws(' ', r.name, o.name) as words
      from contracts r left join organizations o on o.id = r.organization_id where r.workspace_id = `,
  },
  project: {
    select: sql`p.id, p.name as title, o.name as company, null as extra, p.status::text as code, null::bigint as pence,
      null as currency, null::timestamptz as day, null as about_type, null::uuid as about_id, p.updated_at as at,
      concat_ws(' ', p.name, o.name) as words
      from projects p left join organizations o on o.id = p.organization_id where p.workspace_id = `,
  },
  thread: {
    newestFirst: true,
    select: sql`t.id, t.subject as title, o.name as company, ${contactName} as extra, null as code, null::bigint as pence,
      null as currency, t.last_message_at as day, null as about_type, null::uuid as about_id, t.last_message_at as at,
      concat_ws(' ', t.subject, c.first_name, c.last_name, c.email, o.name) as words
      from email_threads t left join contacts c on c.id = t.contact_id left join organizations o on o.id = t.organization_id
      where t.workspace_id = `,
  },
  licence: {
    select: sql`l.id, l.name as title, o.name as company, null as extra, l.status as code, null::bigint as pence,
      null as currency, null::timestamptz as day, null as about_type, null::uuid as about_id, l.created_at as at,
      concat_ws(' ', l.name, l.slug, l.billing_email, o.name) as words
      from licence_accounts l left join organizations o on o.id = l.organization_id where l.workspace_id = `,
  },
  invoice: {
    select: () => sql`id, number as title, customer_name as company, null as extra, ${statusInSql()} as code, total_pence as pence,
      currency, null::timestamptz as day, null as about_type, null::uuid as about_id, issue_date::timestamptz as at,
      concat_ws(' ', number, customer_name, po_number) as words
      from invoices where workspace_id = `,
  },
  task: {
    select: sql`k.id, k.title, null as company, null as extra, k.status::text as code, null::bigint as pence,
      null as currency, k.due_at as day, k.subject_type::text as about_type, k.subject_id as about_id, k.updated_at as at,
      k.title as words
      from tasks k where k.workspace_id = `,
  },
  campaign: {
    select: sql`m.id, m.name as title, null as company, null as extra, m.status::text as code, null::bigint as pence,
      null as currency, coalesce(m.sent_at, m.scheduled_at) as day, null as about_type, null::uuid as about_id, m.updated_at as at,
      concat_ws(' ', m.name, m.subject) as words
      from email_campaigns m where m.workspace_id = `,
  },
  sequence: {
    select: sql`y.id, y.name as title, null as company, y.description as extra, y.status as code, null::bigint as pence,
      null as currency, null::timestamptz as day, null as about_type, null::uuid as about_id, y.updated_at as at,
      concat_ws(' ', y.name, y.description) as words
      from sequences y where y.workspace_id = `,
  },
  list: {
    select: sql`g.id, g.name as title, null as company, g.description as extra, g.kind as code, null::bigint as pence,
      null as currency, null::timestamptz as day, null as about_type, null::uuid as about_id, g.updated_at as at,
      concat_ws(' ', g.name, g.description) as words
      from mailing_lists g where g.workspace_id = `,
  },
  template: {
    select: sql`e.id, e.name as title, null as company, e.subject as extra, null as code, null::bigint as pence,
      null as currency, null::timestamptz as day, null as about_type, null::uuid as about_id, e.updated_at as at,
      concat_ws(' ', e.name, e.subject) as words
      from email_templates e where e.workspace_id = `,
  },
};

function columnsOf(kind: RecordKind): SQL {
  const { select } = SOURCES[kind];
  return typeof select === "function" ? select() : select;
}

/** The matches of one kind, each with a rank: see RANK. */
function matches(kind: RecordKind, workspaceId: string, terms: SearchTerms): SQL {
  const { phone, exact, newestFirst } = SOURCES[kind];
  const title = sql`s.title`;
  const rank = newestFirst
    ? sql`case when ${hasEveryWord(title, terms)} then ${sql.raw(String(RANK.laterWord))} else ${sql.raw(String(RANK.elsewhere))} end`
    : matchRank(title, terms, sql`s.own`);
  return sql`
    select ${kind}::text as kind, s.*, ${rank} as rank
    from (select ${phone ? hasPhone(phone, terms) : sql`false`} as by_phone, ${exact ?? sql`null::text`} as own, ${columnsOf(kind)}${workspaceId}) s
    where s.by_phone or ${hasEveryWord(sql`s.words`, terms)}`;
}

const unionAll = (parts: SQL[]) => sql.join(parts.map((p) => sql`(${p})`), sql` union all `);

type Ranked = RecordRow & { rank: number; total: number };

/** The best matches of each kind, best first, with how many there are altogether. */
export async function searchRecords(
  workspaceId: string,
  terms: SearchTerms,
  { kinds = RECORD_KINDS, limit, offset = 0 }: { kinds?: readonly RecordKind[]; limit: number; offset?: number },
): Promise<Suggestions["groups"]> {
  const best = kinds.map(
    (kind) => sql`select *, count(*) over ()::int as total from (${matches(kind, workspaceId, terms)}) hits
      order by rank, at desc, id limit ${limit} offset ${offset}`,
  );
  const rows = (await db.execute(sql`
    select kind, id, title, company, extra, code, pence, currency, day, about_type, about_id, rank, total
    from (${unionAll(best)}) found order by rank, at desc, id`)) as unknown as Ranked[];

  return kinds
    .map((kind) => {
      const mine = rows.filter((r) => r.kind === kind);
      return { kind, total: mine[0]?.total ?? 0, rank: mine[0]?.rank ?? 9, hits: mine.map(describe) };
    })
    .filter((g) => g.hits.length > 0)
    .sort((a, b) => a.rank - b.rank)
    .map(({ kind, total, hits }) => ({ kind, total, hits }));
}

/** The ids of the best matches of one kind, best first, for a caller that shows its own columns. */
export async function bestMatches(
  workspaceId: string,
  kind: RecordKind,
  query: string,
  limit: number,
): Promise<{ ids: string[]; total: number }> {
  const terms = searchTerms(query);
  const [found] = terms ? await searchRecords(workspaceId, terms, { kinds: [kind], limit }) : [];
  return { ids: found?.hits.map((hit) => hit.id) ?? [], total: found?.total ?? 0 };
}

/** How many records of each kind match. */
export async function countRecords(workspaceId: string, terms: SearchTerms): Promise<Record<RecordKind, number>> {
  const rows = (await db.execute(sql`
    select kind, count(*)::int as total from (${unionAll(RECORD_KINDS.map((k) => matches(k, workspaceId, terms)))}) h
    group by kind`)) as unknown as Array<{ kind: RecordKind; total: number }>;
  const counts = Object.fromEntries(RECORD_KINDS.map((k) => [k, 0])) as Record<RecordKind, number>;
  for (const row of rows) counts[row.kind] = row.total;
  return counts;
}

/** These records, in this order. Ones that have been deleted or belong to another workspace are left out. */
export async function findRecords(workspaceId: string, refs: RecordRef[]): Promise<SearchHit[]> {
  const kinds = RECORD_KINDS.filter((k) => refs.some((r) => r.kind === k));
  if (kinds.length === 0) return [];
  const rows = (await db.execute(
    unionAll(
      kinds.map((kind) => {
        const ids = refs.filter((r) => r.kind === kind).map((r) => sql`${r.id}::uuid`);
        return sql`select ${kind}::text as kind, s.* from (select ${columnsOf(kind)}${workspaceId}) s where s.id in (${sql.join(ids, sql`, `)})`;
      }),
    ),
  )) as unknown as RecordRow[];
  const found = new Map(rows.map((r) => [`${r.kind}:${r.id}`, describe(r)]));
  return refs.flatMap((r) => found.get(`${r.kind}:${r.id}`) ?? []);
}

/** What changed last, for somebody who has not opened anything yet. */
export async function latestRecords(workspaceId: string, limit: number): Promise<SearchHit[]> {
  const kinds: RecordKind[] = ["contact", "organization", "deal"];
  const rows = (await db.execute(sql`
    select * from (${unionAll(
      kinds.map((kind) => sql`select ${kind}::text as kind, s.* from (select ${SOURCES[kind].select}${workspaceId}) s order by s.at desc limit ${limit}`),
    )}) latest order by at desc limit ${limit}`)) as unknown as RecordRow[];
  return rows.map(describe);
}
