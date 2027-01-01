"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { toast } from "sonner";

import { bulkUpdateDeals, dealsMatching } from "@/app/(app)/deals/actions";
import { DEAL_STAGES, DEAL_STAGE_LABELS, type DealStage } from "@/app/(app)/deals/schema";
import { TableWrap } from "@/components/kit/page";
import { formatDay, formatDayShort } from "@/lib/dates/calendar";
import type { DealSort } from "@/lib/deals/filters";
import type { DealHealth } from "@/lib/deals/health";
import { isClosed } from "@/lib/deals/transition";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

import { CloseDialog, type CloseDetails } from "./close-dialog";
import { DealMarks, days, StagePill } from "./marks";

export type TableDeal = {
  id: string;
  name: string;
  stage: DealStage;
  valuePence: number | null;
  currency: string;
  organizationName: string | null;
  ownerName: string | null;
  closeDate: string | null;
  nextStep: string | null;
  nextStepDate: string | null;
  health: DealHealth;
};

export type SortLink = { href: string; direction?: "ascending" | "descending" };

type DealTableProps = {
  deals: TableDeal[];
  /** How many match the filters, on every page. */
  total: number;
  /** The filters as a query string, to select the rest. */
  query: string;
  sorts: Record<DealSort, SortLink>;
  owners: { value: string; label: string }[];
};

type Chosen = { id: string; stage: DealStage };
const plural = (n: number) => `${n.toLocaleString("en-GB")} ${n === 1 ? "deal" : "deals"}`;

