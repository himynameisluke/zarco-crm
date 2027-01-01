import { DEAL_STAGES, type DealStage } from "@/app/(app)/deals/schema";

import { dealHealth, type DealHealth } from "./health";
import type { DealRow } from "./queries";
import { addUp, type Totals } from "./totals";
import { isClosed } from "./transition";
import { weightedPence } from "./weights";

/** One card. Plain values only, because it is sent to the browser. */
export type BoardDeal = Pick<
  DealRow,
  | "id"
  | "name"
  | "stage"
  | "valuePence"
  | "currency"
  | "probability"
  | "organizationName"
  | "ownerName"
  | "nextStep"
  | "nextStepDate"
  | "closeDate"
> & { health: DealHealth };

export type BoardColumn = {
  stage: DealStage;
  /** All the deals at this stage, not only the cards below. */
  count: number;
  value: Totals;
  weighted: Totals;
  deals: BoardDeal[];
};

/** Open deals by the date they should close, and closed ones with the latest first. */
function inOrder(a: BoardDeal, b: BoardDeal): number {
  const [x, y] = [a.closeDate ?? "9999", b.closeDate ?? "9999"];
  const order = x.localeCompare(y);
  return (isClosed(a.stage) ? -order : order) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/**
 * The board. Counts and totals cover every deal; only the first `limit` cards
 * of a column are sent, so a thousand deals do not make a slow page.
 */
export function boardColumns(
  deals: DealRow[],
  { now, staleDays, limit }: { now: Date; staleDays: number; limit: number },
): BoardColumn[] {
  return DEAL_STAGES.map((stage) => {
    const here = deals.filter((d) => d.stage === stage);
    const cards = here.map((d): BoardDeal => ({
      id: d.id,
      name: d.name,
      stage: d.stage,
      valuePence: d.valuePence,
      currency: d.currency,
      probability: d.probability,
      organizationName: d.organizationName,
      ownerName: d.ownerName,
      nextStep: d.nextStep,
      nextStepDate: d.nextStepDate,
      closeDate: d.closeDate,
      health: dealHealth(d, now, staleDays),
    }));
    return {
      stage,
      count: here.length,
      value: addUp(here.map((d) => ({ currency: d.currency, pence: d.valuePence ?? 0 }))),
      weighted: addUp(here.map((d) => ({ currency: d.currency, pence: weightedPence(d) }))),
      deals: cards.sort(inOrder).slice(0, limit),
    };
  });
}

export type BoardMove = { id: string; to: DealStage; closeDate: string | null };

/** The board as it will be once a move is saved, so that a card moves the moment it is dropped. */
export function moveCard(columns: BoardColumn[], { id, to, closeDate }: BoardMove): BoardColumn[] {
  const before = columns.flatMap((c) => c.deals).find((d) => d.id === id);
  if (!before || before.stage === to) return columns;
  const after: BoardDeal = {
    ...before,
    stage: to,
    closeDate,
    health: {
      overdue: false,
      cold: false,
      stepDue: !isClosed(to) && before.health.stepDue,
      noNextStep: !isClosed(to) && !before.nextStep,
      quietDays: 0,
      daysInStage: 0,
    },
  };
  const change = (totals: Totals, pence: number) => addUp([...totals, { currency: before.currency, pence }]);

  return columns.map((column) => {
    if (column.stage === before.stage) {
      return {
        ...column,
        count: column.count - 1,
        value: change(column.value, -(before.valuePence ?? 0)),
        weighted: change(column.weighted, -weightedPence(before)),
        deals: column.deals.filter((d) => d.id !== id),
      };
    }
    if (column.stage === to) {
      return {
        ...column,
        count: column.count + 1,
        value: change(column.value, after.valuePence ?? 0),
        weighted: change(column.weighted, weightedPence(after)),
        deals: [...column.deals, after].sort(inOrder),
      };
    }
    return column;
  });
}
