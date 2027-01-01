import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { activities, deals, organizations, quotes } from "@/lib/db/schema";
import { formatDateShort, formatMoneyExact } from "@/lib/format";
import { notify } from "@/lib/notifications/notify";

import { documentHash } from "./document";
import { loadQuoteDocument } from "./queries";
import { quoteStatus } from "./status";
import { winDeal } from "./win-deal";
import type { Quote } from "./writes";

// What the client does to a quote, through the link they were sent. Nobody is
// signed in: the token in the link is the only thing that lets them in, so
// every rule is checked here and again in the WHERE.

const line = (max: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, " ").slice(0, max));

const acceptSchema = z.object({
  decision: z.literal("accepted"),
  name: line(200).refine((v) => v.length > 1, "Enter your name"),
  email: z.string().trim().toLowerCase().max(320).email("That is not an email address"),
  agreed: z.literal("yes", { error: "Tick the box to accept" }),
});

const declineSchema = z.object({
  decision: z.literal("declined"),
  name: line(200).optional(),
  reason: z
    .string()
    .trim()
    .transform((v) => v.slice(0, 2000))
    .optional(),
});

export const decisionSchema = z.discriminatedUnion("decision", [acceptSchema, declineSchema]);
export type Decision = z.infer<typeof decisionSchema>;

export type DecisionContext = {
  /** The hash of the document the client had in front of them. */
  shownHash: string;
  ip: string;
  userAgent: string;
};

/** `changed` is true when the page they are looking at is out of date. */
export type DecisionResult = { ok: true } | { ok: false; message: string; changed: boolean };

const stopped = (message: string): DecisionResult => ({ ok: false, message, changed: true });

/** Why a quote can no longer be answered, in words for the client. */
function whyClosed(quote: Quote): string {
  const day = (date: Date | null) => (date ? ` on ${formatDateShort(date)}` : "");
  switch (quoteStatus(quote)) {
    case "accepted":
      return `This quote was already accepted${quote.decidedByName ? ` by ${quote.decidedByName}` : ""}${day(quote.acceptedAt)}.`;
    case "declined":
      return `This quote was already declined${day(quote.declinedAt)}.`;
    case "expired":
      return "This quote has run out. Ask us for a new one.";
    default:
      return "This quote has been withdrawn. Ask us for a new one.";
  }
}

/**
 * Records the client's answer. If two answers arrive together the first to
 * lock the row wins, and the other is told what happened.
 */
