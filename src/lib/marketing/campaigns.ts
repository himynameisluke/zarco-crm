import "server-only";
import { and, desc, eq, exists, inArray, isNotNull, isNull, lte, notExists, or, sql, type SQL } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { authUsers, contacts, emailCampaigns, emailEvents, emailSends, mailboxes, mailingLists, organizations } from "@/lib/db/schema";
import { fieldsWithoutFallback, mergeSubject, unknownMergeFields } from "@/lib/email/merge";
import { INTERRUPTED, NOT_SENT, buildSendRow, readyToSend } from "@/lib/email/outbound";
import { htmlToText } from "@/lib/email/sanitize";
import { unconfirmed } from "@/lib/email/unconfirmed";
import { unchangedSince } from "@/lib/forms";
import { displayNameFromEmail } from "@/lib/workspace/display-name";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import {
  countAudience,
  countMissingFields,
  getList,
  listRecipients,
  mergeDataFor,
  sourceOf,
  type AudienceCounts,
  type MailingList,
} from "./audience";
import type { CampaignStatus } from "./campaign-status";
import { campaignChecks, type Check } from "./checks";
import { people, type SendCounts } from "./figures";
import { getResendConnection, maySendFrom, refreshDomains } from "./resend-settings";

export type Campaign = typeof emailCampaigns.$inferSelect;

const mine = (workspaceId: string, id: string) =>
  and(eq(emailCampaigns.id, id), eq(emailCampaigns.workspaceId, workspaceId));

export async function getCampaign(workspaceId: string, id: string): Promise<Campaign | null> {
  const [campaign] = await db.select().from(emailCampaigns).where(mine(workspaceId, id)).limit(1);
  return campaign ?? null;
}

/** A page of campaigns, the ones changed last first. */
export async function listCampaigns(
  workspaceId: string,
  { query, status, limit, offset }: { query: string; status?: CampaignStatus; limit: number; offset: number },
) {
  const where = and(
    eq(emailCampaigns.workspaceId, workspaceId),
    status ? eq(emailCampaigns.status, status) : undefined,
    query
      ? sql`concat_ws(' ', ${emailCampaigns.name}, ${emailCampaigns.subject}) ilike ${`%${query.replace(/[\\%_]/g, "\\$&")}%`}`
      : undefined,
  );
  const [rows, total] = await Promise.all([
    db
      .select({ campaign: emailCampaigns, listName: mailingLists.name })
      .from(emailCampaigns)
      .leftJoin(mailingLists, eq(mailingLists.id, emailCampaigns.listId))
      .where(where)
      .orderBy(desc(emailCampaigns.updatedAt))
      .limit(limit)
      .offset(offset),
    db.$count(emailCampaigns, where),
  ]);
  return { rows, total };
}

export async function getMailbox(workspaceId: string, mailboxId: string | null) {
  if (!mailboxId) return null;
  const [mailbox] = await db
    .select({ id: mailboxes.id, email: mailboxes.email, userId: mailboxes.userId, name: mailboxes.displayName, status: mailboxes.status })
    .from(mailboxes)
    .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.workspaceId, workspaceId)))
    .limit(1);
  return mailbox ?? null;
}

/** The mailbox a person can send from. Pausing it stops what comes in, not what goes out. */
export async function getOwnMailbox(workspaceId: string, userId: string) {
  const [mailbox] = await db
    .select({ id: mailboxes.id, email: mailboxes.email, name: mailboxes.displayName, status: mailboxes.status })
    .from(mailboxes)
    .where(
      and(
        eq(mailboxes.workspaceId, workspaceId),
        eq(mailboxes.userId, userId),
        inArray(mailboxes.status, ["active", "paused"]),
      ),
    )
    .orderBy(mailboxes.createdAt)
    .limit(1);
  return mailbox ?? null;
}

/** Who {{sender_name}} is: the From name, or whoever wrote the campaign. */
export async function campaignSenderName(campaign: Campaign): Promise<string | null> {
  if (campaign.fromName) return campaign.fromName;
  if (!campaign.createdBy) return null;
  const [author] = await db.select({ email: authUsers.email }).from(authUsers).where(eq(authUsers.id, campaign.createdBy));
  return author?.email ? displayNameFromEmail(author.email) : null;
}

export type CampaignReview = { list: MailingList | null; counts: AudienceCounts | null; checks: Check[] };

