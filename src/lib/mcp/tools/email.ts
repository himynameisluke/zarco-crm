import { z } from "zod";
import { and, asc, desc, eq, exists, gte, or, sql } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { contactName } from "@/lib/crm/names";
import { db } from "@/lib/db";
import { contacts, emailMessages, emailThreads, organizations, type EmailAddress } from "@/lib/db/schema";
import { contains } from "../contains";
import { requireMcpWorkspace, textResult } from "../context";
import { fromOutside, OUTSIDE_TEXT_NOTE } from "../outside-text";

const MAX_MESSAGES = 30;
const MAX_MESSAGE_LENGTH = 8_000;

const addresses = (list: EmailAddress[]) =>
  list.slice(0, 20).map((a) => (a.name ? `${a.name} <${a.email}>` : a.email));

export function registerEmailTools(server: McpServer) {
  server.registerTool(
    "search_email_threads",
    {
      description:
        "Search email conversations with people in the CRM, newest first. Matches the subject, the preview, and the names and addresses of the people in them; every word must match somewhere. Leave query out to list the latest. Returns previews: use get_email_thread to read one. Only mail with known contacts and companies is in the CRM. " +
        OUTSIDE_TEXT_NOTE,
      inputSchema: {
        query: z.string().trim().max(200).optional(),
        contactId: z.string().uuid().optional(),
        organizationId: z.string().uuid().optional(),
        dealId: z.string().uuid().optional(),
        awaitingReply: z
          .boolean()
          .optional()
          .describe("true for conversations where they wrote last and nobody has answered"),
        days: z.number().int().min(1).max(3650).optional().describe("Only those active in the last N days"),
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ query, contactId, organizationId, dealId, awaitingReply, days, limit }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const words = (query ?? "").split(/\s+/).filter(Boolean).slice(0, 8);
      const rows = await db
        .select({
          id: emailThreads.id,
          subject: emailThreads.subject,
          snippet: emailThreads.snippet,
          messageCount: emailThreads.messageCount,
          lastMessageAt: emailThreads.lastMessageAt,
          lastDirection: emailThreads.lastDirection,
          isArchived: sql<boolean>`${emailThreads.archivedAt} is not null`,
          contactId: emailThreads.contactId,
          firstName: contacts.firstName,
          lastName: contacts.lastName,
          contactEmail: contacts.email,
          organizationId: emailThreads.organizationId,
          organizationName: organizations.name,
          dealId: emailThreads.dealId,
        })
        .from(emailThreads)
        .leftJoin(contacts, and(eq(contacts.id, emailThreads.contactId), eq(contacts.workspaceId, workspaceId)))
        .leftJoin(
          organizations,
          and(eq(organizations.id, emailThreads.organizationId), eq(organizations.workspaceId, workspaceId)),
        )
        .where(
          and(
            eq(emailThreads.workspaceId, workspaceId),
            contactId ? eq(emailThreads.contactId, contactId) : undefined,
            organizationId ? eq(emailThreads.organizationId, organizationId) : undefined,
            dealId ? eq(emailThreads.dealId, dealId) : undefined,
            awaitingReply === undefined ? undefined : eq(emailThreads.lastDirection, awaitingReply ? "in" : "out"),
            days ? gte(emailThreads.lastMessageAt, new Date(Date.now() - days * 24 * 60 * 60 * 1000)) : undefined,
            ...words.map((word) =>
              or(
                contains(emailThreads.subject, word),
                contains(emailThreads.snippet, word),
                contains(sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName}, ${contacts.email})`, word),
                contains(organizations.name, word),
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(emailMessages)
                    .where(
                      and(
                        eq(emailMessages.threadId, emailThreads.id),
                        or(
                          contains(sql`concat_ws(' ', ${emailMessages.fromName}, ${emailMessages.fromEmail})`, word),
                          contains(sql`${emailMessages.toRecipients}::text`, word),
                          contains(sql`${emailMessages.ccRecipients}::text`, word),
                        ),
                      ),
                    ),
                ),
              ),
            ),
          ),
        )
        .orderBy(desc(emailThreads.lastMessageAt))
        .limit(limit);

      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        count: rows.length,
        threads: rows.map(({ subject, snippet, lastDirection, firstName, lastName, contactEmail, ...row }) => ({
          ...row,
          contactName: row.contactId ? contactName({ firstName, lastName, email: contactEmail }) : null,
          lastMessageFrom: lastDirection === "in" ? "them" : "us",
          ...fromOutside({ subject, snippet }),
        })),
      });
    },
  );

  server.registerTool(
    "get_email_thread",
    {
      description:
        `Read one email conversation, oldest message first. Long messages are cut at ${MAX_MESSAGE_LENGTH.toLocaleString("en-GB")} characters, and only the latest ${MAX_MESSAGES} messages are returned. Use search_email_threads to find the id. ` +
        OUTSIDE_TEXT_NOTE,
      inputSchema: { id: z.string().uuid().describe("Thread id") },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ id }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const [thread] = await db
        .select({
          id: emailThreads.id,
          subject: emailThreads.subject,
          contactId: emailThreads.contactId,
          organizationId: emailThreads.organizationId,
          dealId: emailThreads.dealId,
          messageCount: emailThreads.messageCount,
        })
        .from(emailThreads)
        .where(and(eq(emailThreads.id, id), eq(emailThreads.workspaceId, workspaceId)));
      if (!thread) return textResult({ error: "not_found", id });

      const latest = db
        .select({ id: emailMessages.id })
        .from(emailMessages)
        .where(and(eq(emailMessages.threadId, id), eq(emailMessages.workspaceId, workspaceId)))
        .orderBy(desc(emailMessages.sentAt))
        .limit(MAX_MESSAGES)
        .as("latest");
      const messages = await db
        .select({
          sentAt: emailMessages.sentAt,
          direction: emailMessages.direction,
          fromEmail: emailMessages.fromEmail,
          fromName: emailMessages.fromName,
          to: emailMessages.toRecipients,
          cc: emailMessages.ccRecipients,
          hasAttachments: emailMessages.hasAttachments,
          // As text: HTML is long, and can hide words from a person that an assistant would read.
          bodyText: emailMessages.bodyText,
          snippet: emailMessages.snippet,
        })
        .from(emailMessages)
        .innerJoin(latest, eq(latest.id, emailMessages.id))
        .orderBy(asc(emailMessages.sentAt));

      const { subject, ...rest } = thread;
      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        thread: { ...rest, ...fromOutside({ subject }) },
        messages: messages.map(({ direction, fromEmail, fromName, to, cc, bodyText, snippet, ...m }) => {
          const text = bodyText ?? snippet;
          const from = addresses([{ email: fromEmail, name: fromName }])[0];
          return {
            ...m,
            to: addresses(to),
            cc: addresses(cc),
            // A reply of ours quotes what it answers, so it can hold their words too.
            sentBy: direction === "in" ? "them" : "us",
            ...fromOutside({ from, text }, MAX_MESSAGE_LENGTH),
          };
        }),
      });
    },
  );
}
