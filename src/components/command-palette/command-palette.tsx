"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";

import { mayLeave } from "@/components/kit/unsaved";
import { onCommandPaletteOpen } from "@/components/nav/sidebar";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { recordAt } from "@/lib/search/records";
import type { Suggestions } from "@/lib/search/suggestions";
import { cn } from "@/lib/utils";

import { paletteGroups, type PaletteItem } from "./groups";
import { recentRecords, rememberRecord } from "./recent";

const TYPING_MS = 120;

/** Search and jump anywhere, from any page: Cmd or Ctrl with K, or the Search button. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    const ref = recordAt(pathname);
    if (ref) rememberRecord(ref);
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((was) => !was);
      }
    };
    window.addEventListener("keydown", onKey);
    const stopListening = onCommandPaletteOpen(() => setOpen(true));
    return () => {
      window.removeEventListener("keydown", onKey);
      stopListening();
    };
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="top-[12vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl" showCloseButton={false}>
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">Find a record, go to a page, or make something new.</DialogDescription>
        {/* Made afresh each time it opens, so that it starts empty. */}
        <PaletteBody onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

type Answer = { query: string; found: Suggestions | null };

function PaletteBody({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const listId = useId();
  const [typed, setTyped] = useState("");
  const [answer, setAnswer] = useState<Answer>();
  /** The item somebody has moved to. Until then the best match is selected. */
  const [moved, setMoved] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const firstLoad = useRef(true);

  const query = typed.trim();
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      let found: Suggestions | null = null;
      try {
        const params = query ? new URLSearchParams({ q: query }) : new URLSearchParams({ recent: recentRecords() });
        const response = await fetch(`/search/suggest?${params}`, { signal: controller.signal });
        if (response.ok) found = (await response.json()) as Suggestions;
      } catch {
        if (controller.signal.aborted) return;
      }
      setAnswer({ query, found });
    };
    const timer = setTimeout(load, firstLoad.current ? 0 : TYPING_MS);
    firstLoad.current = false;
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query]);

  const settled = answer?.query === query;
  const failed = settled && !answer.found;
  // While the next answer is on its way the last one stays, so that the list
  // does not flash. It is for other words, so the keyboard must not open any of
  // it: until then that goes to a page that fits, or to the full search.
  const lastFound = answer?.found && (settled || (query && answer.query)) ? answer.found : null;
  const groups = paletteGroups(typed, lastFound);
  const items = groups.flatMap((g) => g.items);
  const ready = settled || !query ? items : paletteGroups(typed, null).flatMap((g) => g.items);
  const selected = ready.find((i) => i.id === moved) ?? ready[0];
  const domId = (id: string) => `${listId}-${id}`;

  function open(item: PaletteItem | undefined) {
    if (!item || !mayLeave()) return;
    onDone();
    router.push(item.href);
  }

  function moveTo(index: number) {
    const item = ready[(index + ready.length) % ready.length];
    setMoved(item.id);
    document.getElementById(domId(item.id))?.scrollIntoView({ block: "nearest" });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    // Enter that finishes a word in Japanese or Chinese is not a choice.
    if (e.nativeEvent.isComposing) return;
    const at = ready.findIndex((i) => i.id === selected?.id);
    if (e.key === "ArrowDown") moveTo(at + 1);
    else if (e.key === "ArrowUp") moveTo(at - 1);
    else if (e.key === "Enter") open(selected);
    else return;
    e.preventDefault();
  }

  const problem = failed
    ? "Search is not working. Try again in a moment."
    : query && answer?.found?.groups.length === 0
      ? "No records match that."
      : null;

  return (
    <div className="min-w-0">
      <div className="flex h-12 items-center gap-2.5 px-4">
        <Search size={16} className="shrink-0 text-ink-4" aria-hidden />
        <input
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={selected ? domId(selected.id) : undefined}
          aria-autocomplete="list"
          aria-label="Search"
          placeholder="Search for anything, or type where to go"
          autoComplete="off"
          spellCheck={false}
          maxLength={60}
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setMoved(undefined);
            list.current?.scrollTo({ top: 0 });
          }}
          onKeyDown={onKeyDown}
          className="h-full w-full min-w-0 bg-transparent text-[15px] outline-none placeholder:text-ink-4"
        />
      </div>
      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-label="Results"
        className="max-h-[min(60dvh,30rem)] overflow-y-auto border-t border-line-soft p-1.5"
      >
        {groups.map((group) => (
          <div key={group.heading} role="group" aria-label={group.heading} className="pb-1.5 last:pb-0">
            <p aria-hidden className="px-2.5 pt-1.5 pb-1 text-[12px] font-semibold text-ink-3">
              {group.heading}
            </p>
            {group.items.map((item) => (
              <div
                key={item.id}
                id={domId(item.id)}
                role="option"
                aria-selected={item.id === selected?.id}
                onPointerMove={() => setMoved(item.id)}
                onClick={() => open(item)}
                className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 aria-selected:bg-sky-soft pointer-coarse:min-h-11"
              >
                <item.icon size={15} className="shrink-0 text-ink-4" aria-hidden />
                <span className="grid min-w-0 flex-1 sm:flex sm:items-baseline sm:justify-between sm:gap-4">
                  <span className="truncate sm:max-w-[70%] sm:shrink-0">{item.label}</span>
                  {item.detail ? <span className="truncate text-[12.5px] text-ink-3">{item.detail}</span> : null}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <p
        aria-live="polite"
        className={cn(
          "flex h-9 items-center gap-2 border-t border-line-soft px-4 text-[12.5px] text-ink-3",
          settled && !problem && "pointer-coarse:hidden",
        )}
      >
        {!settled ? (
          <>
            <Loader2 size={13} className="animate-spin" aria-hidden /> Searching…
          </>
        ) : (
          (problem ?? (
            <span>
              <kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> to move, <kbd className="kbd">Enter</kbd> to open,{" "}
              <kbd className="kbd">Esc</kbd> to close
            </span>
          ))
        )}
      </p>
    </div>
  );
}
