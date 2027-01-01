"use client";

import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { X } from "lucide-react";

import { findRecipients, recognise } from "@/app/(app)/inbox/compose-actions";
import { PersonAvatar } from "@/components/kit/avatar";
import { useResults } from "@/components/kit/use-results";
import { cleanAddress, isAddress, parseAddresses, uniqueAddresses } from "@/lib/email/addresses";
import type { Recipient } from "@/lib/email/send-mail";
import { awaitedChoice, nextRow } from "@/lib/search/choice";
import { sameText } from "@/lib/search/text";
import { cn } from "@/lib/utils";

/** A person on an email. `kind` is missing until we have looked them up. */
export type Person = Omit<Recipient, "kind"> & { kind?: Recipient["kind"] };

type RecipientFieldProps = {
  label: string;
  people: Person[];
  onChange: Dispatch<SetStateAction<Person[]>>;
  autoFocus?: boolean;
  /** Buttons at the end of the row: "Cc", "Bcc". */
  children?: React.ReactNode;
};

/** To, Cc or Bcc: finds contacts and colleagues by name, and takes any address typed or pasted. */
export function RecipientField({ label, people, onChange, autoFocus, children }: RecipientFieldProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const typed = text.trim();
  const chosen = new Set(people.map((p) => cleanAddress(p.email)));
  const available = (found: Recipient[]) => found.filter((f) => !chosen.has(f.email));
  const results = useResults({
    text: typed,
    search: findRecipients,
    enabled: typed !== "",
    onAwaited: (found) => {
      const left = available(found);
      const choice = awaitedChoice(left, (o) => o.email === cleanAddress(typed) || sameText(o.name ?? "", typed));
      if (choice) add([choice]);
      else if (left.length === 0) takeTyped(text);
    },
  });
  const options = available(results.found);
  const open = typed !== "" && options.length > 0;
  // A whole address is taken as it was typed, even if the list has a longer
  // one, so nothing in the list is marked unless it is that address.
  const first = isAddress(typed) && options[0]?.email !== cleanAddress(typed) ? -1 : 0;
  const active = results.settled ? (results.moved ?? first) : -1;

  // Say who the addresses that came from somewhere else belong to.
  const unnamed = people.filter((p) => !p.kind);
  const unnamedKey = unnamed.map((p) => p.email).join(" ");
  useEffect(() => {
    if (!unnamedKey) return;
    void recognise(unnamed.map(({ email, name }) => ({ email, name })))
      .then((known) =>
        onChange((now) => now.map((p) => (p.kind ? p : { ...p, ...known.find((k) => k.email === cleanAddress(p.email)) }))),
      )
      .catch(() => undefined);
    // `unnamedKey` stands for the list, which is a new one each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unnamedKey]);

  function add(more: Person[]) {
    onChange((now) => {
      const known = new Map([...now, ...more].map((p) => [cleanAddress(p.email), p]));
      return uniqueAddresses([...now, ...more]).map((a) => known.get(cleanAddress(a.email)) as Person);
    });
    setText("");
    results.dismiss();
    setProblem(undefined);
  }

  /** Takes what has been typed as one or more addresses. What is not an address stays to be put right. */
  function takeTyped(value: string): boolean {
    if (!value.trim()) return true;
    const { valid, invalid } = parseAddresses(value);
    if (valid.length > 0) add(valid);
    if (invalid.length === 0) return true;
    setText(invalid.join(", "));
    setProblem(`“${invalid.join(", ")}” is not an email address. Choose somebody from the list, or type the whole address.`);
    return false;
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // Enter that finishes a word in Japanese or Chinese is not a choice.
    if (e.nativeEvent.isComposing) return;
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      if (results.settled) results.moveTo(nextRow(active, options.length, e.key));
    } else if (e.key === "Enter" || (e.key === "Tab" && typed)) {
      // Never sends the email.
      e.preventDefault();
      if (options[active]) add([options[active]]);
      else if (results.settled || !typed || parseAddresses(text).invalid.length === 0) takeTyped(text);
      else results.wait();
    } else if ((e.key === "," || e.key === ";") && text.includes("@")) {
      e.preventDefault();
      takeTyped(text);
    } else if (e.key === "Backspace" && text === "" && people.length > 0) {
      onChange(people.slice(0, -1));
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      results.dismiss();
    }
  }

  return (
    <div className="relative border-b border-line">
      <div
        className="flex min-h-11 flex-wrap items-center gap-1.5 py-1.5"
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          input.current?.focus();
        }}
      >
        <label htmlFor={id} className="w-10 shrink-0 text-[13px] font-semibold text-ink-3">
          {label}
        </label>
        {people.map((p) => (
          <span
            key={p.email}
            title={p.email}
            className={cn(
              "inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border pr-1 pl-2.5 text-[13px]",
              p.kind === "unknown" ? "border-dashed border-line-2" : "border-line bg-sunken",
            )}
          >
            <span className="truncate">{p.name || p.email}</span>
            <button
              type="button"
              aria-label={`Remove ${p.name || p.email}`}
              className="grid size-5 place-items-center rounded-full text-ink-4 hover:bg-line hover:text-ink pointer-coarse:size-7"
              onClick={() => onChange(people.filter((q) => q !== p))}
            >
              <X size={13} />
            </button>
          </span>
        ))}
        <input
          ref={input}
          id={id}
          type="text"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={autoFocus}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          className="h-8 min-w-24 flex-1 bg-transparent outline-none placeholder:text-ink-4 pointer-coarse:text-[16px]"
          placeholder={people.length === 0 ? "Name or email address" : ""}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setProblem(undefined);
          }}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            if (!pasted.includes("@")) return;
            e.preventDefault();
            takeTyped(text + pasted);
          }}
          onBlur={() => text.includes("@") && takeTyped(text)}
        />
        {children}
      </div>
      {open ? (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute inset-x-0 top-full z-40 max-h-72 overflow-y-auto rounded-lg bg-surface p-1.5 shadow-pop"
        >
          {options.map((o, i) => (
            <li
              // Two people can share an address.
              key={`${o.email} ${o.name}`}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              // Before the field loses the focus, which would take the text as an address.
              onPointerDown={(e) => {
                e.preventDefault();
                add([o]);
              }}
              onPointerMove={() => results.moveTo(i)}
              className={cn("flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 pointer-coarse:py-2.5", i === active && "bg-sunken")}
            >
              <PersonAvatar name={o.name || o.email} size={26} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{o.name || o.email}</span>
                <span className="block truncate text-[12.5px] text-ink-3">{[o.email, o.detail].filter(Boolean).join(" · ")}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {problem ? (
        <p id={`${id}-problem`} role="alert" className="pb-2 pl-11.5 text-[12.5px] text-crit-text">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
