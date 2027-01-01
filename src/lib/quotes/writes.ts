import "server-only";
import { and, asc, eq } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { businessDateString } from "@/lib/dates/business";
import { addDays } from "@/lib/dates/calendar";
import { db } from "@/lib/db";
import { activities, quoteLineItems, quotes } from "@/lib/db/schema";
import { formatDateShort, formatMoneyExact } from "@/lib/format";
import { formVersion, STALE_ERROR } from "@/lib/forms";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { linesProblem, type QuoteLine, type QuoteValues } from "./input";
import { nextQuoteNumber } from "./number";
import { loadLines } from "./queries";
import { checkReferences } from "./references";
import { isPastValidUntil, quoteActions, quoteStatus, QUOTE_STATUS_LABEL } from "./status";
import { lineTotalPence, quoteTotals, type PricedLine } from "./totals";

// Everything the CRM can do to a quote. The website and the MCP server both
// come through here. What the client does is in decide.ts.
//
// Each change locks the quote's row first, so an edit, a send and a client's
// answer that arrive together happen one after another.

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Quote = typeof quotes.$inferSelect;
export type Actor = {
  workspaceId: string;
  userId: string;
  via: "web" | "mcp";
  /** Which assistant it was. */
  clientName?: string | null;
};
/** `field` is the form field the message belongs beside. */
export type Refusal = { error: string; field?: string };

const GONE: Refusal = { error: "This quote has been deleted." };

async function lockQuote(tx: Tx, workspaceId: string, id: string): Promise<Quote | undefined> {
  const [quote] = await tx
    .select()
    .from(quotes)
    .where(and(eq(quotes.id, id), eq(quotes.workspaceId, workspaceId)))
    .for("update");
  return quote;
}

/** Puts something that happened to a quote on its deal's timeline. */
async function logOnDeal(
  tx: Tx,
  actor: Actor,
  quote: Quote,
  entry: { type: "quote_sent" | "note"; subject: string; body?: string | null },
) {
  await tx.insert(activities).values({
    workspaceId: actor.workspaceId,
    type: entry.type,
    source: actor.via === "mcp" ? "mcp" : "system",
    subjectType: "deal",
    subjectId: quote.dealId,
    subject: entry.subject,
    body: entry.body ?? null,
    metadata: { quoteId: quote.id, quoteNumber: quote.quoteNumber },
    createdBy: actor.userId,
  });
}

async function saveLines(tx: Tx, quote: Pick<Quote, "id" | "workspaceId">, lines: QuoteLine[]) {
  await tx.delete(quoteLineItems).where(eq(quoteLineItems.quoteId, quote.id));
  return tx
    .insert(quoteLineItems)
    .values(
      lines.map((line, i) => ({
        workspaceId: quote.workspaceId,
        quoteId: quote.id,
        description: line.description,
        quantity: String(line.quantity),
        unitPricePence: line.unitPricePence,
        totalPence: lineTotalPence(line),
        sortOrder: i,
      })),
    )
    .returning();
}

function totalColumns(lines: PricedLine[], taxRate: number) {
  const { subtotalPence, totalPence } = quoteTotals(lines, taxRate);
  return { subtotalPence, totalPence, taxRate: String(taxRate) };
}

/** What a new quote starts with: the workspace's VAT, terms and number of days. */
export async function quoteDefaults(workspaceId: string) {
  const settings = await getWorkspaceSettings(workspaceId);
  return {
    taxRate: Math.round(settings.defaultTaxPercent * 100) / 10_000,
    terms: settings.quoteTerms.trim() || null,
    validUntil: addDays(businessDateString(), settings.quoteValidDays),
  };
}

type Saved = { quote: Quote; lines: Array<typeof quoteLineItems.$inferSelect> };