/** The preview text as one person gets it. It is not kept with their email, so it is filled in as the email goes. */
export async function previewTextFor(campaign: Campaign, senderName: string | null, sendId: string): Promise<string | null> {
  if (!campaign.previewText?.includes("{{")) return campaign.previewText;
  const [person] = await db
    .select({ firstName: contacts.firstName, lastName: contacts.lastName, title: contacts.title, company: organizations.name })
    .from(emailSends)
    .innerJoin(contacts, eq(contacts.id, emailSends.contactId))
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .where(eq(emailSends.id, sendId));
  return person ? mergeSubject(campaign.previewText, mergeDataFor(person, senderName)) : null;
}

/** Everything to look at before a campaign goes. `askResend` checks the domain now rather than trusting the last answer. */
export async function reviewCampaign(
  campaign: Campaign,
  viewer: { userId: string | null; isAdmin: boolean },
  { askResend = false } = {},
): Promise<CampaignReview> {
  const { workspaceId } = campaign;
  const list = campaign.listId ? await getList(workspaceId, campaign.listId) : null;
  const source = list ? sourceOf(list) : null;
  const gaps = fieldsWithoutFallback(campaign.subject, campaign.previewText ?? "", campaign.bodyHtml);
  const [counts, missing, settings, sender] = await Promise.all([
    source ? countAudience(workspaceId, source) : null,
    source ? countMissingFields(workspaceId, source, gaps) : {},
    getWorkspaceSettings(workspaceId),
    campaign.transport === "mailbox" ? mailboxSender(campaign, viewer.userId) : resendSender(campaign, askResend),
  ]);
  const checks = campaignChecks({
    campaignId: campaign.id,
    subject: campaign.subject,
    bodyText: htmlToText(campaign.bodyHtml),
    hasPreviewText: Boolean(campaign.previewText?.trim()),
    audience: list && counts ? { listId: list.id, total: counts.total, reachable: counts.reachable } : null,
    unknownFields: unknownMergeFields(campaign.subject, campaign.previewText ?? "", campaign.bodyHtml),
    missing,
    hasCompanyDetails: Boolean(settings.legalName.trim() && settings.registeredAddress.trim()),
    sender,
    isAdmin: viewer.isAdmin,
  });
  return { list, counts, checks };
}

async function resendSender(campaign: Campaign, askResend: boolean) {
  let connection = await getResendConnection(campaign.workspaceId);
  // Ask again if the last answer was no: the domain may have been verified since.
  if (connection && (askResend || !maySendFrom(campaign.fromEmail, connection))) {
    await refreshDomains(campaign.workspaceId);
    connection = await getResendConnection(campaign.workspaceId);
  }
  return {
    via: "resend" as const,
    connected: connection !== null,
    domainOk: connection !== null && campaign.fromEmail !== "" && maySendFrom(campaign.fromEmail, connection),
    fromEmail: campaign.fromEmail,
    reportsBack: connection?.hasWebhook ?? false,
  };
}

async function mailboxSender(campaign: Campaign, userId: string | null) {
  const mailbox = await getMailbox(campaign.workspaceId, campaign.mailboxId);
  return {
    via: "mailbox" as const,
    connected: mailbox?.status === "active" || mailbox?.status === "paused",
    // Checked against the person pressing Send. A schedule was set by the owner already.
    isOwn: userId === null || mailbox?.userId === userId,
    email: mailbox?.email ?? null,
  };
}

// --- Sending ---------------------------------------------------------------

class Refused extends Error {}

/**
 * Queues one email per address and marks the campaign as sending, in one
 * transaction. Whoever changes the status first wins, so two people pressing
 * Send, or a person and the schedule, queue it once.
 */
