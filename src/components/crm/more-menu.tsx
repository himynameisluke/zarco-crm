"use client";

import Link from "next/link";
import { MoreHorizontal } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type MenuLink = { label: string; href: string; /** A file, not a page. */ download?: boolean };

/** Links that are not needed often enough to have a button each. */
export function MoreMenu({ items }: { items: MenuLink[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="btn btn-icon" aria-label="More">
        <MoreHorizontal size={16} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item) => (
          <DropdownMenuItem key={item.href} asChild className="pointer-coarse:min-h-[40px]">
            {item.download ? (
              <a href={item.href} download>
                {item.label}
              </a>
            ) : (
              <Link href={item.href}>{item.label}</Link>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
