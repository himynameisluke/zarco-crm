import { formatMoney } from "@/lib/format";
import type { RecurringRevenue } from "@/lib/reports/recurring-figures";
import { StatTile } from "./report-card";

export function RecurringSummary({ data }: { data: RecurringRevenue }) {
  return (
    <div style={{ display: "flex", gap: 28, flexWrap: "wrap" }}>
      <StatTile label="MRR" value={formatMoney(data.mrrPence)} />
      <StatTile label="ARR" value={formatMoney(data.arrPence)} />
      <StatTile
        label="Ending soon"
        value={String(data.endingSoon)}
        sub={`${formatMoney(data.endingSoonArrPence)} a year`}
      />
      <StatTile label="Renewed this quarter" value={String(data.renewedThisQuarter)} />
      <StatTile label="Lapsed this quarter" value={String(data.lapsedThisQuarter)} />
    </div>
  );
}