export async function launchCampaign(args: {
  campaign: Campaign;
  /** Null when the schedule does it. */
  actorId: string | null;
  /** How many people the button said. Refuses if that is no longer true. */
  expected?: number;
}): Promise<{ count: number } | { error: string }> {
  const { campaign, actorId, expected } = args;
  const senderName = await campaignSenderName(campaign);
  const list = campaign.listId ? await getList(campaign.workspaceId, campaign.listId) : null;
  try {
    return await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(emailCampaigns)
        .set({ status: "sending", sentAt: null, updatedAt: new Date() })
        .where(
          and(
            mine(campaign.workspaceId, campaign.id),
            eq(emailCampaigns.status, campaign.status),
            inArray(emailCampaigns.status, ["draft", "scheduled"]),
            unchangedSince(emailCampaigns.updatedAt, campaign.updatedAt.toISOString()),
          ),
        )
        .returning({ id: emailCampaigns.id });
      if (!claimed) throw new Refused("Someone has just sent or changed this campaign. Reload the page to see it as it is now.");

      const recipients = list ? await listRecipients(tx, campaign.workspaceId, sourceOf(list)) : [];
      if (recipients.length === 0) throw new Refused("There is nobody to send this to.");
      if (expected !== undefined && recipients.length !== expected) {
        throw new Refused(`The list has changed: it is now ${people(recipients.length)}. Look again, then press Send.`);
      }

      // Older drafts froze their recipients when they were saved. Only the list counts now.
      await tx.delete(emailSends).where(and(eq(emailSends.campaignId, campaign.id), eq(emailSends.status, "queued")));
      const BATCH = 200;
      for (let i = 0; i < recipients.length; i += BATCH) {
        await tx.insert(emailSends).values(
          recipients.slice(i, i + BATCH).map((person) =>
            buildSendRow({
              workspaceId: campaign.workspaceId,
              kind: "campaign",
              campaignId: campaign.id,
              contactId: person.contactId,
              toEmail: person.email,
              subject: campaign.subject,
              bodyHtml: campaign.bodyHtml,
              merge: mergeDataFor(person, senderName),
              trackOpens: campaign.trackOpens,
              trackClicks: campaign.trackClicks,
              sentBy: actorId ?? campaign.createdBy,
              mailboxId: campaign.transport === "mailbox" ? campaign.mailboxId : null,
            }),
          ),
        );
      }
      await audit(
        {
          workspaceId: campaign.workspaceId,
          actorId,
          via: actorId ? "web" : "job",
          action: "campaign.send",
          entityType: "campaign",
          entityId: campaign.id,
          summary: `Sent "${campaign.name}" to ${people(recipients.length)} on the list "${list?.name}"`,
        },
        tx,
      );
      return { count: recipients.length };
    });
  } catch (error) {
    if (error instanceof Refused) return { error: error.message };
    throw error;
  }
}

/** Checks again, then launches: for the Send button and the schedule alike. */
export async function checkAndLaunch(args: {
  campaign: Campaign;
  actorId: string | null;
  expected?: number;
}): Promise<{ count: number } | { error: string }> {
  const { checks } = await reviewCampaign(args.campaign, { userId: args.actorId, isAdmin: false }, { askResend: true });
  const problem = checks.find((c) => c.level === "stop");
  if (problem) {
    return { error: [problem.title, problem.detail].filter(Boolean).join(". ").replace(/\.?$/, ".") };
  }
  return launchCampaign(args);
}

/** Moves a campaign between statuses. Returns false if it was not in any of the expected ones. */
export async function changeStatus(
  workspaceId: string,
  id: string,
  from: CampaignStatus[],
  to: CampaignStatus,
  extra: Partial<typeof emailCampaigns.$inferInsert> = {},
): Promise<boolean> {
  const rows = await db
    .update(emailCampaigns)
    .set({ status: to, updatedAt: new Date(), ...extra })
    .where(and(mine(workspaceId, id), inArray(emailCampaigns.status, from)))
    .returning({ id: emailCampaigns.id });
  return rows.length > 0;
}

/** Stops for good. What has gone has gone; everything still waiting never will. */
export async function cancelCampaign(workspaceId: string, id: string, actorId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [campaign] = await tx
      .update(emailCampaigns)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(and(mine(workspaceId, id), inArray(emailCampaigns.status, ["sending", "paused"])))
      .returning();
    if (!campaign) return false;
    const stopped = await tx
      .update(emailSends)
      .set({ status: "failed", failureReason: `${NOT_SENT}: the campaign was cancelled` })
      .where(and(eq(emailSends.campaignId, id), readyToSend))
      .returning({ id: emailSends.id });
    await audit(
      {
        workspaceId, actorId, via: "web", action: "campaign.cancel", entityType: "campaign", entityId: id,
        summary: `Cancelled "${campaign.name}" before ${people(stopped.length)} got it`,
      },
      tx,
    );
    return true;
  });
}

/** Failures that may be tried again: Resend's trouble, not ours, and recent enough for it to spot a repeat. */
const canRetry = (campaignId: string) =>
  and(
    eq(emailSends.campaignId, campaignId),
    eq(emailSends.status, "failed"),
    isNotNull(emailSends.contactId),
    isNull(emailSends.sentAt),
    isNull(emailSends.mailboxId),
    sql`${emailSends.failureReason} not like ${`${NOT_SENT}%`}`,
    sql`${emailSends.failureReason} <> ${INTERRUPTED}`,
    sql`${emailSends.claimedAt} > now() - interval '23 hours'`,
  );

