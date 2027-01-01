"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import type { Listed } from "./actions";

const never = () => () => undefined;

/** The record before and after this one in the list you came from. Nothing if you did not come from one. */
export function StepLinks({ entity, id }: { entity: Listed; id: string }) {
  // Written by RecordTable. It does not change while this page is open.
  const stored = useSyncExternalStore(
    never,
    () => sessionStorage.getItem(`list:${entity}`),
    () => null,
  );
  const ids: string[] = stored ? JSON.parse(stored) : [];
  const at = ids.indexOf(id);
  if (at < 0 || ids.length < 2) return null;
  return (
    <span className="flex gap-1">
      <Step href={ids[at - 1] && `/${entity}/${ids[at - 1]}`} label="Previous in the list" icon={<ChevronLeft size={16} aria-hidden />} />
      <Step href={ids[at + 1] && `/${entity}/${ids[at + 1]}`} label="Next in the list" icon={<ChevronRight size={16} aria-hidden />} />
    </span>
  );
}

function Step({ href, label, icon }: { href: string | undefined; label: string; icon: React.ReactNode }) {
  return href ? (
    <Link href={href} className="btn btn-ghost btn-icon" aria-label={label} title={label}>
      {icon}
    </Link>
  ) : (
    <span className="btn btn-ghost btn-icon" aria-hidden aria-disabled>
      {icon}
    </span>
  );
}
