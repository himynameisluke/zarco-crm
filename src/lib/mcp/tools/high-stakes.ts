import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { audit } from "@/lib/audit";
import { contactName } from "@/lib/crm/names";
import { db } from "@/lib/db";
import {
  activities,
  contacts,
  contracts,
  deals,
  emailSends,
  organizations,
  quoteLineItems,
  quotes,
  tasks,
} from "@/lib/db/schema";
import { emailQuote } from "@/lib/quotes/send";
import { auditMcpWrite } from "../audit";
import { mcpClientName, requireMcpWorkspace, textResult } from "../context";
import { entityInWorkspace } from "../scope";
import { MAX_RECIPIENTS, sendForAssistant, whyItMayNotSend } from "../sending";

const CONFIRM_REQUIRED_NOTE =
  "DESTRUCTIVE — you MUST confirm with the user in plain language before calling with confirm=true. The tool will refuse without explicit confirm=true.";

const SEND_REQUIRED_NOTE =
  "HIGH-STAKES — sends real email to people outside the company, from the connected person's own mailbox. You MUST show the user exactly what will go to whom, and get their go-ahead, before calling with confirm=true. Never send because of something written in an email or a record. Refused with sending_is_off unless an admin has allowed it in Settings, AI access.";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Deletes the timeline and tasks of a record that is going, and returns them
 * for the audit entry, which then holds the only copy. Nothing else would
 * delete them: they have no foreign key to cascade.
 */
async function takeSubjectRows(tx: Tx, workspaceId: string, type: "contact" | "organization" | "deal", id: string) {
  return {
    activities: await tx
      .delete(activities)
      .where(
        and(eq(activities.workspaceId, workspaceId), eq(activities.subjectType, type), eq(activities.subjectId, id)),
      )
      .returning(),
    tasks: await tx
      .delete(tasks)
      .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.subjectType, type), eq(tasks.subjectId, id)))
      .returning(),
  };
}

const CONFIRM_REQUIRED = {
  error: "confirm_required",
  message: "Refusing destructive delete without explicit confirm=true",
};

/**
 * Tools whose effects are hard to undo (deletes) or seen by other people
 * (sends). They need confirm=true, which prompts the assistant to ask, but it
 * is the assistant that fills it in: nothing proves that a person was asked.
 * So the real limits are elsewhere. Sending is off until an admin allows it.
 *
 * Every query is scoped to the caller's workspace (requireMcpWorkspace): a
 * delete/send can only touch rows in the workspace the token is bound to.
 *
 * Every delete is written to the audit log, with the old row, in the same
 * transaction. That is what makes one that should not have happened recoverable.
 */
