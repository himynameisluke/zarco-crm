import "server-only";
import { asc, gt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { contacts } from "@/lib/db/schema";
import type { Job } from "@/lib/jobs/types";

import { scoreContact, type Score } from "./score";
import { idArray } from "./views-sql";

type Row = {
  id: string;
  stored: number;
  last_reply_at: string | null;
  opened: number;
  clicked: number;
  calls: number;
  meetings: number;
  open_deals: number;
  late_deals: number;
  won_deals: number;
  email: boolean;
  phone: boolean;
  company: boolean;
  title: boolean;
};

const BATCH = 500;

/** Today's score for each of these contacts, with the reasons. Nothing is saved. */
export async function readScores(ids: string[]): Promise<Map<string, Score & { stored: number }>> {
  const rows = await db.execute<Row>(sql`
    with wanted as (select * from contacts where id = any(${idArray(ids)})),
    sends as (
      select contact_id,
        count(*) filter (where coalesce(last_opened_at, opened_at) > now() - interval '30 days')::int as opened,
        count(*) filter (where coalesce(last_clicked_at, clicked_at) > now() - interval '30 days')::int as clicked
      from email_sends where contact_id in (select id from wanted) group by contact_id
    ),
    talks as (
      select subject_id,
        count(*) filter (where type = 'call')::int as calls,
        count(*) filter (where type = 'meeting')::int as meetings
      from activities
      where subject_type = 'contact' and subject_id in (select id from wanted)
        and occurred_at > now() - interval '60 days' and occurred_at <= now()
      group by subject_id
    ),
    roles as (
      select primary_contact_id as contact_id, id as deal_id from deals where primary_contact_id in (select id from wanted)
      union
      select contact_id, deal_id from deal_contacts where contact_id in (select id from wanted)
    ),
    deal_counts as (
      select r.contact_id,
        count(*) filter (where d.stage not in ('won', 'lost'))::int as open_deals,
        count(*) filter (where d.stage in ('proposal', 'negotiation'))::int as late_deals,
        count(*) filter (where d.stage = 'won')::int as won_deals
      from roles r join deals d on d.id = r.deal_id group by r.contact_id
    )
    select c.id, c.score as stored, c.last_reply_at,
      coalesce(s.opened, 0) as opened, coalesce(s.clicked, 0) as clicked,
      coalesce(t.calls, 0) as calls, coalesce(t.meetings, 0) as meetings,
      coalesce(d.open_deals, 0) as open_deals, coalesce(d.late_deals, 0) as late_deals, coalesce(d.won_deals, 0) as won_deals,
      coalesce(c.email, '') <> '' as email, coalesce(c.phone, '') <> '' as phone,
      c.organization_id is not null as company, coalesce(c.title, '') <> '' as title
    from wanted c
    left join sends s on s.contact_id = c.id
    left join talks t on t.subject_id = c.id
    left join deal_counts d on d.contact_id = c.id`);
  return new Map(
    rows.map((r) => [
      r.id,
      {
        stored: r.stored,
        ...scoreContact({
          lastReplyAt: r.last_reply_at ? new Date(r.last_reply_at) : null,
          opened: r.opened,
          clicked: r.clicked,
          calls: r.calls,
          meetings: r.meetings,
          openDeals: r.open_deals,
          lateDeals: r.late_deals,
          wonDeals: r.won_deals,
          has: { email: r.email, phone: r.phone, company: r.company, title: r.title },
        }),
      },
    ]),
  );
}

/**
 * Works out the scores again and saves the ones that changed. Leaves
 * updated_at alone: nobody edited the contact. The ids must already be known to
 * belong to the caller's workspace.
 */
export async function refreshScores(ids: string[]): Promise<number> {
  let changed = 0;
  for (let i = 0; i < ids.length; i += BATCH) {
    const scores = await readScores(ids.slice(i, i + BATCH));
    const different = [...scores].filter(([, s]) => s.score !== s.stored);
    if (different.length === 0) continue;
    await db.execute(sql`
      update contacts c set score = v.score
      from (values ${sql.join(different.map(([id, s]) => sql`(${id}::uuid, ${s.score}::int)`), sql`, `)}) as v (id, score)
      where c.id = v.id`);
    changed += different.length;
  }
  return changed;
}

/** Scores fall as time passes, so they are all worked out again once a day. */
export const contactScoresJob: Job = {
  name: "contact-scores",
  description: "Works out every contact's score again",
  everyMinutes: 24 * 60,
  async run({ hasTime }) {
    let checked = 0;
    let changed = 0;
    let after: string | undefined;
    while (hasTime()) {
      const batch = await db
        .select({ id: contacts.id })
        .from(contacts)
        .where(after ? gt(contacts.id, after) : undefined)
        .orderBy(asc(contacts.id))
        .limit(BATCH);
      if (batch.length === 0) return { checked, changed };
      const ids = batch.map((c) => c.id);
      changed += await refreshScores(ids);
      checked += ids.length;
      after = ids.at(-1);
    }
    return { checked, changed, ranOutOfTime: true };
  },
};
