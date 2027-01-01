import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import {
  authUsers,
  contacts,
  deals,
  organizations,
  workspaces,
} from "./schema";

// Tables behind email, marketing, licensing, finance, enrichment and the team.
// The core records (contacts, organisations, deals, …) are in schema.ts, which
// re-exports this file. Every table carries workspaceId and every query must
// filter on it: the app connects as the Postgres role, so RLS does not help.
//
// Status-like columns are text with a TypeScript type rather than pg enums, so
// adding a value is a code change and not a migration.

const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();
const updatedAt = () => at("updated_at").notNull().defaultNow();
const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" });
const userRef = (name: string) =>
  uuid(name).references(() => authUsers.id, { onDelete: "set null" });

// =============================================================================
// Team
// =============================================================================

// Accounts are invite-only. The link carries a random token; only its SHA-256
// hash is stored. Whoever opens the link signs up (or in) and joins.
export const workspaceInvites = pgTable(
  "workspace_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    email: text("email").notNull(),
    role: text("role").$type<"owner" | "admin" | "member">().notNull().default("member"),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: userRef("invited_by"),
    expiresAt: at("expires_at").notNull(),
    acceptedAt: at("accepted_at"),
    acceptedBy: userRef("accepted_by"),
    revokedAt: at("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("workspace_invites_workspace_idx").on(t.workspaceId)],
);

/**
 * What was deleted, sent, or changed about access, by whom, and through what.
 * Rows are only ever added. `before` holds the record as it was, which is what
 * makes a wrong delete recoverable.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    actorId: userRef("actor_id"),
    via: text("via").$type<"web" | "mcp" | "job">().notNull(),
    /** The MCP client's name, when via is "mcp". */
    clientName: text("client_name"),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: uuid("entity_id"),
    summary: text("summary").notNull(),
    before: jsonb("before").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_workspace_idx").on(t.workspaceId, t.createdAt)],
);

export type NotificationKind =
  | "email_opened"
  | "email_clicked"
  | "email_replied"
  | "email_bounced"
  | "deal_assigned"
  | "deal_won"
  | "task_assigned"
  | "task_due"
  | "quote_viewed"
  | "quote_decided"
  | "invoice_overdue"
  | "invoice_paid"
  | "licence_alert"
  | "renewal_due"
  | "sync_problem"
  | "other";

// One row per person per notification. userId is who sees it.
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    kind: text("kind").$type<NotificationKind>().notNull(),
    title: text("title").notNull(),
    body: text("body"),
    // In-app path the notification opens.
    href: text("href"),
    // Stops the same event notifying twice ("invoice-overdue:<id>").
    dedupeKey: text("dedupe_key"),
    readAt: at("read_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user_idx").on(t.workspaceId, t.userId, t.createdAt),
    uniqueIndex("notifications_dedupe_idx").on(t.workspaceId, t.userId, t.dedupeKey),
  ],
);

// =============================================================================
// Integrations and background jobs
// =============================================================================

export type IntegrationProvider =
  | "microsoft" // Entra app used for Outlook mail and calendar
  | "resend" // bulk email
  | "licensing" // Zarco control plane (licences, usage, invoices)
  | "companies_house";

// One connection per provider per workspace. `config` holds what is safe to
// show on a settings page; secrets are AES-256-GCM encrypted in `secretEnc`
// (src/lib/crypto/secrets.ts) and are never sent to the browser.
export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    provider: text("provider").$type<IntegrationProvider>().notNull(),
    config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
    secretEnc: text("secret_enc"),
    status: text("status").$type<"connected" | "error" | "disabled">().notNull().default("connected"),
    lastError: text("last_error"),
    lastSyncedAt: at("last_synced_at"),
    syncState: jsonb("sync_state").$type<Record<string, unknown>>().notNull().default({}),
    createdBy: userRef("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("integrations_workspace_provider_idx").on(t.workspaceId, t.provider)],
);

// One row per background job: when it last ran and who holds the lock.
export const jobRuns = pgTable("job_runs", {
  name: text("name").primaryKey(),
  lockedUntil: at("locked_until"),
  lastStartedAt: at("last_started_at"),
  lastFinishedAt: at("last_finished_at"),
  lastStatus: text("last_status").$type<"ok" | "failed">(),
  lastError: text("last_error"),
  lastResult: jsonb("last_result").$type<Record<string, unknown>>(),
});