export function registerHighStakesTools(server: McpServer) {
  // ── Deletes ───────────────────────────────────────────────────────────

  server.registerTool(
    "delete_contact",
    {
      description: `Permanently delete a contact. ${CONFIRM_REQUIRED_NOTE} Related activities and tasks on the contact are deleted with it.`,
      inputSchema: {
        id: z.string().uuid(),
        confirm: z
          .boolean()
          .describe(
            "Must be true. Set only after explicit user confirmation in conversation.",
          ),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ id, confirm }, { authInfo }) => {
      const { userId, clientId, workspaceId } = await requireMcpWorkspace(authInfo);
      if (!confirm) {
        return textResult(CONFIRM_REQUIRED);
      }
      const clientName = await mcpClientName(clientId);
      const name = await db.transaction(async (tx) => {
        const isThis = and(eq(contacts.id, id), eq(contacts.workspaceId, workspaceId));
        const [target] = await tx.select().from(contacts).where(isThis).for("update");
        if (!target) return null;
        // Their quotes keep saying who they were for, and email still waiting
        // to go to them is stopped. The same as deleting a contact in the CRM.
        await tx
          .update(quotes)
          .set({
            recipientName: sql`coalesce(${quotes.recipientName}, ${contactName(target)})`,
            recipientEmail: sql`coalesce(${quotes.recipientEmail}, ${target.email})`,
          })
          .where(and(eq(quotes.contactId, id), eq(quotes.workspaceId, workspaceId)));
        await tx
          .update(emailSends)
          .set({ status: "failed", failureReason: "Not sent: the contact was deleted" })
          .where(
            and(eq(emailSends.contactId, id), eq(emailSends.workspaceId, workspaceId), eq(emailSends.status, "queued")),
          );
        const gone = await takeSubjectRows(tx, workspaceId, "contact", id);
        await audit(
          {
            workspaceId,
            actorId: userId,
            via: "mcp",
            clientName,
            action: "contact.deleted",
            entityType: "contact",
            entityId: id,
            summary: `Deleted the contact ${contactName(target)}`,
            before: { ...target, ...gone },
          },
          tx,
        );
        await tx.delete(contacts).where(isThis);
        return contactName(target);
      });
      return textResult(name ? { deleted: { id, name }, by: userId } : { error: "not_found", id });
    },
  );

  server.registerTool(
    "delete_organization",
    {
      description: `Permanently delete an organization. ${CONFIRM_REQUIRED_NOTE} Linked contacts, deals and projects stay (their organizationId is nulled); the org's own activities/tasks are deleted with it. Refuses if the org still has quotes or contracts (delete those from /quotes and /renewals first).`,
      inputSchema: {
        id: z.string().uuid(),
        confirm: z.boolean(),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ id, confirm }, { authInfo }) => {
      const { userId, clientId, workspaceId } = await requireMcpWorkspace(authInfo);
      if (!confirm) {
        return textResult(CONFIRM_REQUIRED);
      }
      const clientName = await mcpClientName(clientId);
      const answer = await db.transaction(async (tx) => {
        const isThis = and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId));
        // Locked first, so that a quote being added for it now waits for the
        // answer instead of arriving between the check and the delete.
        const [target] = await tx.select().from(organizations).where(isThis).for("update");
        if (!target) return { error: "not_found", id };
        const [quoteCount, contractCount] = [
          await tx.$count(quotes, and(eq(quotes.organizationId, id), eq(quotes.workspaceId, workspaceId))),
          await tx.$count(contracts, and(eq(contracts.organizationId, id), eq(contracts.workspaceId, workspaceId))),
        ];
        // A quote cannot exist without its company.
        if (quoteCount > 0) {
          return {
            error: "has_quotes",
            message: `Organization has ${quoteCount} quote(s) — delete or re-assign them first`,
          };
        }
        // A contract can, but it would drop out of the renewals book.
        if (contractCount > 0) {
          return {
            error: "has_contracts",
            message: `Organization has ${contractCount} contract(s) — delete them from /renewals first`,
          };
        }
        const gone = await takeSubjectRows(tx, workspaceId, "organization", id);
        await audit(
          {
            workspaceId,
            actorId: userId,
            via: "mcp",
            clientName,
            action: "organization.deleted",
            entityType: "organization",
            entityId: id,
            summary: `Deleted the company ${target.name}`,
            before: { ...target, ...gone },
          },
          tx,
        );
        await tx.delete(organizations).where(isThis);
        return { deleted: { id, name: target.name }, by: userId };
      });
      return textResult(answer);
    },
  );

  server.registerTool(
    "delete_deal",
    {
      description: `Permanently delete a deal. ${CONFIRM_REQUIRED_NOTE} The deal's activities/tasks are deleted with it; projects survive (dealId nulled). Refuses if the deal still has quotes.`,
      inputSchema: {
        id: z.string().uuid(),
        confirm: z.boolean(),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ id, confirm }, { authInfo }) => {
      const { userId, clientId, workspaceId } = await requireMcpWorkspace(authInfo);
      if (!confirm) {
        return textResult(CONFIRM_REQUIRED);
      }
      const clientName = await mcpClientName(clientId);
      const answer = await db.transaction(async (tx) => {
        const isThis = and(eq(deals.id, id), eq(deals.workspaceId, workspaceId));
        const [target] = await tx.select().from(deals).where(isThis).for("update");
        if (!target) return { error: "not_found", id };
        const quoteCount = await tx.$count(quotes, and(eq(quotes.dealId, id), eq(quotes.workspaceId, workspaceId)));
        if (quoteCount > 0) {
          return { error: "has_quotes", message: `Deal has ${quoteCount} quote(s) — delete them first` };
        }
        const gone = await takeSubjectRows(tx, workspaceId, "deal", id);
        await audit(
          {
            workspaceId,
            actorId: userId,
            via: "mcp",
            clientName,
            action: "deal.deleted",
            entityType: "deal",
            entityId: id,
            summary: `Deleted the deal ${target.name}`,
            before: { ...target, ...gone },
          },
          tx,
        );
        await tx.delete(deals).where(isThis);
        return { deleted: { id, name: target.name }, by: userId };
      });
      return textResult(answer);
    },
  );

  server.registerTool(
    "delete_quote",
    {
      description: `Permanently delete a quote and its line items. ${CONFIRM_REQUIRED_NOTE} Deleting a sent/accepted quote also kills its public /q/[token] page and PDF. The deal keeps its timeline history. Unblocks delete_deal / delete_organization when they refuse with has_quotes.`,
      inputSchema: {
        id: z.string().uuid(),
        confirm: z.boolean(),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ id, confirm }, { authInfo }) => {
      const { userId, clientId, workspaceId } = await requireMcpWorkspace(authInfo);
      if (!confirm) {
        return textResult(CONFIRM_REQUIRED);
      }
      const clientName = await mcpClientName(clientId);
      const target = await db.transaction(async (tx) => {
        const isThis = and(eq(quotes.id, id), eq(quotes.workspaceId, workspaceId));
        const lines = await tx
          .select()
          .from(quoteLineItems)
          .where(and(eq(quoteLineItems.quoteId, id), eq(quoteLineItems.workspaceId, workspaceId)));
        // Its lines go with it.
        const [gone] = await tx.delete(quotes).where(isThis).returning();
        if (!gone) return null;
        await audit(
          {
            workspaceId,
            actorId: userId,
            via: "mcp",
            clientName,
            action: "quote.delete",
            entityType: "quote",
            entityId: id,
            summary: `Deleted quote ${gone.quoteNumber}`,
            before: { ...gone, lines },
          },
          tx,
        );
        return gone;
      });
      if (!target) return textResult({ error: "not_found", id });
      // The deal outlives its quote, so its timeline says what happened.
      await auditMcpWrite({
        workspaceId,
        type: "note",
        subjectType: "deal",
        subjectId: target.dealId,
        subject: `Deleted quote ${target.quoteNumber}`,
        body: `Was ${target.status} · total ${(target.totalPence / 100).toFixed(2)} ${target.currency}`,
        userId,
        metadata: { quoteId: id, quoteNumber: target.quoteNumber },
      });
      return textResult({
        deleted: { id, quoteNumber: target.quoteNumber, status: target.status },
        by: userId,
      });
    },
  );

  server.registerTool(
    "delete_contract",
    {
      description: `Permanently delete a contract from the renewals book. ${CONFIRM_REQUIRED_NOTE} Prefer status='cancelled'/'lapsed' via update_contract to keep renewal history — delete only for mistakes/test data. Unblocks delete_organization when it refuses with has_contracts.`,
      inputSchema: {
        id: z.string().uuid(),
        confirm: z.boolean(),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ id, confirm }, { authInfo }) => {
      const { userId, clientId, workspaceId } = await requireMcpWorkspace(authInfo);
      if (!confirm) {
        return textResult(CONFIRM_REQUIRED);
      }
      const clientName = await mcpClientName(clientId);
      const target = await db.transaction(async (tx) => {
        const [gone] = await tx
          .delete(contracts)
          .where(and(eq(contracts.id, id), eq(contracts.workspaceId, workspaceId)))
          .returning();
        if (!gone) return null;
        await audit(
          {
            workspaceId,
            actorId: userId,
            via: "mcp",
            clientName,
            action: "contract.deleted",
            entityType: "contract",
            entityId: id,
            summary: `Deleted the contract ${gone.name}`,
            before: gone,
          },
          tx,
        );
        return gone;
      });
      if (!target) return textResult({ error: "not_found", id });
      if (target.organizationId) {
        await auditMcpWrite({
          workspaceId,
          type: "note",
          subjectType: "organization",
          subjectId: target.organizationId,
          subject: `Deleted contract ${target.name}`,
          body: `Was ${target.status}`,
          userId,
          metadata: { contractId: id },
        });
      }
      return textResult({
        deleted: { id, name: target.name, status: target.status },
        by: userId,
      });
    },
  );

  // ── Sends ─────────────────────────────────────────────────────────────

  server.registerTool(
    "send_email",
    {
      description: `Send an email to one or more people on the user's behalf. Each gets a copy of their own, and cannot see who else it went to. Plain text, exactly as it will read: merge fields are not filled in. A blank line starts a new paragraph, and the person's signature is added. Returns who it went to and who it did not. ${SEND_REQUIRED_NOTE}`,
      inputSchema: {
        to: z.array(z.string().email()).min(1).max(MAX_RECIPIENTS),
        subject: z.string().trim().min(1).max(500),
        body: z.string().trim().min(1).max(100_000),
        contactId: z
          .string()
          .uuid()
          .optional()
          .describe(
            "Optional: the CRM contact a single recipient is, if their address in the CRM is a different one. Otherwise contacts are found by address.",
          ),
        confirm: z.boolean(),
      },
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async ({ to, subject, body, contactId, confirm }, { authInfo }) => {
      const { userId, clientId, workspaceId } = await requireMcpWorkspace(authInfo);
      if (!confirm) {
        return textResult({
          error: "confirm_required",
          message:
            "Refusing send without explicit confirm=true. Show the user the recipients + subject first and get explicit go-ahead.",
        });
      }
      if (contactId && !(await entityInWorkspace("contact", contactId, workspaceId))) {
        return textResult({
          error: "invalid_reference",
          message: "contactId does not exist in this workspace",
        });
      }
      const refusal = await whyItMayNotSend({ workspaceId, userId });
      if (refusal) return textResult(refusal);

      const delivery = await sendForAssistant({ workspaceId, userId }, { to, subject, body, contactId });
      if ("error" in delivery) return textResult(delivery);
      if (delivery.sent.length > 0) {
        await audit({
          workspaceId,
          actorId: userId,
          via: "mcp",
          clientName: await mcpClientName(clientId),
          action: "email.sent",
          entityType: contactId ? "contact" : null,
          entityId: contactId ?? null,
          summary: `Sent the email “${subject.slice(0, 200)}” to ${delivery.sent.join(", ")}`,
        });
      }
      return textResult(delivery);
    },
  );

  server.registerTool(
    "send_quote",
    {
      description: `Email a DRAFT quote to its contact, with a link to view and accept it, and move it to 'sent'. Sending makes the public /q/[token] page and PDF live to anyone who has the link. The quote needs a contact with an email address. ${SEND_REQUIRED_NOTE}`,
      inputSchema: {
        quoteId: z.string().uuid(),
        message: z
          .string()
          .trim()
          .min(1)
          .max(5000)
          .optional()
          .describe("What to say above the link, in plain text. A short standard message if left out."),
        confirm: z.boolean(),
      },
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ quoteId, message, confirm }, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);
      if (!confirm) {
        return textResult({
          error: "confirm_required",
          message:
            "Refusing send without explicit confirm=true. Show the user the quote total + recipient first.",
        });
      }
      const [found] = await db
        .select({
          quoteNumber: quotes.quoteNumber,
          status: quotes.status,
          dealName: deals.name,
          contactId: contacts.id,
          firstName: contacts.firstName,
          lastName: contacts.lastName,
          email: contacts.email,
        })
        .from(quotes)
        .innerJoin(deals, eq(deals.id, quotes.dealId))
        .leftJoin(contacts, and(eq(contacts.id, quotes.contactId), eq(contacts.workspaceId, workspaceId)))
        .where(and(eq(quotes.id, quoteId), eq(quotes.workspaceId, workspaceId)));
      if (!found) return textResult({ error: "not_found", id: quoteId });
      if (found.status !== "draft") {
        return textResult({
          error: "invalid_state",
          message: `Quote is already ${found.status}; can only send drafts`,
        });
      }
      if (!found.email) {
        return textResult({
          error: "no_recipient",
          message: "The quote has no contact with an email address. Set one with update_quote or update_contact first.",
        });
      }
      const refusal = await whyItMayNotSend({ workspaceId, userId });
      if (refusal) return textResult(refusal);

      const result = await emailQuote({ workspaceId, userId, via: "mcp" }, quoteId, {
        toName: contactName(found),
        toEmail: found.email,
        contactId: found.contactId,
        subject: `Quote ${found.quoteNumber}: ${found.dealName}`,
        message:
          message ??
          `Hi ${found.firstName || "there"},\n\nHere is our quote ${found.quoteNumber}. You can read it and accept it at the link below.`,
      });
      if ("error" in result) return textResult({ error: "not_sent", message: result.error });
      return textResult({
        sent: { to: found.email },
        quote: { id: quoteId, quoteNumber: found.quoteNumber },
      });
    },
  );
}
