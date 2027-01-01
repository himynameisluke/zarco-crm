"use client";

import { useState } from "react";
import { toast } from "sonner";

import { changeTags, type Listed } from "./actions";
import { TagInput } from "./tag-input";

/** A record's tags, added to and taken from where they stand. */
export function InlineTags({
  entity,
  id,
  tags,
  suggestions,
}: {
  entity: Listed;
  id: string;
  tags: string[];
  suggestions: string[];
}) {
  // What the input shows. Changes are worked out against this and not against
  // `tags`, so a tag that a colleague has added meanwhile is not taken off.
  const [listed, setListed] = useState(tags);
  // The input keeps its own text. After a failed save it has to start again.
  const [failures, setFailures] = useState(0);

  async function change(next: string[]) {
    setListed(next);
    const result = await changeTags({
      entity,
      ids: [id],
      add: next.filter((t) => !listed.includes(t)),
      remove: listed.filter((t) => !next.includes(t)),
    }).catch(() => ({ error: "That did not save. Try again." }));
    if (!result.error) return;
    toast.error(result.error);
    setListed(tags);
    setFailures((n) => n + 1);
  }

  return (
    <div className="grid gap-1">
      <label htmlFor="inline-tags" className="text-[12.5px] text-ink-3">
        Tags
      </label>
      <TagInput
        key={failures}
        id="inline-tags"
        defaultValue={listed}
        suggestions={suggestions}
        onChange={(next) => void change(next)}
      />
    </div>
  );
}
