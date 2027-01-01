import "server-only";
import { sql } from "drizzle-orm";

import type { SidebarCounts } from "@/components/nav/nav-items";
import { db } from "@/lib/db";
import { businessDateString } from "@/lib/dates/business";
import { overdueInSql } from "@/lib/finance/overdue";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

/**
 * The numbers beside the sidebar's links. Each one counts things that need
 * someone to act, so an empty sidebar means nothing is waiting:
 *
 *   inbox     unread conversations in this person's own mailbox, and items to triage
 *   tasks     this person's open tasks that are due today or late
 *   renewals  contracts that have ended or end within the workspace's notice
 *             period, that somebody has to renew and nobody has started on, or
 *             whose renewal deal is won and only the renewing is left: the
 *             same rule as needsSomebody() in lib/renewals/rules.ts
 *   invoices  overdue invoices
 *   licences  customers over a licence limit, and unacknowledged alerts
 *
 * As few queries as possible, because it runs on every page.
 */
export async function getSidebarCounts(workspaceId: string, userId: string): Promise<SidebarCounts> {
  const today = businessDateString();
  const { renewalNoticeDays } = await getWorkspaceSettings(workspaceId);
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
        where workspace_id = ${workspaceId} and status = 'active'
          and (renewal_deal_id is null
            or exists (select 1 from deals d where d.id = contracts.renewal_deal_id and d.stage = 'won'))
          and not auto_renew and billing_period <> 'one_off'
          and end_date <= ${today}::date + ${renewalNoticeDays}::int) as renewals,
      (select count(*)::int from invoices
        where workspace_id = ${workspaceId} and ${overdueInSql(today)}) as invoices,
      (select count(*)::int from licence_accounts
        where workspace_id = ${workspaceId} and removed_at is null and status <> 'offboarded'
          and usage_state in ('grace', 'exceeded')) as licences
  `);
  return row ?? {};
}
