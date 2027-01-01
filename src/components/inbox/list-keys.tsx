"use client";

import { useRouter } from "next/navigation";

import { archiveWithUndo } from "./thread-actions";
import { useKeys } from "./use-keys";

const rows = () => [...document.querySelectorAll<HTMLAnchorElement>("a[data-thread]")];
/** The row that has the focus, whichever part of it that is. */
const current = () => {
  const row = document.activeElement?.closest("li");
  return rows().findIndex((a) => row?.contains(a));
};

/** J and K move through the list, E archives and R answers. The focus is the cursor, so Enter opens. */
export function ListKeys({ canArchive }: { canArchive: boolean }) {
  const router = useRouter();

  function move(step: number) {
    const all = rows();
    const at = current();
    const next = at === -1 ? (step > 0 ? 0 : all.length - 1) : Math.min(all.length - 1, Math.max(0, at + step));
    all[next]?.focus();
    all[next]?.scrollIntoView({ block: "nearest" });
  }

  async function archive() {
    const at = current();
    const row = rows()[at];
    // Only your own conversations have the button.
    if (!row?.dataset.thread || !row.closest("li")?.querySelector("[data-archive]")) return;
    const done = await archiveWithUndo(row.dataset.thread, row.dataset.archived === undefined);
    // The row goes, and the one that takes its place has the focus next.
    if (done) setTimeout(() => rows()[Math.min(at, rows().length - 1)]?.focus(), 100);
  }

  function reply() {
    const row = rows()[current()];
    if (row) router.push(`${row.getAttribute("href")}#reply`);
  }

  useKeys({ j: () => move(1), k: () => move(-1), e: () => void archive(), r: reply });

  return (
    <KeyHint
      keys={[
        ["J", "K", "move"],
        ["Enter", "open"],
        ...(canArchive ? [["E", "archive"]] : []),
        ["R", "reply"],
      ]}
    />
  );
}

/** What the keys do, for people with a keyboard. The last word of each group is its meaning. */
export function KeyHint({ keys }: { keys: string[][] }) {
  return (
    <p className="hidden flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-4 lg:flex pointer-coarse:hidden">
      {keys.map((group) => (
        <span key={group.at(-1)} className="flex items-center gap-1">
          {group.slice(0, -1).map((k) => (
            <kbd key={k} className="kbd">
              {k}
            </kbd>
          ))}
          {group.at(-1)}
        </span>
      ))}
    </p>
  );
}
