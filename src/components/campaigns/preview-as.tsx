"use client";

import { usePathname, useRouter } from "next/navigation";

import { EntityPicker } from "@/components/kit/entity-picker";

/** Chooses whose copy to preview. Kept in the address, so the page can be shared as seen. */
export function PreviewAs({ person }: { person: { id: string; label: string } | null }) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <EntityPicker
      key={person?.id}
      kind="contact"
      defaultValue={person}
      required
      placeholder="Choose someone"
      onChange={(contact) => {
        if (contact) router.replace(`${pathname}?as=${contact.id}`, { scroll: false });
      }}
    />
  );
}
