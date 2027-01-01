"use client";

import { useEffect, useId, useRef } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Copy, GripVertical, Plus, Trash2 } from "lucide-react";

import { formatMoneyExact } from "@/lib/format";
import {
  isBlankLine,
  MAX_DESCRIPTION,
  MAX_LINES,
  readLine,
  readPricePence,
  readQuantity,
  type LineDraft,
  type LineErrors,
} from "@/lib/quotes/input";
import { lineTotalPence } from "@/lib/quotes/totals";
import { cn } from "@/lib/utils";

/** A line with a key of its own, so that it keeps its text and focus when it moves. */
export type EditorLine = LineDraft & { key: string };

const BLANK: LineDraft = { description: "", quantity: "1", unitPrice: "" };

/** The lines a form opens with. Their keys are the same on the server as in the browser. */
export const firstLines = (lines: LineDraft[]): EditorLine[] =>
  (lines.length > 0 ? lines : [BLANK]).map((line, i) => ({ ...line, key: `line-${i}` }));

const newLine = (from: LineDraft = BLANK): EditorLine => ({ ...from, key: crypto.randomUUID() });

/** What the line comes to, once it has a quantity and a price. */
export function draftTotalPence(line: LineDraft): number | null {
  const quantity = readQuantity(line.quantity);
  const unitPricePence = readPricePence(line.unitPrice);
  return quantity === null || unitPricePence === null ? null : lineTotalPence({ quantity, unitPricePence });
}

// The same columns for the headings and every line, from tablet width up.
const COLUMNS = "sm:grid-cols-[28px_minmax(0,1fr)_84px_120px_112px_76px]";

