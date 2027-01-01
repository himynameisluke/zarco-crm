"use client";

import { useId, useState } from "react";
import { X } from "lucide-react";

import { normaliseTags } from "@/lib/crm/vocabulary";

type TagInputProps = {
  /** The form field that carries the tags, separated by commas. */
  name?: string;
  id?: string;
  defaultValue?: readonly string[];
  /** Tags already in use, offered while typing. */
  suggestions?: readonly string[];
  onChange?: (tags: string[]) => void;
  placeholder?: string;
  autoFocus?: boolean;
};

/** Tags as chips. Enter or a comma adds one, Backspace takes off the last. */
export function TagInput({
  name,
  id,
  defaultValue = [],
  suggestions = [],
  onChange,
  placeholder = "Add a tag",
  autoFocus,
}: TagInputProps) {
  const listId = useId();
  const [tags, setTags] = useState(() => normaliseTags(defaultValue));
  const [text, setText] = useState("");

  function change(next: string[]) {
    setTags(next);
    onChange?.(next);
  }

  function add(input: string) {
    setText("");
    const next = normaliseTags([...tags, ...input.split(",")]);
    if (next.length !== tags.length) change(next);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && text.trim()) {
      e.preventDefault();
      add(text);
    } else if (e.key === "Backspace" && !text && tags.length > 0) {
      change(tags.slice(0, -1));
    }
  }

  return (
    <div className="input h-auto min-h-[var(--ctrl-h)] flex-wrap gap-1.5 py-1">
      {/* What is typed but not added yet counts too, so that Save does not lose it. */}
      {name ? <input type="hidden" name={name} value={[...tags, text].join(",")} /> : null}
      {tags.map((tag) => (
        <span key={tag} className="inline-flex h-6 items-center rounded-md border border-line bg-canvas pl-1.5 text-[12.5px] pointer-coarse:h-[36px]">
          <span className="max-w-48 truncate">{tag}</span>
          <button
            type="button"
            aria-label={`Remove the tag ${tag}`}
            onClick={() => change(tags.filter((t) => t !== tag))}
            className="grid h-full w-6 place-items-center text-ink-4 hover:text-ink pointer-coarse:w-[40px]"
          >
            <X size={13} />
          </button>
        </span>
      ))}
      <input
        id={id}
        list={listId}
        value={text}
        maxLength={200}
        autoFocus={autoFocus}
        autoComplete="off"
        placeholder={tags.length ? "" : placeholder}
        aria-label={id ? undefined : placeholder}
        onChange={(e) => (e.target.value.includes(",") ? add(e.target.value) : setText(e.target.value))}
        onKeyDown={onKeyDown}
        onBlur={() => text.trim() && add(text)}
        className="h-6 min-w-24 flex-1"
      />
      <datalist id={listId}>
        {suggestions
          .filter((s) => !tags.includes(s))
          .map((s) => (
            <option key={s} value={s} />
          ))}
      </datalist>
    </div>
  );
}
