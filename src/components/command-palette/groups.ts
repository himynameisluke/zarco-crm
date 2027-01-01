import { Plus, Search, type LucideIcon } from "lucide-react";

import { NAV_GROUPS, SETTINGS_ITEM } from "@/components/nav/nav-items";
import { KIND_LABELS, type SearchHit } from "@/lib/search/records";
import type { Suggestions } from "@/lib/search/suggestions";
import { fold } from "@/lib/search/text";

import { KIND_ICONS } from "./kind-icon";

// What the palette lists for what has been typed. Pure.

export type PaletteItem = { id: string; label: string; detail?: string; icon: LucideIcon; href: string };
export type PaletteGroup = { heading: string; items: PaletteItem[] };

const ACTIONS: PaletteItem[] = [
  { id: "new-contact", label: "New contact", icon: Plus, href: "/contacts/new" },
  { id: "new-company", label: "New company", icon: Plus, href: "/organizations/new" },
  { id: "new-deal", label: "New deal", icon: Plus, href: "/deals/new" },
  { id: "new-task", label: "Add task", icon: Plus, href: "/tasks" },
  { id: "new-quote", label: "New quote", icon: Plus, href: "/quotes/new" },
];

const PAGES: PaletteItem[] = [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS_ITEM].map(({ href, label, icon }) => ({
  id: `page-${href}`,
  label,
  icon,
  href,
}));

const fromHit = (hit: SearchHit): PaletteItem => ({
  id: `${hit.kind}-${hit.id}`,
  label: hit.title,
  detail: hit.detail,
  icon: KIND_ICONS[hit.kind],
  href: hit.href,
});

/** `found` is null until the server has answered for this text. */
export function paletteGroups(typed: string, found: Suggestions | null): PaletteGroup[] {
  const query = fold(typed).trim();
  if (!query) {
    return withItems([
      { heading: "Recent", items: (found?.recent ?? []).map(fromHit) },
      { heading: "Create", items: ACTIONS },
      { heading: "Go to", items: PAGES },
    ]);
  }

  const text = typed.trim();
  // "deals" or "new d" is somebody asking for a page, so those come first. One
  // letter is the start of too much to tell.
  const startsWith = (item: PaletteItem) => query.length > 1 && fold(item.label).startsWith(query);
  return withItems([
    { heading: "Go to", items: PAGES.filter(startsWith) },
    { heading: "Create", items: ACTIONS.filter(startsWith) },
    ...(found?.groups ?? []).map(({ kind, total, hits }) => ({
      heading: KIND_LABELS[kind].many + (total > hits.length ? `, ${hits.length} of ${total.toLocaleString("en-GB")}` : ""),
      items: hits.map(fromHit),
    })),
    {
      heading: "Search",
      items: [
        { id: "all", label: `See all results for “${text}”`, icon: Search, href: `/search?q=${encodeURIComponent(text)}` },
      ],
    },
  ]);
}

const withItems = (groups: PaletteGroup[]) => groups.filter((g) => g.items.length > 0);
