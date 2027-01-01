"use client";

import { useOptimistic, useState } from "react";
import Link from "next/link";
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { ArrowRightLeft, GripVertical, Plus } from "lucide-react";

import { DEAL_STAGES, DEAL_STAGE_LABELS, type DealStage } from "@/app/(app)/deals/schema";
import { PersonAvatar } from "@/components/kit/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { businessDateString } from "@/lib/dates/business";
import { formatDay, formatDayShort } from "@/lib/dates/calendar";
import { moveCard, type BoardColumn, type BoardDeal } from "@/lib/deals/board";
import { formatTotals } from "@/lib/deals/totals";
import { isClosed } from "@/lib/deals/transition";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

import { DealMarks } from "./marks";
import { useMoveDeal } from "./use-move-deal";

/** The column under the pointer, or the nearest one when moving by keyboard. */
const findColumn: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : closestCenter(args);

/** Left and right go to the next column over. Up and down do nothing: cards are in date order. */
const columnByColumn: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
  const step = event.code === "ArrowRight" ? 1 : event.code === "ArrowLeft" ? -1 : 0;
  if (!step) return undefined;
  event.preventDefault();
  const from = (context.over?.id ?? context.active?.data.current?.stage) as DealStage;
  const column = context.droppableRects.get(DEAL_STAGES[DEAL_STAGES.indexOf(from) + step]);
  return column ? { x: column.left + 8, y: currentCoordinates.y } : undefined;
};

const label = (id: unknown) => DEAL_STAGE_LABELS[id as DealStage] ?? "no column";

type DealsBoardProps = {
  columns: BoardColumn[];
  /** The table with the same filters, one link per stage, for columns too long to show. */
  tableHrefs: Record<DealStage, string>;
};

export function DealsBoard({ columns: saved, tableHrefs }: DealsBoardProps) {
  const [columns, showMove] = useOptimistic(saved, moveCard);
  const { move, dialog } = useMoveDeal({ onMove: showMove });
  const [dragging, setDragging] = useState<BoardDeal | null>(null);
  // A phone shows one stage at a time: the first with something in it.
  const [stage, setStage] = useState<DealStage>(() => saved.find((c) => c.count > 0)?.stage ?? "lead");

  const sensors = useSensors(
    // A short distance, so that a click on the deal's name is still a click.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A short hold, so that a swipe still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: columnByColumn }),
  );

  return (
    <>
      <div
        role="tablist"
        aria-label="Stage"
        className="flex shrink-0 gap-1.5 overflow-x-auto px-4 pb-3 [scrollbar-width:none] md:hidden"
      >
        {columns.map((c) => (
          <button
            key={c.stage}
            type="button"
            role="tab"
            aria-selected={c.stage === stage}
            aria-controls={`stage-${c.stage}`}
            onClick={() => setStage(c.stage)}
            className={cn(
              "flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-medium",
              c.stage === stage ? "border-petal bg-petal-soft text-ink" : "border-line text-ink-3",
            )}
          >
            {DEAL_STAGE_LABELS[c.stage]} <span className="t-num text-ink-3">{c.count}</span>
          </button>
        ))}
      </div>

      <DndContext
        // dnd-kit numbers its contexts, and the server and browser can disagree.
        id="deals-board"
        sensors={sensors}
        collisionDetection={findColumn}
        onDragStart={(e) => setDragging(e.active.data.current as BoardDeal)}
        onDragCancel={() => setDragging(null)}
        onDragEnd={({ over }) => {
          if (dragging && over) move(dragging, over.id as DealStage);
          setDragging(null);
        }}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              "Press space to pick up this deal, left and right arrows to change its stage, space to put it down, or escape to leave it where it was.",
          },
          announcements: {
            onDragStart: ({ active }) => `Picked up ${active.data.current?.name}.`,
            onDragOver: ({ over }) => `Over ${label(over?.id)}.`,
            onDragEnd: ({ active, over }) => `${active.data.current?.name} put down in ${label(over?.id)}.`,
            onDragCancel: ({ active }) => `${active.data.current?.name} left where it was.`,
          },
        }}
      >
        <div className="grid min-h-0 flex-1 gap-2 px-4 pb-4 sm:px-6 md:auto-cols-[minmax(184px,1fr)] md:grid-flow-col md:overflow-x-auto">
          {columns.map((c) => (
            <Column
              key={c.stage}
              column={c}
              tableHref={tableHrefs[c.stage]}
              className={c.stage === stage ? "flex" : "hidden md:flex"}
              onMove={move}
            />
          ))}
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging ? (
            <div className="rotate-1 cursor-grabbing rounded-lg border border-line bg-surface p-3 shadow-pop">
              <CardBody deal={dragging} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
      {dialog}
    </>
  );
}