// Fixed-window counters for public endpoints (src/lib/rate-limit.ts).
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  resetAt: at("reset_at").notNull(),
});

// =============================================================================
// Email: connected mailboxes, synced conversations, tracking
// =============================================================================

// A person's own Microsoft 365 mailbox. Tokens are encrypted like integrations.
export const mailboxes = pgTable(
  "mailboxes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    provider: text("provider").$type<"microsoft">().notNull().default("microsoft"),
    email: text("email").notNull(),
    displayName: text("display_name"),
    tokensEnc: text("tokens_enc").notNull(),
    tokenExpiresAt: at("token_expires_at").notNull(),
    scopes: text("scopes").notNull().default(""),
    // 'disconnected' has no tokens left. It stays so that its mail can.
    status: text("status")
      .$type<"active" | "needs_reconnect" | "paused" | "disconnected">()
      .notNull()
      .default("active"),
    signatureHtml: text("signature_html"),
    syncCalendar: boolean("sync_calendar").notNull().default(true),
    // Addresses and domains its owner keeps out of the CRM (src/lib/email/private.ts). For their eyes only.
    privateAddresses: text("private_addresses").array().notNull().default([]),
    // Where the sync has got to, and the next meetings (src/lib/email/sync-state.ts).
    syncState: jsonb("sync_state").$type<Record<string, unknown>>().notNull().default({}),
    lastSyncedAt: at("last_synced_at"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("mailboxes_workspace_email_idx").on(t.workspaceId, t.email),
    index("mailboxes_user_idx").on(t.userId),
  ],
);

// A conversation with someone in the CRM. Mail with people who are not in the
// CRM is never stored: it only produces a suggested contact.
export const emailThreads = pgTable(
  "email_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    mailboxId: uuid("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    providerThreadId: text("provider_thread_id").notNull(),
    subject: text("subject"),
    snippet: text("snippet"),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "set null",
    }),
    dealId: uuid("deal_id").references(() => deals.id, { onDelete: "set null" }),
    messageCount: integer("message_count").notNull().default(0),
    lastMessageAt: at("last_message_at").notNull(),
    // Who spoke last. 'in' with no reply from us means it is waiting on us.
    lastDirection: text("last_direction").$type<"in" | "out">().notNull(),
    isUnread: boolean("is_unread").notNull().default(false),
    archivedAt: at("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("email_threads_provider_idx").on(t.mailboxId, t.providerThreadId),
    index("email_threads_workspace_idx").on(t.workspaceId, t.lastMessageAt),
    index("email_threads_contact_idx").on(t.contactId),
    index("email_threads_org_idx").on(t.organizationId),
    index("email_threads_deal_idx").on(t.dealId),
  ],
);

export type EmailAddress = { email: string; name?: string | null };

/**
 * Everything in a message that the inbox search looks through: who it is from
 * and to, and what it says. The index below holds this exact expression, so a
 * query has to use this too or it reads every message.
 */
export const mailText = (m: Record<"fromName" | "fromEmail" | "toRecipients" | "ccRecipients" | "bodyText", AnyPgColumn>) =>
  sql`(coalesce(${m.fromName}, '') || ' ' || ${m.fromEmail} || ' ' || jsonb_path_query_array(${m.toRecipients} || ${m.ccRecipients}, '$[*].*')::text || ' ' || coalesce(${m.bodyText}, ''))`;

export const emailMessages = pgTable(
  "email_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    mailboxId: uuid("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => emailThreads.id, { onDelete: "cascade" }),
    providerMessageId: text("provider_message_id").notNull(),
    internetMessageId: text("internet_message_id"),
    direction: text("direction").$type<"in" | "out">().notNull(),
    fromEmail: text("from_email").notNull(),
    fromName: text("from_name"),
    toRecipients: jsonb("to_recipients").$type<EmailAddress[]>().notNull().default([]),
    ccRecipients: jsonb("cc_recipients").$type<EmailAddress[]>().notNull().default([]),
    subject: text("subject"),
    snippet: text("snippet"),
    bodyText: text("body_text"),
    // As received. Sanitise before showing (src/lib/email/sanitize.ts).
    bodyHtml: text("body_html"),
    hasAttachments: boolean("has_attachments").notNull().default(false),
    isRead: boolean("is_read").notNull().default(true),
    sentAt: at("sent_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("email_messages_provider_idx").on(t.mailboxId, t.providerMessageId),
    index("email_messages_thread_idx").on(t.threadId, t.sentAt),
    index("email_messages_workspace_idx").on(t.workspaceId, t.sentAt),
    index("email_messages_internet_idx").on(t.internetMessageId),
    // Finds any three letters or more, and so an address too.
    index("email_messages_text_idx").using("gin", sql`${mailText(t)} gin_trgm_ops`),
  ],
);