export function QuoteLines({
  lines,
  onChange,
  currency,
  showErrors,
  disabled,
}: {
  lines: EditorLine[];
  onChange: (lines: EditorLine[]) => void;
  currency: string;
  /** Off until the first try at saving, so nobody is told off for a line they are still writing. */
  showErrors: boolean;
  disabled: boolean;
}) {
  const focusNext = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const dndId = useId();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (!focusNext.current) return;
    root.current?.querySelector<HTMLElement>(`[data-line="${focusNext.current}"] textarea`)?.focus();
    focusNext.current = null;
  }, [lines]);

  function insertAt(index: number, line: EditorLine) {
    if (lines.length >= MAX_LINES) return;
    focusNext.current = line.key;
    onChange([...lines.slice(0, index), line, ...lines.slice(index)]);
  }

  function remove(index: number) {
    const rest = lines.filter((_, i) => i !== index);
    const neighbour = rest[Math.min(index, rest.length - 1)];
    const next = neighbour ? rest : [newLine()];
    focusNext.current = (neighbour ?? next[0]).key;
    onChange(next);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const index = (id: unknown) => lines.findIndex((l) => l.key === id);
    onChange(arrayMove(lines, index(active.id), index(over.id)));
  }

  /** Enter goes on to the next line, and never saves a half-written quote. */
  function onEnter(index: number) {
    const next = lines[index + 1];
    if (next) root.current?.querySelector<HTMLElement>(`[data-line="${next.key}"] textarea`)?.focus();
    else insertAt(lines.length, newLine());
  }

  return (
    <div ref={root}>
      <div
        aria-hidden
        className={cn("hidden gap-2 pb-1.5 text-[12.5px] font-semibold text-ink-3 sm:grid", COLUMNS)}
      >
        <span />
        <span>Description</span>
        <span className="text-right">Quantity</span>
        <span className="text-right">Unit price</span>
        <span className="text-right">Amount</span>
        <span />
      </div>
      <DndContext id={dndId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={lines.map((l) => l.key)} strategy={verticalListSortingStrategy}>
          <ol className="grid gap-3 sm:gap-2">
            {lines.map((line, i) => (
              <Line
                key={line.key}
                line={line}
                position={i + 1}
                currency={currency}
                errors={showErrors && !isBlankLine(line) ? readLine(line).errors : undefined}
                disabled={disabled}
                onEdit={(patch) => onChange(lines.map((l) => (l.key === line.key ? { ...l, ...patch } : l)))}
                onDuplicate={() => insertAt(i + 1, newLine(line))}
                onRemove={() => remove(i)}
                onEnter={() => onEnter(i)}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <button
        type="button"
        className="btn btn-sm mt-3"
        disabled={disabled || lines.length >= MAX_LINES}
        onClick={() => insertAt(lines.length, newLine())}
      >
        <Plus size={14} aria-hidden />
        Add line
      </button>
    </div>
  );
}

function Line({
  line,
  position,
  currency,
  errors,
  disabled,
  onEdit,
  onDuplicate,
  onRemove,
  onEnter,
}: {
  line: EditorLine;
  position: number;
  currency: string;
  errors?: LineErrors;
  disabled: boolean;
  onEdit: (patch: Partial<LineDraft>) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onEnter: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: line.key, disabled });
  const errorId = useId();
  const total = draftTotalPence(line);
  const messages = [errors?.description, errors?.quantity, errors?.unitPrice].filter(Boolean);
  const describedBy = messages.length > 0 ? errorId : undefined;

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    onEnter();
  }

  return (
    <li
      ref={setNodeRef}
      data-line={line.key}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "grid grid-cols-[1fr_1fr] items-start gap-2 rounded-lg border border-line bg-surface p-3",
        "sm:rounded-md sm:border-transparent sm:p-0",
        COLUMNS,
        isDragging && "relative z-10 border-line! shadow-pop",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        aria-label={`Move line ${position}`}
        className="hidden h-(--ctrl-h) cursor-grab touch-none place-items-center rounded-md text-ink-4 hover:bg-sunken sm:grid"
        {...attributes}
        {...listeners}
      >
        <GripVertical size={15} aria-hidden />
      </button>
      <textarea
        rows={1}
        value={line.description}
        maxLength={MAX_DESCRIPTION}
        disabled={disabled}
        aria-label={`Description of line ${position}`}
        aria-invalid={Boolean(errors?.description)}
        aria-describedby={describedBy}
        placeholder="What you are charging for"
        onChange={(e) => onEdit({ description: e.target.value })}
        className="input col-span-2 field-sizing-content max-h-72 min-h-(--ctrl-h)! resize-none! py-[6px]! pointer-coarse:py-[9px]! sm:col-span-1"
      />
      <label className="grid gap-1 sm:block">
        <span className="text-[12.5px] text-ink-3 sm:hidden">Quantity</span>
        <input
          className="input text-right"
          inputMode="decimal"
          autoComplete="off"
          value={line.quantity}
          disabled={disabled}
          aria-label={`Quantity on line ${position}`}
          aria-invalid={Boolean(errors?.quantity)}
          aria-describedby={describedBy}
          onChange={(e) => onEdit({ quantity: e.target.value })}
          onKeyDown={onKeyDown}
        />
      </label>
      <label className="grid gap-1 sm:block">
        <span className="text-[12.5px] text-ink-3 sm:hidden">Unit price</span>
        <input
          className="input text-right"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={line.unitPrice}
          disabled={disabled}
          aria-label={`Unit price on line ${position}`}
          aria-invalid={Boolean(errors?.unitPrice)}
          aria-describedby={describedBy}
          onChange={(e) => onEdit({ unitPrice: e.target.value })}
          onKeyDown={onKeyDown}
        />
      </label>
      <output
        aria-label={`Amount for line ${position}`}
        className="t-num flex h-(--ctrl-h) min-w-0 items-center font-semibold [overflow-wrap:anywhere] sm:justify-end sm:text-right sm:font-normal"
      >
        {total === null ? <span className="text-ink-4">—</span> : formatMoneyExact(total, currency)}
      </output>
      <div className="flex justify-end">
        <button
          type="button"
          aria-label={`Move line ${position}`}
          className="btn btn-ghost btn-icon cursor-grab touch-none sm:hidden"
          disabled={disabled}
          {...listeners}
        >
          <GripVertical size={16} aria-hidden />
        </button>
        <button
          type="button"
          aria-label={`Duplicate line ${position}`}
          title="Duplicate"
          className="btn btn-ghost btn-icon"
          disabled={disabled}
          onClick={onDuplicate}
        >
          <Copy size={15} aria-hidden />
        </button>
        <button
          type="button"
          aria-label={`Remove line ${position}`}
          title="Remove"
          className="btn btn-ghost btn-icon"
          disabled={disabled}
          onClick={onRemove}
        >
          <Trash2 size={15} aria-hidden />
        </button>
      </div>
      {messages.length > 0 ? (
        <p id={errorId} role="alert" className="col-span-2 text-[12.5px] text-crit-text sm:col-span-4 sm:col-start-2">
          {messages.join(". ")}.
        </p>
      ) : null}
    </li>
  );
}