function Column({
  column: { stage, count, value, weighted, deals },
  tableHref,
  className,
  onMove,
}: {
  column: BoardColumn;
  tableHref: string;
  className: string;
  onMove: (deal: BoardDeal, to: DealStage) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  return (
    <section
      ref={setNodeRef}
      id={`stage-${stage}`}
      aria-label={`${DEAL_STAGE_LABELS[stage]}, ${count} ${count === 1 ? "deal" : "deals"}`}
      data-stage={stage}
      className={cn(
        "min-h-0 flex-col rounded-lg border border-line-soft bg-sunken",
        isOver && "border-link bg-link-soft",
        className,
      )}
    >
      <header className="flex items-start gap-2 px-3 pt-2.5 pb-2">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-baseline gap-2 text-[14px] font-semibold">
            {DEAL_STAGE_LABELS[stage]}
            <span className="t-num font-normal text-ink-3">{count.toLocaleString("en-GB")}</span>
          </h2>
          <p className="t-num text-[12.5px] text-ink-2">{formatTotals(value)}</p>
          {isClosed(stage) ? null : (
            <p className="t-num text-[12.5px] text-ink-3">{formatTotals(weighted)} weighted</p>
          )}
        </div>
        <Link
          href={`/deals/new?stage=${stage}`}
          aria-label={`New deal at ${DEAL_STAGE_LABELS[stage]}`}
          className="btn btn-ghost btn-icon btn-sm pointer-coarse:size-10"
        >
          <Plus size={15} aria-hidden />
        </Link>
      </header>
      <div className="min-h-24 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
        {deals.map((d) => (
          <Card key={d.id} deal={d} onMove={onMove} />
        ))}
        {count > deals.length ? (
          <Link href={tableHref} className="link block px-2 py-2 text-[13px]">
            See all {count.toLocaleString("en-GB")} in the table
          </Link>
        ) : null}
        {count === 0 ? <p className="px-2 py-3 text-[13px] text-ink-4">Nothing here</p> : null}
      </div>
    </section>
  );
}

function Card({ deal, onMove }: { deal: BoardDeal; onMove: (deal: BoardDeal, to: DealStage) => void }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: deal.id,
    data: deal,
  });
  return (
    <article
      ref={setNodeRef}
      {...listeners}
      data-deal={deal.id}
      className={cn(
        "group relative rounded-lg border border-line bg-surface p-3 shadow-card select-none md:cursor-grab",
        isDragging && "opacity-40",
      )}
    >
      <CardBody deal={deal} linked />
      <div className="absolute top-1.5 right-1.5 flex rounded-md bg-surface md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 pointer-coarse:opacity-100">
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Move ${deal.name}`}
            className="btn btn-ghost btn-icon btn-sm pointer-coarse:size-10"
          >
            <ArrowRightLeft size={14} aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {DEAL_STAGES.filter((s) => s !== deal.stage).map((s) => (
              <DropdownMenuItem key={s} onClick={() => onMove(deal, s)} className="pointer-coarse:py-2.5">
                Move to {DEAL_STAGE_LABELS[s]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          aria-label={`Drag ${deal.name}`}
          // A finger holds the card itself. A keyboard plugged into a tablet still gets here.
          className="btn btn-ghost btn-icon btn-sm hidden cursor-grab md:inline-flex pointer-coarse:sr-only pointer-coarse:focus:not-sr-only"
        >
          <GripVertical size={14} aria-hidden />
        </button>
      </div>
    </article>
  );
}

/** "14 Feb", with the year when it is not this one. */
const nearDay = (day: string) =>
  day.startsWith(businessDateString().slice(0, 4)) ? formatDayShort(day) : formatDay(day);

function CardBody({ deal, linked }: { deal: BoardDeal; linked?: boolean }) {
  const { health } = deal;
  const closed = isClosed(deal.stage);
  return (
    <div className="space-y-1.5 text-[13px]">
      <div className="pr-7 pointer-coarse:pr-10">
        {linked ? (
          <Link
            href={`/deals/${deal.id}`}
            draggable={false}
            className="line-clamp-2 text-[13.5px] font-semibold [overflow-wrap:anywhere] hover:underline"
          >
            {deal.name}
          </Link>
        ) : (
          <p className="line-clamp-2 text-[13.5px] font-semibold [overflow-wrap:anywhere]">{deal.name}</p>
        )}
        <p className="truncate text-ink-3">{deal.organizationName ?? "No company"}</p>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="t-num text-[14px] font-semibold">
          {deal.valuePence === null ? (
            <span className="font-normal text-ink-4">No value</span>
          ) : (
            formatMoney(deal.valuePence, deal.currency)
          )}
        </span>
        {deal.ownerName ? (
          <span title={deal.ownerName} className="flex items-center">
            <PersonAvatar name={deal.ownerName} size={22} />
            <span className="sr-only">Owner: {deal.ownerName}</span>
          </span>
        ) : null}
      </div>
      {closed ? null : (
        <p className="line-clamp-2 text-ink-2 [overflow-wrap:anywhere]">
          {deal.nextStep ? (
            <>
              <span className="text-ink-3">Next:</span> {deal.nextStep}
              {deal.nextStepDate ? (
                <span className={health.stepDue ? "font-semibold text-high-text" : "text-ink-3"}>
                  {" "}
                  · {formatDayShort(deal.nextStepDate)}
                </span>
              ) : null}
            </>
          ) : (
            <span className="text-ink-4">No next step</span>
          )}
        </p>
      )}
      <p className="text-[12.5px] text-ink-3">
        {deal.closeDate ? `${closed ? "Closed" : "Closes"} ${nearDay(deal.closeDate)}` : "No close date"}
        {closed ? null : ` · ${health.daysInStage === 0 ? "new to this stage" : `${health.daysInStage} ${health.daysInStage === 1 ? "day" : "days"} here`}`}
      </p>
      {health.overdue || health.cold ? (
        <div className="flex flex-wrap gap-1">
          <DealMarks health={health} />
        </div>
      ) : null}
    </div>
  );
}
