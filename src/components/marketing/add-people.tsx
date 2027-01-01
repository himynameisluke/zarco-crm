"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import {
  addContactToList,
  addFromList,
  addPastedToList,
  previewPaste,
  type PastePreview,
} from "@/app/(app)/lists/actions";
import { EntityPicker } from "@/components/kit/entity-picker";
import { people } from "@/lib/marketing/figures";
import { cn } from "@/lib/utils";

const WAYS = [
  { id: "pick", label: "Pick people" },
  { id: "paste", label: "Paste addresses" },
  { id: "list", label: "From another list" },
] as const;

/** Three ways to put people on a fixed list. */
export function AddPeople({ listId, otherLists }: { listId: string; otherLists: Array<{ id: string; name: string }> }) {
  const [way, setWay] = useState<(typeof WAYS)[number]["id"]>("pick");
  const [pending, startTransition] = useTransition();
  // A new key empties the picker, ready for the next person.
  const [round, setRound] = useState(0);

  const run = (action: () => Promise<{ error?: string; message?: string }>, onDone?: () => void) =>
    startTransition(async () => {
      const result = await action();
      if (result.error) toast.error(result.error);
      else {
        toast.success(result.message);
        onDone?.();
      }
    });

  return (
    <div className="grid gap-3">
      <div role="group" aria-label="How to add people" className="flex flex-wrap gap-1">
        {WAYS.map((w) => (
          <button
            key={w.id}
            type="button"
            aria-pressed={w.id === way}
            onClick={() => setWay(w.id)}
            className={cn("btn btn-ghost btn-sm", w.id === way && "bg-sunken text-ink")}
          >
            {w.label}
          </button>
        ))}
      </div>
      {way === "pick" ? (
        <div>
          <EntityPicker
            key={round}
            kind="contact"
            placeholder="Find someone to add"
            disabled={pending}
            onChange={(contact) => {
              if (contact) run(() => addContactToList(listId, contact.id), () => setRound((n) => n + 1));
            }}
          />
          <p className="mt-1.5 text-[12.5px] text-ink-3">
            To add many at once, tick them in Contacts and choose Add to list.
          </p>
        </div>
      ) : null}
      {way === "paste" ? <Paste listId={listId} pending={pending} run={run} /> : null}
      {way === "list" ? <FromList listId={listId} lists={otherLists} pending={pending} run={run} /> : null}
    </div>
  );
}

type Run = (action: () => Promise<{ error?: string; message?: string }>, onDone?: () => void) => void;

function Paste({ listId, pending, run }: { listId: string; pending: boolean; run: Run }) {
  const [text, setText] = useState("");
  const [create, setCreate] = useState(true);
  const [preview, setPreview] = useState<PastePreview>();

  useEffect(() => {
    if (!text.trim()) return;
    let current = true;
    const timer = setTimeout(async () => {
      const result = await previewPaste(text).catch(() => undefined);
      if (current) setPreview(result);
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [text]);

  const shown = text.trim() ? preview : undefined;
  const total = shown ? shown.known + (create ? shown.unknown : 0) : 0;
  return (
    <div className="grid gap-2.5">
      <textarea
        className="input"
        rows={5}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Email addresses"
        placeholder={"jo@example.co.uk\nAl Brown <al@example.co.uk>"}
      />
      {shown ? (
        <div className="grid gap-1.5 text-[13px] text-ink-3" aria-live="polite">
          <p>
            {shown.known} {shown.known === 1 ? "is" : "are"} in your contacts
            {shown.unknown > 0 ? `, ${shown.unknown} ${shown.unknown === 1 ? "is" : "are"} not` : ""}.
            {shown.tooMany ? " That is as many as can be added in one go. Paste the rest afterwards." : ""}
          </p>
          {shown.unknown > 0 ? (
            <label className="flex items-center gap-2 text-ink">
              <input type="checkbox" checked={create} onChange={(e) => setCreate(e.target.checked)} className="size-4" />
              Add {shown.unknown === 1 ? "that one" : `those ${shown.unknown}`} as new contacts
            </label>
          ) : null}
          {shown.unreadable.length > 0 ? (
            <p>
              No address in: {shown.unreadable.slice(0, 5).map((u) => `“${u}”`).join(", ")}
              {shown.unreadable.length > 5 ? ` and ${shown.unreadable.length - 5} more` : ""}
            </p>
          ) : null}
        </div>
      ) : null}
      <button
        type="button"
        className="btn justify-self-start"
        disabled={pending || total === 0}
        onClick={() => run(() => addPastedToList(listId, text, create), () => setText(""))}
      >
        {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
        {total > 0 ? `Add ${people(total)}` : "Add them"}
      </button>
    </div>
  );
}

function FromList({ listId, lists, pending, run }: { listId: string; lists: Array<{ id: string; name: string }>; pending: boolean; run: Run }) {
  const [from, setFrom] = useState("");
  if (lists.length === 0) return <p className="text-[13.5px] text-ink-3">There is no other list to copy from.</p>;
  return (
    <div className="grid gap-1.5">
      <div className="flex gap-2">
        <select className="input" aria-label="List to copy from" value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">Choose a list</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn"
          disabled={pending || !from}
          onClick={() => run(() => addFromList(listId, from), () => setFrom(""))}
        >
          Add everyone
        </button>
      </div>
      <p className="text-[12.5px] text-ink-3">Copies who is on it now. Later changes to that list do not follow.</p>
    </div>
  );
}
