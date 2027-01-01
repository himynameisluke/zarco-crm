"use client";

import { useId, useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { toast } from "sonner";

import { moveProject } from "@/app/(app)/projects/actions";
import { PersonAvatar } from "@/components/kit/avatar";
import { Pill } from "@/components/kit/pill";
import { canMoveTo, columnForProject, COMPLETE_COLUMN, type BoardColumn } from "@/lib/projects/board";
import { PROJECT_HEALTH_LABELS, PROJECT_STATUS_LABELS } from "@/lib/projects/labels";
import { openWork, type OpenWork } from "@/lib/projects/open-work";
import type { ProjectRow } from "@/lib/projects/queries";
import { cn } from "@/lib/utils";

import { CompleteDialog } from "./complete-dialog";
import { DueDate } from "./due-date";
import { ProgressBar } from "./progress-bar";
import { HEALTH_TONE, STATUS_TONE } from "./tones";

export type BoardCard = ProjectRow & { phases: string[] };

/** Finished projects pile up, so the board shows only the latest. */
const COMPLETED_SHOWN = 20;

const workOn = (card: BoardCard): OpenWork => ({
  tasks: card.openTaskCount,
  milestones: card.openMilestoneCount,
  blockers: card.blockerCount,
});

/** Projects by phase. Drag a card, or choose a phase on it, to move the project. */
export function ProjectBoard({
  cards,
  columns,
  defaultPhases,
}: {
  cards: BoardCard[];
  columns: BoardColumn[];
  defaultPhases: string[];
}) {
  const dndId = useId();
  const [, startTransition] = useTransition();
  const [moved, showMove] = useOptimistic<Record<string, string>, { id: string; column: string }>(
    {},
    (before, { id, column }) => ({ ...before, [id]: column }),
  );
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [completing, setCompleting] = useState<BoardCard | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  );

  const columnOf = (card: BoardCard) => moved[card.id] ?? columnForProject(card);
  const allowed = (card: BoardCard, column: string) => canMoveTo(column, card.phases, defaultPhases);
  const dragged = cards.find((card) => card.id === draggedId);

  function move(card: BoardCard, column: string) {
    startTransition(async () => {
      showMove({ id: card.id, column });
      const { error } = await moveProject(card.id, column);
      if (error) toast.error(error);
    });
  }

  function ask(card: BoardCard, column: string) {
    if (column === columnOf(card) || !allowed(card, column)) return;
    if (column === COMPLETE_COLUMN && openWork(workOn(card))) setCompleting(card);
    else move(card, column);
  }

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={({ active }) => setDraggedId(String(active.id))}
      onDragCancel={() => setDraggedId(null)}
      onDragEnd={({ over }) => {
        setDraggedId(null);
        if (dragged && over) ask(dragged, String(over.id));
      }}
    >
      <div className="flex gap-3 overflow-x-auto pb-3">
        {columns.map((column) => {
          const here = cards.filter((card) => columnOf(card) === column.key);
          // The latest finished first, and only so many of them.
          const shown =
            column.key === COMPLETE_COLUMN
              ? here.toSorted((a, b) => Number(b.completedAt) - Number(a.completedAt)).slice(0, COMPLETED_SHOWN)
              : here;
          return (
            <Column
              key={column.key}
              column={column}
              count={here.length}
              blocked={Boolean(dragged && !allowed(dragged, column.key))}
            >
              {shown.map((card) => (
                <Card
                  key={card.id}
                  card={card}
                  column={column.key}
                  choices={columns.filter((c) => allowed(card, c.key))}
                  onMove={(to) => ask(card, to)}
                />
              ))}
              {here.length > shown.length ? (
                <li className="px-1 text-[13px]">
                  <Link href="/projects?status=completed" className="link">
                    All {here.length} completed
                  </Link>
                </li>
              ) : null}
            </Column>
          );
        })}
      </div>
      <DragOverlay>{dragged ? <CardBody card={dragged} className="rotate-1 shadow-lg" /> : null}</DragOverlay>
      {completing ? (
        <CompleteDialog
          name={completing.name}
          work={workOn(completing)}
          onConfirm={() => move(completing, COMPLETE_COLUMN)}
          onClose={() => setCompleting(null)}
        />
      ) : null}
    </DndContext>
  );
}

function Column({
  column,
  count,
  blocked,
  children,
}: {
  column: BoardColumn;
  count: number;
  /** The card being dragged cannot go here. */
  blocked: boolean;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.key, disabled: blocked });
  return (
    <section
      ref={setNodeRef}
      aria-label={column.label}
      className={cn(
        "flex min-h-72 w-66 shrink-0 flex-col rounded-lg bg-sunken p-2",
        isOver && "ring-2 ring-link",
        blocked && "opacity-45",
      )}
    >
      <h2 className="flex items-center justify-between gap-2 px-1 pt-0.5 pb-2 text-[13.5px] font-semibold">
        <span className="truncate" title={column.label}>
          {column.label}
        </span>
        <span className="t-num text-ink-3">{count}</span>
      </h2>
      <ul className="grid gap-2">{children}</ul>
    </section>
  );
}

function Card({
  card,
  column,
  choices,
  onMove,
}: {
  card: BoardCard;
  column: string;
  choices: BoardColumn[];
  onMove: (column: string) => void;
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: card.id });
  return (
    <li ref={setNodeRef} {...listeners} className={cn("cursor-grab touch-manipulation", isDragging && "opacity-40")}>
      <CardBody card={card}>
        <select
          aria-label={`Phase of ${card.name}`}
          className="input h-8 text-[13px] pointer-coarse:h-10"
          value={column}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onChange={(e) => onMove(e.target.value)}
        >
          {choices.map((choice) => (
            <option key={choice.key} value={choice.key}>
              {choice.label}
            </option>
          ))}
        </select>
      </CardBody>
    </li>
  );
}

function CardBody({
  card,
  className,
  children,
}: {
  card: BoardCard;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("card grid gap-2 p-3", className)}>
      <div className="min-w-0">
        <Link href={`/projects/${card.id}`} draggable={false} className="link font-semibold break-words">
          {card.name}
        </Link>
        {card.organizationName ? (
          <p className="truncate text-[12.5px] text-ink-3">{card.organizationName}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-1">
        {card.status === "on_hold" || card.status === "not_started" ? (
          <Pill tone={STATUS_TONE[card.status]}>{PROJECT_STATUS_LABELS[card.status]}</Pill>
        ) : null}
        {card.status === "completed" ? null : (
          <Pill tone={HEALTH_TONE[card.health]}>{PROJECT_HEALTH_LABELS[card.health]}</Pill>
        )}
        {card.blockerCount > 0 ? (
          <Pill tone="crit">{card.blockerCount === 1 ? "1 blocker" : `${card.blockerCount} blockers`}</Pill>
        ) : null}
      </div>
      <ProgressBar value={card.progress} />
      <div className="flex items-center justify-between gap-2 text-[12.5px]">
        <DueDate date={card.endDate} finished={card.status === "completed"} none="No target end" />
        {card.ownerName ? (
          <span title={card.ownerName}>
            <PersonAvatar name={card.ownerName} size={22} />
            <span className="sr-only">Owner: {card.ownerName}</span>
          </span>
        ) : null}
      </div>
      {children}
    </div>
  );
}
