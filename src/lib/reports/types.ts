export type ReportPeriod = "3m" | "6m" | "12m";

export type RecurringResult = {
  mrrPence: number;
  arrPence: number;
  renewingSoonCount: number;
  renewingSoonMrrPence: number;
  renewedInPeriod: number;
  lapsedInPeriod: number;
};