export function DealTable({ deals, total, query, sorts, owners }: DealTableProps) {
  const [chosen, setChosen] = useState<Map<string, DealStage>>(new Map());
  const [selecting, startSelecting] = useTransition();
  const pageChosen = deals.filter((d) => chosen.has(d.id)).length;
  const all = deals.length > 0 && pageChosen === deals.length;

  function toggle(rows: Chosen[], on: boolean) {
    const next = new Map(chosen);
    for (const row of rows) {
      if (on) next.set(row.id, row.stage);
      else next.delete(row.id);
    }
    setChosen(next);
  }

  function selectMatching() {
    startSelecting(async () => {
      const rows = await dealsMatching(query).catch(() => null);
      if (rows) setChosen(new Map(rows.map((r) => [r.id, r.stage])));
      else toast.error("That did not work. Try again.");
    });
  }

  const head = (sort: DealSort, label: string, className?: string) => {
    const { href, direction } = sorts[sort];
    const Arrow = direction === "descending" ? ArrowDown : ArrowUp;
    return (
      <th aria-sort={direction ?? "none"} className={className}>
        <Link href={href} scroll={false} className="inline-flex items-center gap-1 hover:text-ink">
          {label}
          {direction ? <Arrow size={13} aria-hidden /> : null}
        </Link>
      </th>
    );
  };

  return (
    <>
      {chosen.size > 0 ? (
        <BulkBar
          chosen={[...chosen].map(([id, stage]) => ({ id, stage }))}
          owners={owners}
          onDone={() => setChosen(new Map())}
        >
          <span className="t-num font-semibold">{plural(chosen.size)} selected</span>
          {all && chosen.size < total ? (
            <button type="button" className="link" disabled={selecting} onClick={selectMatching}>
              Select all {total.toLocaleString("en-GB")}
            </button>
          ) : null}
        </BulkBar>
      ) : null}
      <div className="card overflow-hidden">
        <TableWrap>
          <table className="tbl">
            <thead>
              <tr>
                <th className="w-10">
                  <Tick
                    label="Select every deal on this page"
                    checked={all}
                    mixed={pageChosen > 0 && !all}
                    onChange={(on) => toggle(deals, on)}
                  />
                </th>
                {head("name", "Deal")}
                {head("stage", "Stage", "hidden md:table-cell")}
                {head("value", "Value", "text-right")}
                {head("owner", "Owner", "hidden lg:table-cell")}
                {head("close", "Close date", "hidden md:table-cell")}
                {head("step", "Next step", "hidden xl:table-cell")}
                {head("stageDays", "In stage", "hidden lg:table-cell")}
                {head("activity", "Last activity", "hidden lg:table-cell")}
              </tr>
            </thead>
            <tbody>
              {deals.map((d) => (
                <tr key={d.id} data-deal={d.id} className={chosen.has(d.id) ? "--sel" : undefined}>
                  <td>
                    <Tick label={`Select ${d.name}`} checked={chosen.has(d.id)} onChange={(on) => toggle([d], on)} />
                  </td>
                  <td className="max-w-80">
                    <Link href={`/deals/${d.id}`} className="font-semibold [overflow-wrap:anywhere] hover:underline">
                      {d.name}
                    </Link>
                    <p className="truncate text-[12.5px] text-ink-3">{d.organizationName ?? "No company"}</p>
                    <div className="mt-1 flex flex-wrap gap-1 empty:hidden md:hidden">
                      <StagePill stage={d.stage} />
                      <DealMarks health={d.health} />
                    </div>
                  </td>
                  <td className="hidden md:table-cell">
                    <StagePill stage={d.stage} />
                  </td>
                  <td className="t-num text-right whitespace-nowrap">{formatMoney(d.valuePence, d.currency)}</td>
                  <td className="hidden whitespace-nowrap lg:table-cell">{d.ownerName ?? "—"}</td>
                  <td className="hidden whitespace-nowrap md:table-cell">
                    {d.closeDate ? formatDay(d.closeDate) : "—"}
                    {d.health.overdue ? <span className="block text-[12.5px] text-crit-text">Overdue</span> : null}
                  </td>
                  <td className="hidden max-w-60 xl:table-cell">
                    {d.nextStep ? (
                      <>
                        <span className="line-clamp-1 [overflow-wrap:anywhere]">{d.nextStep}</span>
                        {d.nextStepDate ? (
                          <span className={cn("text-[12.5px]", d.health.stepDue ? "text-high-text" : "text-ink-3")}>
                            {formatDayShort(d.nextStepDate)}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-ink-4">{isClosed(d.stage) ? "—" : "None"}</span>
                    )}
                  </td>
                  <td className="t-num hidden whitespace-nowrap lg:table-cell">{days(d.health.daysInStage)}</td>
                  <td className="hidden whitespace-nowrap lg:table-cell">
                    {d.health.quietDays === 0 ? "Today" : `${days(d.health.quietDays)} ago`}
                    {d.health.cold ? <span className="block text-[12.5px] text-warn-text">Going cold</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </div>
    </>
  );
}

function Tick({
  label,
  checked,
  mixed = false,
  onChange,
}: {
  label: string;
  checked: boolean;
  mixed?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    // The label makes the target bigger than the box.
    <label className="-m-2 grid size-9 place-items-center pointer-coarse:size-11">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        ref={(box) => {
          if (box) box.indeterminate = mixed;
        }}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-link"
      />
    </label>
  );
}

type Change = "owner" | "stage" | "close";

function BulkBar({
  chosen,
  owners,
  onDone,
  children,
}: {
  chosen: Chosen[];
  owners: { value: string; label: string }[];
  onDone: () => void;
  children: React.ReactNode;
}) {
  const [change, setChange] = useState<Change>("owner");
  const [value, setValue] = useState("");
  const [closing, setClosing] = useState<"won" | "lost" | null>(null);
  const [pending, startTransition] = useTransition();

  function save(details?: CloseDetails) {
    startTransition(async () => {
      const result = await bulkUpdateDeals({
        deals: chosen,
        ...(change === "owner" ? { ownerId: value } : change === "close" ? { closeDate: value } : { stage: value as DealStage }),
        ...(details && { closeDate: details.closeDate, lostChoice: details.lostChoice, lostDetail: details.lostDetail }),
      }).catch(() => ({ error: "Nothing was changed. Check your connection and try again.", message: undefined }));
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      onDone();
    });
  }

  return (
    <div
      role="region"
      aria-label="Change the selected deals"
      className="card sticky top-2 z-20 mb-3 flex flex-wrap items-center gap-2 px-3 py-2"
    >
      <div className="mr-auto flex flex-wrap items-center gap-3">{children}</div>
      <select
        aria-label="What to change"
        className="input w-auto"
        value={change}
        onChange={(e) => {
          setChange(e.target.value as Change);
          setValue("");
        }}
      >
        <option value="owner">Change owner to</option>
        <option value="stage">Move to stage</option>
        <option value="close">Change close date to</option>
      </select>
      {change === "close" ? (
        <input
          type="date"
          aria-label="New close date"
          className="input w-auto"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      ) : (
        <select
          aria-label={change === "owner" ? "New owner" : "New stage"}
          className="input w-auto"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        >
          <option value="" disabled>
            Choose…
          </option>
          {change === "owner"
            ? owners.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))
            : DEAL_STAGES.map((s) => (
                <option key={s} value={s}>
                  {DEAL_STAGE_LABELS[s]}
                </option>
              ))}
        </select>
      )}
      <button
        type="button"
        className="btn"
        disabled={!value || pending}
        onClick={() => (change === "stage" && (value === "won" || value === "lost") ? setClosing(value) : save())}
      >
        {pending ? "Changing…" : `Change ${plural(chosen.length)}`}
      </button>
      <button type="button" className="btn btn-ghost btn-icon" aria-label="Clear the selection" onClick={onDone}>
        <X size={15} aria-hidden />
      </button>
      {closing ? (
        <CloseDialog
          subject={plural(chosen.length)}
          to={closing}
          onCancel={() => setClosing(null)}
          onConfirm={(details) => {
            setClosing(null);
            save(details);
          }}
        />
      ) : null}
    </div>
  );
}
