"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Search } from "lucide-react";

import { Wordmark } from "@/components/brand/sun-mark";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { onCommandPaletteOpen, openCommandPalette } from "./sidebar";

/**
 * Below the `md` breakpoint the sidebar becomes a bar with a drawer. The drawer
 * is the kit's own and not a native `<dialog>`: the browser puts those above
 * everything else, so the account menu would open behind it, out of reach.
 */
export function MobileNav({ bell, children }: { bell?: ReactNode; children: ReactNode }) {
  const pathname = usePathname();
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  // Following a link changes the path, which closes the drawer.
  const open = openedAt === pathname;

  useEffect(() => {
    const close = () => setOpenedAt(null);
    // The search box in the drawer opens a window of its own.
    const stop = onCommandPaletteOpen(close);
    // A phone turned on its side can be wide enough for the sidebar itself.
    const wide = window.matchMedia("(min-width: 768px)");
    wide.addEventListener("change", close);
    return () => {
      stop();
      wide.removeEventListener("change", close);
    };
  }, []);

  return (
    <div className="flex h-13 shrink-0 items-center gap-1 px-2 md:hidden">
      <button
        type="button"
        className="btn btn-ghost btn-icon"
        aria-label="Open menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpenedAt(pathname)}
      >
        <Menu size={20} />
      </button>
      <Link href="/" aria-label="Zarco CRM home" className="mr-auto">
        <Wordmark size={24} />
      </Link>
      <button
        type="button"
        className="btn btn-ghost btn-icon"
        aria-label="Search"
        onClick={openCommandPalette}
      >
        <Search size={19} />
      </button>
      {bell}

      <Sheet open={open} onOpenChange={(next) => setOpenedAt(next ? pathname : null)}>
        <SheetContent
          side="left"
          className="gap-0 bg-gradient-to-b from-sky to-sky-soft text-ink shadow-pop data-[side=left]:w-72 data-[side=left]:max-w-[85vw] data-[side=left]:border-r-0 *:data-[slot=sheet-close]:top-1.5"
          // A link to the page you are on changes nothing, so close it for that too.
          onClick={(e) => (e.target as Element).closest("a") && setOpenedAt(null)}
        >
          <SheetTitle className="sr-only">Menu</SheetTitle>
          {children}
        </SheetContent>
      </Sheet>
    </div>
  );
}