// People who email us (or we email) that the CRM does not know yet. Each
// mailbox has its own, and only its owner is shown them.
export const suggestedContacts = pgTable(
  "suggested_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    mailboxId: uuid("mailbox_id").references(() => mailboxes.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name"),
    messageCount: integer("message_count").notNull().default(1),
    lastSubject: text("last_subject"),
    lastSeenAt: at("last_seen_at").notNull(),
    status: text("status").$type<"pending" | "added" | "ignored">().notNull().default("pending"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("suggested_contacts_email_idx").on(t.mailboxId, t.email),
    index("suggested_contacts_status_idx").on(t.workspaceId, t.status, t.lastSeenAt),
  ],
);

// Every open, click, bounce and so on. email_sends keeps the running totals.
export const emailEvents = pgTable(
  "email_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    // email_sends.id. Declared without .references() to avoid a type cycle;
    // the migration adds the foreign key.
    sendId: uuid("send_id").notNull(),
    type: text("type")
      .$type<
        "open" | "click" | "delivered" | "bounced" | "complained" | "unsubscribed" | "replied"
      >()
      .notNull(),
    url: text("url"),
    userAgent: text("user_agent"),
    // Opened by a mail scanner or privacy proxy, not necessarily a person.
    isMachine: boolean("is_machine").notNull().default(false),
    // Provider's event id, so a redelivered webhook is counted once.
    externalId: text("external_id"),
    occurredAt: at("occurred_at").notNull().defaultNow(),
  },
  (t) => [
    index("email_events_send_idx").on(t.sendId, t.occurredAt),
    index("email_events_workspace_idx").on(t.workspaceId, t.occurredAt),
    uniqueIndex("email_events_external_idx").on(t.externalId),
  ],
);