export async function countRetryable(campaignId: string): Promise<number> {
  return db.$count(emailSends, canRetry(campaignId));
}

export async function retryFailed(workspaceId: string, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const claimed = await tx
      .update(emailCampaigns)
      .set({ status: "sending", updatedAt: new Date() })
      .where(and(mine(workspaceId, id), eq(emailCampaigns.status, "sent")))
      .returning({ id: emailCampaigns.id });
    if (claimed.length === 0) return false;
    await tx
      .update(emailSends)
      .set({ status: "queued", attempts: 0, claimedAt: null, failureReason: null })
      .where(canRetry(id));
    return true;
  });
}

/** Scheduled campaigns whose time has come. */
export async function dueCampaigns(): Promise<Campaign[]> {
  return db
    .select()
    .from(emailCampaigns)
    .where(and(eq(emailCampaigns.status, "scheduled"), lte(emailCampaigns.scheduledAt, new Date())))
    .orderBy(emailCampaigns.scheduledAt)
    .limit(20);
}

/** Campaigns part-way out. Resend's first: the ones from a mailbox spend their time waiting. */
export async function sendingCampaigns(): Promise<Campaign[]> {
  return db
    .select()
    .from(emailCampaigns)
    .where(eq(emailCampaigns.status, "sending"))
    .orderBy(desc(emailCampaigns.transport), emailCampaigns.updatedAt);
}

/** The next email to go, or null if none is ready or the campaign has been paused or cancelled. */
export async function nextSendId(campaignId: string): Promise<string | null> {
  const [next] = await db
    .select({ id: emailSends.id })
    .from(emailSends)
    .where(
      and(
        eq(emailSends.campaignId, campaignId),
        readyToSend,
        exists(
          db
            .select({ one: sql`1` })
            .from(emailCampaigns)
            .where(and(eq(emailCampaigns.id, campaignId), eq(emailCampaigns.status, "sending"))),
        ),
      ),
    )
    .orderBy(emailSends.attempts, emailSends.id)
    .limit(1);
  return next?.id ?? null;
}

/** "Sent" means nothing is left to send. Until then it is still sending. */
export async function finishIfDone(campaignId: string): Promise<boolean> {
  const rows = await db
    .update(emailCampaigns)
    .set({ status: "sent", sentAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(emailCampaigns.id, campaignId),
        eq(emailCampaigns.status, "sending"),
        notExists(
          db
            .select({ one: sql`1` })
            .from(emailSends)
            .where(and(eq(emailSends.campaignId, campaignId), eq(emailSends.status, "queued"))),
        ),
      ),
    )
    .returning({ id: emailCampaigns.id });
  return rows.length > 0;
}

// --- Figures ---------------------------------------------------------------

const tally = (condition: SQL) => sql<number>`(count(*) filter (where ${condition}))::int`;
const wasSent = sql`${emailSends.sentAt} is not null and ${emailSends.status} <> 'failed'`;

/** The columns that turn a group of email_sends rows into SendCounts. */
export const sendCountColumns = {
  total: sql<number>`count(${emailSends.id})::int`,
  waiting: tally(sql`${emailSends.status} = 'queued'`),
  notSent: tally(sql`${emailSends.status} = 'failed'`),
  sent: tally(wasSent),
  unconfirmed: tally(sql`${unconfirmed}`),
  arrived: tally(
    sql`${wasSent} and ${emailSends.bouncedAt} is null
      and coalesce(${emailSends.deliveredAt}, ${emailSends.openedAt}, ${emailSends.clickedAt}, ${emailSends.repliedAt}) is not null`,
  ),
  opened: tally(sql`${emailSends.openedAt} is not null`),
  clicked: tally(sql`${emailSends.clickedAt} is not null`),
  replied: tally(sql`${emailSends.repliedAt} is not null`),
  bounced: tally(sql`${emailSends.bouncedAt} is not null`),
  optedOut: tally(sql`${emailSends.unsubscribedAt} is not null`),
};

export async function campaignCounts(campaignIds: string[]): Promise<Map<string, SendCounts>> {
  if (campaignIds.length === 0) return new Map();
  const rows = await db
    .select({ campaignId: emailSends.campaignId, ...sendCountColumns })
    .from(emailSends)
    .where(inArray(emailSends.campaignId, campaignIds))
    .groupBy(emailSends.campaignId);
  return new Map(rows.map(({ campaignId, ...counts }) => [campaignId as string, counts]));
}

