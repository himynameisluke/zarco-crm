"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronsUpDown, Loader2, Plus, Search, X } from "lucide-react";

import { searchEntities, type EntityKind, type EntityOption } from "@/lib/crm/search";
import { awaitedChoice, nextRow } from "@/lib/search/choice";
import { sameText } from "@/lib/search/text";
import { cn } from "@/lib/utils";

import { useResults } from "./use-results";

const NOUN: Record<EntityKind, string> = {
  contact: "contact",
  organization: "company",
  deal: "deal",
  project: "project",
};

type EntityPickerProps = {
  kind: EntityKind;
  /** The form field that carries the id. Empty when nothing is chosen. */
  name?: string;
  id?: string;
  defaultValue?: EntityOption | null;
  /** Called with the choice, or null when it is cleared. */
  onChange?: (option: EntityOption | null) => void;
  /** Adds "Create …" when nothing matches. Returns the new record, or throws to show its message. */
  onCreate?: (name: string) => Promise<EntityOption>;
  placeholder?: string;
  /** A company's id. Its own contacts, deals or projects are listed before everybody else's. */
  companyFirst?: string;
  /** Hides the button that clears the choice. */
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
};

/** Chooses one record by searching for it. Works by keyboard alone, and with any number of records. */
export function EntityPicker({
  kind,
  name,
  id,
  defaultValue = null,
  onChange,
  onCreate,
  placeholder,
  companyFirst,
  required,
  disabled,
  invalid,
}: EntityPickerProps) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<EntityOption | null>(defaultValue);
  const [open, setOpen] = useState(false);
  const noun = NOUN[kind];

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  function choose(option: EntityOption | null) {
    setSelected(option);
    setOpen(false);
    onChange?.(option);
    // The search box has gone, and the keyboard would be left at the top of the page.
    trigger.current?.focus();
  }

  return (
    <div ref={root} className="relative">
      {name ? <input type="hidden" name={name} value={selected?.id ?? ""} /> : null}
      <div className="flex">
        <button
          ref={trigger}
          type="button"
          id={id}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className={cn(
            "input justify-between text-left",
            selected && !required && "pr-9",
            invalid && "border-crit",
          )}
        >
          <span className={cn("truncate", !selected && "text-ink-4")}>
            {selected?.label ?? placeholder ?? `Choose a ${noun}`}
          </span>
          {selected && !required ? null : <ChevronsUpDown size={14} className="shrink-0 text-ink-4" />}
        </button>
        {selected && !required && !disabled ? (
          <button
            type="button"
            aria-label={`Clear ${noun}`}
            onClick={() => choose(null)}
            className="absolute top-0 right-0 grid h-full w-9 place-items-center text-ink-4 hover:text-ink"
          >
            <X size={15} />
          </button>
        ) : null}
      </div>

      {/* Made afresh each time it opens, so that it starts empty and up to date. */}
      {open ? (
        <Choices
          kind={kind}
          companyFirst={companyFirst}
          selectedId={selected?.id}
          onCreate={onCreate}
          onChoose={choose}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

type ChoicesProps = Pick<EntityPickerProps, "kind" | "companyFirst" | "onCreate"> & {
  selectedId: string | undefined;
  onChoose: (option: EntityOption) => void;
  onClose: () => void;
};

/** The search box and the list under it. */
function Choices({ kind, companyFirst, selectedId, onCreate, onChoose, onClose }: ChoicesProps) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [problem, setProblem] = useState<string>();
  const noun = NOUN[kind];
  const typed = query.trim();
  /** Called what was typed, or has that address or domain. */
  const isExact = (o: EntityOption) =>
    sameText(o.label, typed) || (typed.includes(".") && Boolean(o.sublabel?.toLowerCase().split(" · ").includes(typed.toLowerCase())));
  const results = useResults({
    text: typed,
    search: (text) => searchEntities(kind, text, companyFirst),
    onAwaited: (found) => {
      const choice = typed ? awaitedChoice(found, isExact) : null;
      if (choice) onChoose(choice);
    },
  });
  const { found: options, settled } = results;
  const canCreate =
    Boolean(onCreate) &&
    typed.length > 0 &&
    settled &&
    !results.failed &&
    !options.some((o) => sameText(o.label, typed));
  const rows = options.length + (canCreate ? 1 : 0);
  const active = settled ? (results.moved ?? 0) : -1;
  const loading = !settled || creating;
  const error = problem ?? (results.failed ? "Search is not working. Try again." : undefined);

  async function create() {
    if (!onCreate || creating) return;
    setCreating(true);
    setProblem(undefined);
    try {
      onChoose(await onCreate(typed));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : `Could not create the ${noun}`);
    } finally {
      setCreating(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    // Enter that finishes a word in Japanese or Chinese is not a choice.
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (settled) results.moveTo(nextRow(active, rows, e.key));
    } else if (e.key === "Enter") {
      // Never submits the form round it.
      e.preventDefault();
      if (!settled) results.wait();
      else if (active < options.length) onChoose(options[active]);
      else if (canCreate) void create();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    }
  }

  const rowClass = (i: number) =>
    cn(
      "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left pointer-coarse:py-2.5",
      i === active && "bg-sunken",
    );

  return (
    <div className="absolute inset-x-0 z-40 mt-1 min-w-64 rounded-lg bg-surface p-1.5 shadow-pop">
      <div className="flex items-center gap-2 border-b border-line px-2 pb-1.5">
        {loading ? (
          <Loader2 size={15} className="shrink-0 animate-spin text-ink-4" />
        ) : (
          <Search size={15} className="shrink-0 text-ink-4" />
        )}
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={rows > 0 && settled ? `${listId}-${active}` : undefined}
          aria-label={`Search for a ${noun}`}
          value={query}
          placeholder="Search…"
          onChange={(e) => {
              setQuery(e.target.value);
              setProblem(undefined);
            }}
          onKeyDown={onKeyDown}
          className="h-8 w-full min-w-0 bg-transparent outline-none"
        />
      </div>
      <ul id={listId} role="listbox" className="max-h-64 overflow-y-auto pt-1">
        {options.map((o, i) => (
          <li key={o.id} role="option" id={`${listId}-${i}`} aria-selected={o.id === selectedId}>
            <button
              type="button"
              tabIndex={-1}
              className={rowClass(i)}
              onPointerMove={() => results.moveTo(i)}
              onClick={() => onChoose(o)}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">{o.label}</span>
                {o.sublabel ? (
                  <span className="block truncate text-[12.5px] text-ink-3">{o.sublabel}</span>
                ) : null}
              </span>
              {o.id === selectedId ? <Check size={15} className="shrink-0 text-link" /> : null}
            </button>
          </li>
        ))}
        {canCreate ? (
          <li role="option" id={`${listId}-${options.length}`} aria-selected={false}>
            <button
              type="button"
              tabIndex={-1}
              className={cn(rowClass(options.length), "font-medium text-link")}
              onPointerMove={() => results.moveTo(options.length)}
              onClick={() => void create()}
            >
              <Plus size={15} className="shrink-0" />
              <span className="truncate">Create “{typed}”</span>
            </button>
          </li>
        ) : null}
      </ul>
      {error ? <p role="alert" className="px-2.5 py-2 text-[13px] text-crit-text">{error}</p> : null}
      {rows === 0 && !loading && !error ? (
        <p className="px-2.5 py-3 text-[13px] text-ink-3">
          {typed ? `No ${noun} matches “${typed}”.` : `There is nothing here yet.`}
        </p>
      ) : null}
    </div>
  );
}