export async function createQuote(
  actor: Actor,
  { lines, taxRate, ...values }: QuoteValues,
): Promise<Saved | Refusal> {
  const problem = linesProblem(lines);
  if (problem) return { error: problem, field: "lines" };
  return db.transaction(async (tx) => {
    const misfit = await checkReferences(actor.workspaceId, values, tx);
    if (misfit) return { error: misfit.message, field: misfit.field };
    const [quote] = await tx
      .insert(quotes)
      .values({
        ...values,
        ...totalColumns(lines, taxRate),
        workspaceId: actor.workspaceId,
        quoteNumber: await nextQuoteNumber(actor.workspaceId, tx),
        createdBy: actor.userId,
      })
      .returning();
    return { quote, lines: await saveLines(tx, quote, lines) };
  });
}

/**
 * Changes a draft. Only the values given are changed; `lines` replaces them
 * all. `version` is the one the edit form was opened with.
 */
export async function updateQuote(
  actor: Actor,
  id: string,
  { lines, taxRate, ...values }: Partial<QuoteValues>,
  version?: string,
): Promise<Saved | Refusal> {
  return db.transaction(async (tx) => {
    const before = await lockQuote(tx, actor.workspaceId, id);
    if (!before) return GONE;
    if (before.status !== "draft") {
      return {
        error: `${before.quoteNumber} is no longer a draft, so it cannot be changed. Revise it to make a new version.`,
      };
    }
    if (version && version !== formVersion(before.updatedAt)) return { error: STALE_ERROR };

    if (values.organizationId || values.dealId || values.contactId) {
      const misfit = await checkReferences(
        actor.workspaceId,
        {
          organizationId: values.organizationId ?? before.organizationId,
          dealId: values.dealId ?? before.dealId,
          contactId: values.contactId === undefined ? before.contactId : values.contactId,
        },
        tx,
      );
      if (misfit) return { error: misfit.message, field: misfit.field };
    }

    const problem = lines && linesProblem(lines);
    if (problem) return { error: problem, field: "lines" };
    const saved = lines
      ? await saveLines(tx, before, lines)
      : await tx
          .select()
          .from(quoteLineItems)
          .where(eq(quoteLineItems.quoteId, id))
          .orderBy(asc(quoteLineItems.sortOrder));
    const [quote] = await tx
      .update(quotes)
      .set({
        ...values,
        ...totalColumns(saved, taxRate ?? Number(before.taxRate)),
        updatedAt: new Date(),
      })
      .where(eq(quotes.id, id))
      .returning();
    return { quote, lines: saved };
  });
}

/** Deletes a quote and its lines. Not one a client accepted: that is an agreement. */
export async function deleteQuote(actor: Actor, id: string): Promise<{ quote: Quote } | Refusal> {
  return db.transaction(async (tx) => {
    const quote = await lockQuote(tx, actor.workspaceId, id);
    if (!quote) return GONE;
    if (!quoteActions(quote.status).remove) {
      return { error: `${quote.quoteNumber} was accepted, so it has to be kept.` };
    }
    const lines = await loadLines(id, tx);
    await tx.delete(quotes).where(eq(quotes.id, id));
    await logOnDeal(tx, actor, quote, {
      type: "note",
      subject: `Deleted quote ${quote.quoteNumber}`,
      body: `It was ${QUOTE_STATUS_LABEL[quoteStatus(quote)].toLowerCase()}, for ${formatMoneyExact(quote.totalPence, quote.currency)}.`,
    });
    await audit(
      {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        via: actor.via,
        clientName: actor.clientName,
        action: "quote.delete",
        entityType: "quote",
        entityId: id,
        summary: `Deleted quote ${quote.quoteNumber} (${formatMoneyExact(quote.totalPence, quote.currency)})`,
        before: { ...quote, lines },
      },
      tx,
    );
    return { quote };
  });
}

/** Who a quote is going to. Kept on the quote, so it still says so after the contact has gone. */
export type Recipient = { name: string | null; email: string | null };

