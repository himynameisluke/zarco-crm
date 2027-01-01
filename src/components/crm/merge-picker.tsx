"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { EntityPicker } from "@/components/kit/entity-picker";

import type { Listed } from "./actions";

/** Chooses the record to merge with, and goes on to compare the two. */
export function MergePicker({ kind, entity, keepId }: { kind: "contact" | "organization"; entity: Listed; keepId: string }) {
  const router = useRouter();
  const [same, setSame] = useState(false);
  return (
    <>
      <EntityPicker
        kind={kind}
        onChange={(option) => {
          setSame(option?.id === keepId);
          if (option && option.id !== keepId) router.push(`/${entity}/merge?keep=${keepId}&other=${option.id}`);
        }}
      />
      {same ? (
        <p role="alert" className="mt-1.5 text-[12.5px] text-crit-text">
          That is the same record. Choose the other one.
        </p>
      ) : null}
    </>
  );
}