export async function decideQuote(
  token: string,
  decision: Decision,
  { shownHash, ip, userAgent }: DecisionContext,
): Promise<DecisionResult> {
  const outcome = await db.transaction(async (tx) => {
    const [quote] = await tx.select().from(quotes).where(eq(quotes.publicToken, token)).for("update");
    if (!quote || quote.status === "draft") return { refused: stopped("This quote has been withdrawn. Ask us for a new one.") };
    const status = quoteStatus(quote);
    if (status !== "sent" && status !== "viewed") return { refused: stopped(whyClosed(quote)) };

    const document = await loadQuoteDocument(quote.id, tx);
    const hash = document && documentHash(document);
    if (hash !== shownHash) {
      return { refused: stopped("This quote was changed after you opened it. Here is the latest version. Check it before you answer.") };
    }

    const now = new Date();
    const accepted = decision.decision === "accepted";
    const [decided] = await tx
      .update(quotes)
      .set({
        status: decision.decision,
        acceptedAt: accepted ? now : null,
        declinedAt: accepted ? null : now,
        declineReason: accepted ? null : decision.reason || null,
        decidedByName: decision.name || null,
        decidedByEmail: accepted ? decision.email : null,
        decisionEvidence: {
          documentHash: hash,
          document: JSON.stringify(document),
          ip,
          userAgent: userAgent.slice(0, 500),
        },
        updatedAt: now,
      })
      .where(and(eq(quotes.id, quote.id), inArray(quotes.status, ["sent", "viewed"])))
      .returning();

    const total = formatMoneyExact(quote.totalPence, quote.currency);
    await tx.insert(activities).values({
      workspaceId: quote.workspaceId,
      type: accepted ? "quote_accepted" : "note",
      source: "system",
      subjectType: "deal",
      subjectId: quote.dealId,
      subject: `Quote ${quote.quoteNumber} ${decision.decision} (${total})`,
      body:
        (accepted
          ? `By ${decision.name}, ${decision.email}`
          : [decision.name && `By ${decision.name}`, decision.reason].filter(Boolean).join("\n")) || null,
      metadata: { quoteId: quote.id, quoteNumber: quote.quoteNumber },
      occurredAt: now,
    });
    return { decided, deal: accepted ? await winDeal(tx, decided) : null };
  });
  if (outcome.refused) return outcome.refused;

  const { decided: quote, deal } = outcome;
  const won = deal?.won ? " The deal is now Won." : "";
  const differs = deal?.differs
    ? ` The deal still says ${deal.differs.dealSays}, and what they accepted comes to ${deal.differs.accepted} before VAT. You can change it on the deal.`
    : "";
  const who = quote.decidedByName ?? quote.recipientName ?? "The client";
  await tellOwner(quote, {
    kind: "quote_decided",
    title: `${await companyName(quote)} ${decision.decision} quote ${quote.quoteNumber}`,
    body:
      decision.decision === "accepted"
        ? `${who} accepted ${formatMoneyExact(quote.totalPence, quote.currency)}.${won}${differs}`
        : quote.declineReason
          ? `“${quote.declineReason}”`
          : "No reason given.",
    dedupeKey: `quote-decided:${quote.id}:${quote.sentAt?.getTime() ?? 0}`,
  });
  return { ok: true };
}

/** The client has the quote open in front of them. Only the first time counts. */
export async function recordFirstView(token: string): Promise<void> {
  const quote = await db.transaction(async (tx) => {
    const now = new Date();
    const [viewed] = await tx
      .update(quotes)
      .set({ viewedAt: now, status: "viewed", updatedAt: now })
      .where(and(eq(quotes.publicToken, token), eq(quotes.status, "sent"), isNull(quotes.viewedAt)))
      .returning();
    if (!viewed) return null;
    await tx.insert(activities).values({
      workspaceId: viewed.workspaceId,
      type: "quote_viewed",
      source: "system",
      subjectType: "deal",
      subjectId: viewed.dealId,
      subject: `The client opened quote ${viewed.quoteNumber}`,
      metadata: { quoteId: viewed.id, quoteNumber: viewed.quoteNumber },
      occurredAt: now,
    });
    return viewed;
  });
  if (!quote) return;
  await tellOwner(quote, {
    kind: "quote_viewed",
    title: `${await companyName(quote)} opened quote ${quote.quoteNumber}`,
    body: quote.recipientName ? `Sent to ${quote.recipientName}.` : null,
    dedupeKey: `quote-viewed:${quote.id}:${quote.sentAt?.getTime() ?? 0}`,
  });
}

async function companyName(quote: Quote): Promise<string> {
  const [company] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, quote.organizationId));
  return company?.name ?? "The client";
}

/** Tells whoever wrote the quote, or the deal's owner if they have left, or failing that everyone. */
async function tellOwner(
  quote: Quote,
  message: Pick<Parameters<typeof notify>[0], "kind" | "title" | "body" | "dedupeKey">,
) {
  let owner = quote.createdBy;
  if (!owner) {
    const [deal] = await db.select({ ownerId: deals.ownerId }).from(deals).where(eq(deals.id, quote.dealId));
    owner = deal?.ownerId ?? null;
  }
  await notify({
    ...message,
    workspaceId: quote.workspaceId,
    userIds: owner ? [owner] : undefined,
    href: `/quotes/${quote.id}`,
  });
}