/** Each link people clicked, most popular first. Mail scanners are left out. */
export async function clickedLinks(campaignId: string) {
  return db
    .select({
      url: sql<string>`${emailEvents.url}`,
      clicks: sql<number>`count(*)::int`,
      people: sql<number>`count(distinct ${emailEvents.sendId})::int`,
    })
    .from(emailEvents)
    .innerJoin(emailSends, eq(emailSends.id, emailEvents.sendId))
    .where(
      and(
        eq(emailSends.campaignId, campaignId),
        eq(emailEvents.type, "click"),
        eq(emailEvents.isMachine, false),
        isNotNull(emailEvents.url),
      ),
    )
    .groupBy(emailEvents.url)
    .orderBy(desc(sql`count(distinct ${emailEvents.sendId})`), emailEvents.url)
    .limit(100);
}

/** Ways to narrow the table of recipients. */
export const RECIPIENT_FILTERS = [
  { value: "opened", label: "Opened it", where: sql`${emailSends.openedAt} is not null` },
  { value: "not_opened", label: "Did not open it", where: sql`${wasSent} and ${emailSends.openedAt} is null and ${emailSends.bouncedAt} is null` },
  { value: "clicked", label: "Clicked a link", where: sql`${emailSends.clickedAt} is not null` },
  { value: "replied", label: "Replied", where: sql`${emailSends.repliedAt} is not null` },
  { value: "bounced", label: "Bounced", where: sql`${emailSends.bouncedAt} is not null` },
  { value: "opted_out", label: "Opted out", where: sql`${emailSends.unsubscribedAt} is not null` },
  { value: "waiting", label: "Waiting to go", where: sql`${emailSends.status} = 'queued'` },
  { value: "not_sent", label: "Not sent", where: sql`${emailSends.status} = 'failed'` },
  { value: "not_confirmed", label: "Not confirmed", where: sql`${unconfirmed}` },
] as const;

export async function campaignRecipients(
  campaignId: string,
  { filter, query = "", limit, offset }: { filter?: string; query?: string; limit: number; offset: number },
) {
  const pattern = `%${query.trim().replace(/[\\%_]/g, "\\$&")}%`;
  const where = and(
    eq(emailSends.campaignId, campaignId),
    RECIPIENT_FILTERS.find((f) => f.value === filter)?.where,
    query.trim()
      ? sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName}, ${emailSends.toEmail}, ${organizations.name}) ilike ${pattern}`
      : undefined,
  );
  const base = () =>
    db
      .select({
        id: emailSends.id,
        contactId: emailSends.contactId,
        toEmail: emailSends.toEmail,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        company: organizations.name,
        status: emailSends.status,
        openCount: emailSends.openCount,
        clickCount: emailSends.clickCount,
        sentAt: emailSends.sentAt,
        repliedAt: emailSends.repliedAt,
        bouncedAt: emailSends.bouncedAt,
        unsubscribedAt: emailSends.unsubscribedAt,
        failureReason: emailSends.failureReason,
        latestAt: sql<string | null>`greatest(${emailSends.lastClickedAt}, ${emailSends.lastOpenedAt}, ${emailSends.repliedAt}, ${emailSends.bouncedAt}, ${emailSends.unsubscribedAt}, ${emailSends.deliveredAt}, ${emailSends.sentAt})`,
      })
      .from(emailSends)
      .leftJoin(contacts, eq(contacts.id, emailSends.contactId))
      .leftJoin(organizations, eq(organizations.id, contacts.organizationId));
  const [rows, [{ total }]] = await Promise.all([
    base().where(where).orderBy(emailSends.toEmail).limit(limit).offset(offset),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(emailSends)
      .leftJoin(contacts, eq(contacts.id, emailSends.contactId))
      .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
      .where(where),
  ]);
  return { rows, total };
}

/** The last thing that got in the way, to explain why a campaign is waiting or paused. */
export async function lastProblem(campaignId: string): Promise<string | null> {
  const [row] = await db
    .select({ reason: emailSends.failureReason })
    .from(emailSends)
    .where(
      and(
        eq(emailSends.campaignId, campaignId),
        or(inArray(emailSends.status, ["queued", "failed"]), unconfirmed),
        isNotNull(emailSends.failureReason),
        sql`${emailSends.failureReason} not like ${`${NOT_SENT}%`}`,
      ),
    )
    .orderBy(desc(emailSends.status), desc(emailSends.claimedAt))
    .limit(1);
  return row?.reason ?? null;
}
