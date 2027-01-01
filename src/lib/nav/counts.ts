import "server-only";
import { sql } from "drizzle-orm";

import type { SidebarCounts } from "@/components/nav/nav-items";
import { db } from "@/lib/db";
import { businessDateString } from "@/lib/dates/business";

/**
 * The numbers beside the sidebar's links. Each one counts things that need
 * someone to act, so an empty sidebar means nothing is waiting:
 *
 *   inbox     unread conversations in this person's own mailbox, and items to triage
 *   tasks     this person's open tasks that are due today or late
 *   renewals  contracts that end in the next 60 days with no renewal deal yet
 *   invoices  overdue invoices
 *   licences  customers over a licence limit, and unacknowledged alerts
 *
 * One query, because it runs on every page.
 */
export async function getSidebarCounts(workspaceId: string, userId: string): Promise<SidebarCounts> {
  const today = businessDateString();
  const [row] = await db.execute<Record<keyof SidebarCounts, number>>(sql`
    select
      (select count(*)::int from email_threads t join mailboxes m on m.id = t.mailbox_id
        where t.workspace_id = ${workspaceId} and m.user_id = ${userId} and t.is_unread and t.archived_at is null)
      + (select count(*)::int from inbox_items
        where workspace_id = ${workspaceId} and status = 'pending') as inbox,
      (select count(*)::int from tasks
        where workspace_id = ${workspaceId} and assigned_to = ${userId}
          and status in ('todo', 'in_progress', 'blocked')
          and (due_at at time zone 'Europe/London')::date <= ${today}::date) as tasks,
      (select count(*)::int from contracts
        where workspace_id = ${workspaceId} and status = 'active' and renewal_deal_id is null
          and end_date <= ${today}::date + 60) as renewals,
      (select count(*)::int from invoices
        where workspace_id = ${workspaceId} and status = 'overdue') as invoices,
      (select count(*)::int from licence_accounts
        where workspace_id = ${workspaceId} and removed_at is null and status <> 'offboarded'
          and usage_state in ('grace', 'exceeded')) as licences
  `);
  return row ?? {};
}