/**
 * Marks a draft as sent, which is what makes the client's link work. Returns
 * why not if it cannot go. The caller says so on the timeline with
 * recordSent(), in the same transaction unless there is an email to send first.
 *
 * The quote that a revision replaces is closed here and not once the email has
 * gone, or for those seconds a client could accept both. It comes back as
 * `replaced`, for unpublishQuote() to open again.
 */
export async function publishQuote(
  tx: Tx,
  actor: Actor,
  id: string,
  recipient: Recipient,
): Promise<{ quote: Quote; replaced: Quote | null } | Refusal> {
  if (actor.via === "mcp" && !(await getWorkspaceSettings(actor.workspaceId)).assistantMaySend) {
    return { error: "This workspace does not let an assistant send quotes. A person can send it from its page." };
  }
  const draft = await lockQuote(tx, actor.workspaceId, id);
  if (!draft) return GONE;
  if (draft.status !== "draft") return { error: `${draft.quoteNumber} has already been sent.` };
  if (isPastValidUntil(draft.validUntil)) {
    return {
      error: `This quote was only valid until ${formatDateShort(draft.validUntil)}. Edit it to choose a later day first.`,
    };
  }
  if ((await loadLines(id, tx)).length === 0) return { error: "This quote has no lines yet. Add one first." };
  const now = new Date();
  let replaced: Quote | null = null;
  if (draft.revisionOfId) {
    const original = await lockQuote(tx, actor.workspaceId, draft.revisionOfId);
    if (original?.status === "accepted") {
      return {
        error: `${original.quoteNumber} has been accepted since you started this revision, so it cannot be replaced. Duplicate this quote and send the copy if you want both.`,
      };
    }
    if (original && (original.status === "sent" || original.status === "viewed")) {
      await tx.update(quotes).set({ status: "expired", updatedAt: now }).where(eq(quotes.id, original.id));
      replaced = original;
    }
  }
  const [quote] = await tx
    .update(quotes)
    .set({
      status: "sent",
      sentAt: now,
      viewedAt: null,
      recipientName: recipient.name,
      recipientEmail: recipient.email,
      updatedAt: now,
    })
    .where(and(eq(quotes.id, id), eq(quotes.status, "draft")))
    .returning();
  return { quote, replaced };
}

/**
 * Puts a quote back to a draft when its email certainly did not go, and opens
 * the one it was to replace again. If the client has already answered it, from
 * a link somebody gave them, both stay as they are.
 */
export async function unpublishQuote(tx: Tx, { quote, replaced }: { quote: Quote; replaced: Quote | null }) {
  const now = new Date();
  const [draft] = await tx
    .update(quotes)
    .set({ status: "draft", sentAt: null, recipientName: null, recipientEmail: null, updatedAt: now })
    .where(and(eq(quotes.id, quote.id), eq(quotes.status, "sent"), eq(quotes.publicToken, quote.publicToken)))
    .returning({ id: quotes.id });
  if (!draft || !replaced) return;
  await tx
    .update(quotes)
    .set({ status: replaced.status, updatedAt: now })
    .where(and(eq(quotes.id, replaced.id), eq(quotes.status, "expired")));
}

/** Puts it on record that a quote has gone out. */
export async function recordSent(tx: Tx, actor: Actor, quote: Quote, how: string) {
  const to = [quote.recipientName, quote.recipientEmail].filter(Boolean).join(", ");
  const total = formatMoneyExact(quote.totalPence, quote.currency);
  await logOnDeal(tx, actor, quote, {
    type: "quote_sent",
    subject: `Sent quote ${quote.quoteNumber} for ${total}`,
    body: [how, to && `To ${to}`].filter(Boolean).join("\n"),
  });
  await audit(
    {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      via: actor.via,
      clientName: actor.clientName,
      action: "quote.send",
      entityType: "quote",
      entityId: quote.id,
      summary: `Sent quote ${quote.quoteNumber} for ${total}${to ? ` to ${to}` : ""}`,
    },
    tx,
  );
}