export const emailTemplates = pgTable(
  "email_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    subject: text("subject").notNull().default(""),
    bodyHtml: text("body_html").notNull().default(""),
    createdBy: userRef("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("email_templates_workspace_idx").on(t.workspaceId)],
);

// =============================================================================
// Marketing: lists, opt-outs, sequences
// =============================================================================

// 'static' lists hold members by hand or import; 'dynamic' lists are a saved
// filter over contacts, worked out when they are used.
export const mailingLists = pgTable(
  "mailing_lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    description: text("description"),
    kind: text("kind").$type<"static" | "dynamic">().notNull().default("static"),
    // Shape: src/lib/marketing/filters.ts.
    filters: jsonb("filters").$type<Record<string, unknown>>().notNull().default({}),
    createdBy: userRef("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("mailing_lists_workspace_idx").on(t.workspaceId)],
);

export const mailingListMembers = pgTable(
  "mailing_list_members",
  {
    workspaceId: workspaceId(),
    listId: uuid("list_id")
      .notNull()
      .references(() => mailingLists.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    addedBy: userRef("added_by"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.listId, t.contactId] }),
    index("mailing_list_members_contact_idx").on(t.contactId),
  ],
);

// Addresses we must not market to. Keyed on the address, not the contact, so
// deleting and re-adding a contact can never lose an opt-out.
export const suppressions = pgTable(
  "suppressions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    // Always stored lower-case.
    email: text("email").notNull(),
    reason: text("reason")
      .$type<"unsubscribed" | "bounced" | "complained" | "manual">()
      .notNull(),
    detail: text("detail"),
    createdBy: userRef("created_by"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("suppressions_email_idx").on(t.workspaceId, t.email)],
);

export const sequences = pgTable(
  "sequences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    description: text("description"),
    status: text("status").$type<"draft" | "active" | "paused">().notNull().default("draft"),
    createdBy: userRef("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("sequences_workspace_idx").on(t.workspaceId)],
);

export const sequenceSteps = pgTable(
  "sequence_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sequenceId: uuid("sequence_id")
      .notNull()
      .references(() => sequences.id, { onDelete: "cascade" }),
    // 0-based order within the sequence.
    position: integer("position").notNull(),
    kind: text("kind").$type<"email" | "task">().notNull().default("email"),
    // Working days to wait after the previous step (or after enrolment).
    delayDays: integer("delay_days").notNull().default(0),
    subject: text("subject"),
    bodyHtml: text("body_html"),
    taskTitle: text("task_title"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("sequence_steps_sequence_idx").on(t.sequenceId, t.position)],
);

export const sequenceEnrollments = pgTable(
  "sequence_enrollments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sequenceId: uuid("sequence_id")
      .notNull()
      .references(() => sequences.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    dealId: uuid("deal_id").references(() => deals.id, { onDelete: "set null" }),
    // Steps go out from this mailbox, so replies land where a person reads them.
    mailboxId: uuid("mailbox_id").references(() => mailboxes.id, { onDelete: "set null" }),
    enrolledBy: userRef("enrolled_by"),
    status: text("status")
      .$type<"active" | "replied" | "completed" | "stopped" | "failed">()
      .notNull()
      .default("active"),
    stoppedReason: text("stopped_reason"),
    nextStep: integer("next_step").notNull().default(0),
    nextRunAt: at("next_run_at"),
    createdAt: createdAt(),
    finishedAt: at("finished_at"),
  },
  (t) => [
    index("sequence_enrollments_due_idx").on(t.status, t.nextRunAt),
    index("sequence_enrollments_contact_idx").on(t.contactId),
    // Someone can go through a sequence again, but not twice at once.
    uniqueIndex("sequence_enrollments_active_idx")
      .on(t.sequenceId, t.contactId)
      .where(sql`${t.status} = 'active'`),
  ],
);

// =============================================================================
// Licensing and finance
// =============================================================================

// Copies of what the licensing portal (zarco-control-plane) holds, refreshed by
// the sync job. The CRM never writes back to the portal.
export type LicenceProduct = {
  product: string;
  metric: string;
  limit: number;
  used: number;
  state: "ok" | "warning" | "grace" | "exceeded";
  trialEndsAt: string | null;
  blocked: boolean;
};

export type LicenceSubscription = {
  plan: string;
  status: string;
  interval: "monthly" | "annual";
  pricePence: number;
  periodStart: string;
  periodEnd: string;
};

export type LicenceDeployment = {
  product: string;
  name: string;
  url: string;
  topology: string;
  status: string;
  lastHeartbeatAt: string | null;
};

export const licenceAccounts = pgTable(
  "licence_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    externalId: text("external_id").notNull(),
    // Which CRM company this is. Matched by domain, then confirmed or changed
    // by hand; linkedBy is null for an automatic match.
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "set null",
    }),
    linkedBy: userRef("linked_by"),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    accountType: text("account_type").$type<"direct" | "msp">().notNull().default("direct"),
    parentExternalId: text("parent_external_id"),
    status: text("status")
      .$type<"active" | "trial" | "suspended" | "offboarded">()
      .notNull(),
    statusReason: text("status_reason"),
    billingEmail: text("billing_email"),
    billingContactName: text("billing_contact_name"),
    region: text("region"),
    products: jsonb("products").$type<LicenceProduct[]>().notNull().default([]),
    subscriptions: jsonb("subscriptions").$type<LicenceSubscription[]>().notNull().default([]),
    deployments: jsonb("deployments").$type<LicenceDeployment[]>().notNull().default([]),
    userCount: integer("user_count").notNull().default(0),
    lastUserSeenAt: at("last_user_seen_at"),
    // Worst state across products, and annualised price of live subscriptions.
    usageState: text("usage_state")
      .$type<"ok" | "warning" | "grace" | "exceeded">()
      .notNull()
      .default("ok"),
    arrPence: bigint("arr_pence", { mode: "number" }).notNull().default(0),
    renewsAt: at("renews_at"),
    externalCreatedAt: at("external_created_at"),
    // Set when the portal stops returning the account.
    removedAt: at("removed_at"),
    syncedAt: at("synced_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("licence_accounts_external_idx").on(t.workspaceId, t.externalId),
    index("licence_accounts_org_idx").on(t.organizationId),
  ],
);

