"use client";

import { useCallback, useRef, type RefCallback } from "react";

const QUESTION = "Leave without saving? What you typed will be lost.";

type Entry = {
  name: string;
  value: string;
  type?: string;
  checked?: boolean;
  files?: ArrayLike<{ name: string; size: number }> | null;
  selectedOptions?: ArrayLike<{ value: string }>;
  dataset?: { unsaved?: string };
};

/**
 * What a form says now, to compare with what it said before. Buttons and the
 * version of the record are not something anybody typed. Mark a control that
 * only steers the form, such as a hidden "kind", with `data-unsaved="ignore"`.
 * An empty box counts as no box, so one that appears is not a change either.
 */
export function formText(controls: Iterable<Entry>): string {
  const text: string[] = [];
  for (const c of controls) {
    if (!c.name || c.name === "version" || c.dataset?.unsaved === "ignore") continue;
    if (c.type === "submit" || c.type === "button" || c.type === "reset" || c.type === "fieldset") continue;
    if ((c.type === "checkbox" || c.type === "radio") && !c.checked) continue;
    const value =
      c.type === "file"
        ? Array.from(c.files ?? [], (f) => `${f.name}:${f.size}`).join()
        : c.type === "select-multiple"
          ? Array.from(c.selectedOptions ?? [], (o) => o.value).join()
          : c.value;
    if (value) text.push(`${c.name}=${value}`);
  }
  return JSON.stringify(text);
}

/** Whether a link takes the person off the page, so that the form on it goes. */
export function leavesPage(link: { href: string; target: string; download: string }, here: string): boolean {
  if (link.target && link.target !== "_self") return false;
  if (link.download) return false;
  const to = new URL(link.href, here);
  const from = new URL(here);
  // The browser asks by itself before it goes to another site, and mailto: and tel: stay here.
  if (to.origin !== from.origin) return false;
  return to.pathname !== from.pathname || to.search !== from.search;
}

/** One form that is being watched. */
type Watched = {
  /** True when it says something other than what was last saved. */
  changed: () => boolean;
  /** Stops asking about it, until something else is typed. */
  letGo: () => void;
  /** Keeps its text when only the filters in the address change. */
  outlivesFilters: () => boolean;
};

const watched = new Set<Watched>();

/**
 * Ask this before `router.push` from a menu that is on every page. Links, the
 * browser's own Back, reload and closing the tab are taken care of.
 */
export function mayLeave({ onlyFilters = false } = {}): boolean {
  const lost = [...watched].filter((form) => form.changed() && !(onlyFilters && form.outlivesFilters()));
  if (lost.length === 0) return true;
  if (!window.confirm(QUESTION)) return false;
  for (const form of lost) form.letGo();
  return true;
}

/** Where the page with the form is: its address, and its place in the history where the browser tells us. */
let place = { path: "", search: "", index: undefined as number | undefined };
const indexNow = () =>
  (window as { navigation?: { currentEntry?: { index: number } | null } }).navigation?.currentEntry?.index;
const rememberPlace = () => {
  place = { path: window.location.pathname, search: window.location.search, index: indexNow() };
};
let goingBackToForm = false;

function onUnload(e: BeforeUnloadEvent) {
  if ([...watched].some((form) => form.changed())) e.preventDefault();
}

function onClick(e: MouseEvent) {
  const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!leavesPage(link, window.location.href)) return;
  if (mayLeave({ onlyFilters: link.pathname === window.location.pathname })) return;
  e.preventDefault();
  e.stopPropagation();
}

/**
 * Back and Forward. Inside the app they only change the address, which has
 * happened by the time we hear of it. The router has not heard yet, because
 * `instrumentation-client.ts` puts us first in the queue, so the form is still
 * on the page: to stay, go back to its address and say nothing.
 */
export function onPopState(e: PopStateEvent) {
  if (goingBackToForm) {
    goingBackToForm = false;
    e.stopImmediatePropagation();
    return;
  }
  const { pathname, search } = window.location;
  if (pathname === place.path && search === place.search) return;
  if (mayLeave({ onlyFilters: pathname === place.path })) return;
  e.stopImmediatePropagation();
  const now = indexNow();
  // Without the numbers, it was the Back button: it is hardly ever Forward.
  const steps = place.index !== undefined && now !== undefined ? place.index - now : 1;
  goingBackToForm = true;
  window.history.go(steps || 1);
}

function watch(form: Watched) {
  if (watched.size === 0) {
    window.addEventListener("beforeunload", onUnload);
    // Before the link's own handler.
    document.addEventListener("click", onClick, true);
  }
  watched.add(form);
  return () => {
    watched.delete(form);
    if (watched.size > 0) return;
    window.removeEventListener("beforeunload", onUnload);
    document.removeEventListener("click", onClick, true);
  };
}

/**
 * Asks before somebody leaves a form with something typed in it that is not
 * saved. It compares what the form says with what it said when they first
 * touched it, so nobody is asked about a form they only looked at, or put back
 * as it was. Part of `useActionForm`: give the form its `ref`. A form beside a
 * list, which is still there when the list is filtered, gets
 * `data-unsaved="outlives-filters"`.
 */
export function useUnsavedWarning() {
  const form = useRef<HTMLFormElement>(null);
  /** What was last saved, or what the form opened with. */
  const saved = useRef("");
  const state = useRef<"untouched" | "touched" | "sent">("untouched");

  const ref = useCallback<RefCallback<HTMLFormElement>>((element) => {
    if (!element) return;
    form.current = element;
    saved.current = formText(element.elements as Iterable<Entry>);
    state.current = "untouched";

    // Before the first key or press does anything, so that what a picker or the
    // text editor settles by itself while loading does not count as a change.
    const onTouch = () => {
      rememberPlace();
      if (state.current !== "untouched") return;
      saved.current = formText(element.elements as Iterable<Entry>);
      state.current = "touched";
    };
    // Text can arrive with no key pressed: dictated, or filled in by the browser.
    const onInput = () => {
      rememberPlace();
      state.current = "touched";
    };
    const unwatch = watch({
      changed: () => state.current === "touched" && formText(element.elements as Iterable<Entry>) !== saved.current,
      letGo: () => (state.current = "sent"),
      outlivesFilters: () => element.dataset.unsaved === "outlives-filters",
    });
    element.addEventListener("keydown", onTouch, true);
    element.addEventListener("pointerdown", onTouch, true);
    element.addEventListener("input", onInput, true);
    return () => {
      unwatch();
      element.removeEventListener("keydown", onTouch, true);
      element.removeEventListener("pointerdown", onTouch, true);
      element.removeEventListener("input", onInput, true);
      form.current = null;
    };
  }, []);

  /** On its way to the server. If that works out, there is nothing to ask about, even while the next page loads. */
  const sent = useCallback(() => {
    state.current = "sent";
  }, []);
  /** It was refused, so everything in it is still to be saved. */
  const refused = useCallback(() => {
    state.current = "touched";
  }, []);
  /** Saved, and still on the page: what it says now is where it starts from. */
  const settled = useCallback(() => {
    if (!form.current) return;
    saved.current = formText(form.current.elements as Iterable<Entry>);
    state.current = "untouched";
  }, []);

  return { ref, sent, refused, settled };
}