/** For a quote that somebody sends themselves: makes the link work and puts it on record. */
export async function markQuoteSent(
  actor: Actor,
  id: string,
  recipient: Recipient,
): Promise<{ quote: Quote } | Refusal> {
  return db.transaction(async (tx) => {
    const sent = await publishQuote(tx, actor, id, recipient);
    if ("quote" in sent) await recordSent(tx, actor, sent.quote, "Marked as sent. The CRM did not email it.");
    return sent;
  });
}

/** Takes a quote back to a draft. Its link stops working until it is sent again. */
export async function withdrawQuote(actor: Actor, id: string): Promise<{ quote: Quote } | Refusal> {
  return db.transaction(async (tx) => {
    const before = await lockQuote(tx, actor.workspaceId, id);
    if (!before) return GONE;
    // One that has run out is still stored as sent. One stored as expired was replaced.
    if (before.status !== "sent" && before.status !== "viewed") {
      const status = QUOTE_STATUS_LABEL[before.status].toLowerCase();
      return { error: `${before.quoteNumber} is ${status}, so it cannot be withdrawn.` };
    }
    const [quote] = await tx
      .update(quotes)
      .set({
        status: "draft",
        sentAt: null,
        viewedAt: null,
        recipientName: null,
        recipientEmail: null,
        updatedAt: new Date(),
      })
      .where(eq(quotes.id, id))
      .returning();
    await logOnDeal(tx, actor, quote, {
      type: "note",
      subject: `Withdrew quote ${quote.quoteNumber}`,
      body: "It is a draft again, and the client's link has stopped working.",
    });
    await audit(
      {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        via: actor.via,
        clientName: actor.clientName,
        action: "quote.withdraw",
        entityType: "quote",
        entityId: id,
        summary: `Withdrew quote ${quote.quoteNumber}`,
        before,
      },
      tx,
    );
    return { quote };
  });
}

/**
 * Copies a quote into a new draft. A revision is linked to the quote it will
 * replace, and replaces it when it is sent. Asking twice for a revision gives
 * the draft that is already there.
 */
export async function copyQuote(
  actor: Actor,
  id: string,
  kind: "revision" | "duplicate",
): Promise<{ quote: Quote } | Refusal> {
  return db.transaction(async (tx) => {
    const source = await lockQuote(tx, actor.workspaceId, id);
    if (!source) return GONE;
    if (kind === "revision") {
      if (!quoteActions(source.status).revise) {
        return {
          error:
            source.status === "draft"
              ? `${source.quoteNumber} is still a draft. Edit it instead.`
              : `${source.quoteNumber} has been accepted. Duplicate it to quote for something more.`,
        };
      }
      const [started] = await tx
        .select()
        .from(quotes)
        .where(
          and(
            eq(quotes.revisionOfId, id),
            eq(quotes.workspaceId, actor.workspaceId),
            eq(quotes.status, "draft"),
          ),
        )
        .limit(1);
      if (started) return { quote: started };
    }
    const lines = (await loadLines(id, tx)).map((l) => ({ ...l, quantity: Number(l.quantity) }));
    const [quote] = await tx
      .insert(quotes)
      .values({
        ...totalColumns(lines, Number(source.taxRate)),
        workspaceId: source.workspaceId,
        quoteNumber: await nextQuoteNumber(source.workspaceId, tx),
        organizationId: source.organizationId,
        dealId: source.dealId,
        contactId: source.contactId,
        currency: source.currency,
        validUntil: (await quoteDefaults(source.workspaceId)).validUntil,
        notes: source.notes,
        terms: source.terms,
        revisionOfId: kind === "revision" ? source.id : null,
        createdBy: actor.userId,
      })
      .returning();
    if (lines.length > 0) await saveLines(tx, quote, lines);
    return { quote };
  });
}