export const licenceAlerts = pgTable(
  "licence_alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    externalId: text("external_id").notNull(),
    licenceAccountId: uuid("licence_account_id").references(() => licenceAccounts.id, {
      onDelete: "cascade",
    }),
    severity: text("severity").$type<"info" | "warning" | "critical">().notNull(),
    category: text("category").notNull(),
    title: text("title").notNull(),
    detail: text("detail"),
    acknowledgedAt: at("acknowledged_at"),
    raisedAt: at("raised_at").notNull(),
    syncedAt: at("synced_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("licence_alerts_external_idx").on(t.workspaceId, t.externalId),
    index("licence_alerts_account_idx").on(t.licenceAccountId),
  ],
);

export type InvoiceLine = {
  description: string;
  quantity: number;
  unitPricePence: number;
  totalPence: number;
};

export type InvoicePayment = {
  amountPence: number;
  method: string;
  reference: string | null;
  receivedAt: string;
};

// Invoices from every finance source in one shape. Today that is the licensing
// portal; an accounting package becomes another `source` (src/lib/finance).
export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    source: text("source").$type<"licensing" | "xero" | "stripe">().notNull(),
    externalId: text("external_id").notNull(),
    number: text("number").notNull(),
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "set null",
    }),
    licenceAccountId: uuid("licence_account_id").references(() => licenceAccounts.id, {
      onDelete: "set null",
    }),
    customerName: text("customer_name").notNull(),
    status: text("status")
      .$type<"draft" | "issued" | "partially_paid" | "paid" | "overdue" | "void">()
      .notNull(),
    currency: text("currency").notNull().default("GBP"),
    issueDate: date("issue_date").notNull(),
    dueDate: date("due_date").notNull(),
    subtotalPence: bigint("subtotal_pence", { mode: "number" }).notNull().default(0),
    vatPence: bigint("vat_pence", { mode: "number" }).notNull().default(0),
    totalPence: bigint("total_pence", { mode: "number" }).notNull().default(0),
    paidPence: bigint("paid_pence", { mode: "number" }).notNull().default(0),
    paidAt: at("paid_at"),
    poNumber: text("po_number"),
    lines: jsonb("lines").$type<InvoiceLine[]>().notNull().default([]),
    payments: jsonb("payments").$type<InvoicePayment[]>().notNull().default([]),
    // Where to open the invoice in the system it came from.
    externalUrl: text("external_url"),
    syncedAt: at("synced_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("invoices_external_idx").on(t.workspaceId, t.source, t.externalId),
    index("invoices_org_idx").on(t.organizationId),
    index("invoices_workspace_due_idx").on(t.workspaceId, t.status, t.dueDate),
  ],
);

// =============================================================================
// Working with records
// =============================================================================

// Everyone at the customer who matters to a deal, beyond its main contact.
export const dealContacts = pgTable(
  "deal_contacts",
  {
    workspaceId: workspaceId(),
    dealId: uuid("deal_id")
      .notNull()
      .references(() => deals.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    role: text("role"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.dealId, t.contactId] }),
    index("deal_contacts_contact_idx").on(t.contactId),
  ],
);

// A named set of list filters. userId null means the whole team sees it.
export const savedViews = pgTable(
  "saved_views",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    // Who made it. Null where that was never recorded, or they have left.
    userId: uuid("user_id").references(() => authUsers.id, { onDelete: "set null" }),
    /** Everyone in the team sees it. Otherwise only its maker does. */
    shared: boolean("shared").notNull().default(false),
    entity: text("entity").$type<"contacts" | "organizations" | "deals">().notNull(),
    name: text("name").notNull(),
    // The list page's query string, without the leading "?".
    query: text("query").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("saved_views_workspace_idx").on(t.workspaceId, t.entity)],
);

// Extra fields a workspace adds to its records. Values are in each record's
// `custom` column under `key`.
export const customFields = pgTable(
  "custom_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    entity: text("entity").$type<"contact" | "organization" | "deal">().notNull(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    type: text("type").$type<"text" | "number" | "date" | "select" | "checkbox">().notNull(),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("custom_fields_key_idx").on(t.workspaceId, t.entity, t.key)],
);
