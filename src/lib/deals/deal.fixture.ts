import type { DealRow } from "./queries";

let count = 0;

/** A deal for tests: bare, apart from what the test sets. */
export function dealFixture(values: Partial<DealRow> = {}): DealRow {
  count += 1;
  const created = values.createdAt ?? new Date("2027-01-01T09:00:00Z");
  return {
    id: `00000000-0000-4000-8000-${String(count).padStart(12, "0")}`,
    name: `Deal ${count}`,
    type: "sale",
    stage: "lead",
    valuePence: null,
    currency: "GBP",
    closeDate: null,
    lostReason: null,
    leadSource: null,
    nextStep: null,
    nextStepDate: null,
    probability: null,
    tags: [],
    organizationId: null,
    organizationName: null,
    contactName: null,
    ownerId: null,
    ownerName: null,
    stageChangedAt: created,
    lastTouchAt: created,
    createdAt: created,
    ...values,
  };
}
