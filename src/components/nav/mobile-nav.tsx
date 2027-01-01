"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Search, X } from "lucide-react";

import { Wordmark } from "@/components/brand/sun-mark";
import { openCommandPalette } from "./sidebar";

/** Below the `md` breakpoint the sidebar becomes a bar with a drawer. */
export function MobileNav({ bell, children }: { bell?: ReactNode; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  // Following a link changes the path, which closes the drawer.
  const open = openedAt === pathname;

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <div className="flex h-13 shrink-0 items-center gap-1 px-2 md:hidden">
      <button
        type="button"
        className="btn btn-ghost btn-icon"
        aria-label="Open menu"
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

      <dialog
        ref={dialog}
        aria-label="Menu"
        onClose={() => setOpenedAt(null)}
        // A click on the dialog element itself is a click on its backdrop.
        onClick={(e) => e.target === e.currentTarget && setOpenedAt(null)}
        className="m-0 h-dvh max-h-none w-72 max-w-[85vw] bg-gradient-to-b from-sky to-sky-soft p-0 text-ink shadow-pop backdrop:bg-ink/35"
      >
        {children}
        <button
          type="button"
          className="btn btn-ghost btn-icon absolute top-2 right-2"
          aria-label="Close menu"
          onClick={() => setOpenedAt(null)}
        >
          <X size={20} />
        </button>
      </dialog>
    </div>
  );
}
