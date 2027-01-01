"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search } from "lucide-react";

import { cn } from "@/lib/utils";
import { Wordmark } from "@/components/brand/sun-mark";
import { AccountMenu } from "./account-menu";
import { NAV_GROUPS, SETTINGS_ITEM, type NavItem, type SidebarCounts } from "./nav-items";
import type { WorkspaceOption } from "./account-menu";

export type { SidebarCounts };

const PALETTE_EVENT = "zarco:command-palette:open";

export function openCommandPalette() {
  window.dispatchEvent(new Event(PALETTE_EVENT));
}

/** Runs `listener` when something asks for the search window. Returns how to stop. */
export function onCommandPaletteOpen(listener: () => void): () => void {
  window.addEventListener(PALETTE_EVENT, listener);
  return () => window.removeEventListener(PALETTE_EVENT, listener);
}

function NavLink({ item, counts }: { item: NavItem; counts: SidebarCounts }) {
  const pathname = usePathname();
  const active =
    item.href === "/"
      ? pathname === "/"
      : pathname === item.href || pathname.startsWith(`${item.href}/`);
  const count = item.count ? (counts[item.count] ?? 0) : 0;
  const Icon = item.icon;
  const link = useRef<HTMLAnchorElement>(null);
  // The menu is taller than a small laptop's screen, and the page you are on can be at the bottom of it.
  useEffect(() => {
    if (active) link.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <Link
      ref={link}
      href={item.href}
      className={cn("nav-item", active && "--active")}
      aria-current={active ? "page" : undefined}
    >
      <Icon className="ni-ico" size={17} strokeWidth={1.9} aria-hidden />
      <span className="truncate">{item.label}</span>
      {count > 0 ? <span className="ni-count">{count > 99 ? "99+" : count}</span> : null}
    </Link>
  );
}

type SidebarProps = {
  user: { name: string; email: string };
  counts: SidebarCounts;
  workspaces: WorkspaceOption[];
  currentWorkspaceId: string;
  /** The notifications bell, which the layout loads. */
  bell?: React.ReactNode;
};

export function Sidebar({ user, counts, workspaces, currentWorkspaceId, bell }: SidebarProps) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between pr-2 pl-4">
        <Link href="/" aria-label="Zarco CRM home" className="rounded-md">
          <Wordmark />
        </Link>
        {bell}
      </div>

      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={openCommandPalette}
          className="flex h-9 w-full items-center gap-2 rounded-[var(--r-md)] bg-white/55 px-2.5 text-[13.5px] text-ink-3 transition-colors hover:bg-white/80 pointer-coarse:h-10"
        >
          <Search size={15} aria-hidden />
          <span className="flex-1 text-left">Search</span>
          <span className="kbd border-transparent bg-white/70">⌘K</span>
        </button>
      </div>

      <nav aria-label="Main" className="flex-1 space-y-4 overflow-y-auto px-3 py-2">
        {NAV_GROUPS.map((group, i) => (
          <div key={group.label ?? i}>
            {group.label ? (
              <h2 className="px-2.5 pb-1 text-[12px] font-semibold text-ink-3">{group.label}</h2>
            ) : null}
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.href}>
                  <NavLink item={item} counts={counts} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 space-y-0.5 p-3 pt-2">
        <NavLink item={SETTINGS_ITEM} counts={counts} />
        <AccountMenu
          user={user}
          workspaces={workspaces}
          currentWorkspaceId={currentWorkspaceId}
        />
      </div>
    </div>
  );
}
