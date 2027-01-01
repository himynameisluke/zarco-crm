import "server-only";
import { and, eq } from "drizzle-orm";

import { activities, deals } from "@/lib/db/schema";
import { stageTransitionValues } from "@/lib/deals/stage";

import type { Quote, Tx } from "./writes";

/**
 * Moves a quote's deal to Won when the client accepts it. Nobody in the CRM did
 * it, so the timeline entry is the system's. Returns whether the deal moved.
 */
export async function winDeal(tx: Tx, quote: Quote): Promise<boolean> {
  const mine = and(eq(deals.id, quote.dealId), eq(deals.workspaceId, quote.workspaceId));
  const [deal] = await tx.select({ stage: deals.stage }).from(deals).where(mine).for("update");
  if (!deal || deal.stage === "won") return false;
  await tx.update(deals).set(stageTransitionValues("won")).where(mine);
  await tx.insert(activities).values({
    workspaceId: quote.workspaceId,
    type: "status_change",
    source: "system",
    subjectType: "deal",
    subjectId: quote.dealId,
    subject: `${deal.stage} → won`,
    body: `The client accepted quote ${quote.quoteNumber}.`,
    metadata: { fromStage: deal.stage, toStage: "won", quoteId: quote.id },
  });
  return true;
}
