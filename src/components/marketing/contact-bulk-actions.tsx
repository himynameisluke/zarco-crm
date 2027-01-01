"use client";

import { useState, useTransition } from "react";
import { ListPlus, Loader2, Route } from "lucide-react";
import { toast } from "sonner";

import { addContactsToList, fixedLists } from "@/app/(app)/lists/actions";
import { runningSequences, startContacts } from "@/app/(app)/sequences/actions";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { people } from "@/lib/marketing/figures";
import type { StartAnswer, StartQuestion } from "@/lib/marketing/waiting";

import { StartPoints } from "./sequences/use-start";

type Choice = { id: string; name: string };
const NEW = "new";

/** "Add to list" and "Start sequence", for the contacts ticked in a list. */
export function ContactBulkMarketing({ contactIds, onDone }: { contactIds: string[]; onDone: () => void }) {
  const [open, setOpen] = useState<"list" | "sequence">();
  const [choices, setChoices] = useState<Choice[]>();
  const [chosen, setChosen] = useState("");
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string>();
  /** What to know before they start. The same button then goes through with it. */
  const [ask, setAsk] = useState<StartQuestion>();
  const [pending, startTransition] = useTransition();
  const who = people(contactIds.length);

  async function show(what: "list" | "sequence") {
    setOpen(what);
    setChoices(undefined);
    setChosen("");
    setNewName("");
    setAsk(undefined);
    setError(undefined);
    const found = await (what === "list" ? fixedLists() : runningSequences()).catch(() => null);
    setChoices(found ?? []);
    if (!found) setError("Could not load them. Close this and try again.");
    // With no lists there is only one thing to do.
    else if (what === "list" && found.length === 0) setChosen(NEW);
  }

  function go() {
    setError(undefined);
    startTransition(async () => {
      const result: StartAnswer =
        open === "sequence"
          ? await startContacts(chosen, contactIds, { confirmed: ask !== undefined })
          : await addContactsToList(chosen === NEW ? { newName } : { listId: chosen }, contactIds);
      if (result.ask) {
        setAsk(result.ask);
        return;
      }
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success(result.message);
      setOpen(undefined);
      onDone();
    });
  }

  const nothingRunning = open === "sequence" && choices?.length === 0;
  return (
    <>
      <button type="button" className="btn btn-sm" onClick={() => show("list")}>
        <ListPlus size={15} aria-hidden /> Add to list
      </button>
      <button type="button" className="btn btn-sm" onClick={() => show("sequence")}>
        <Route size={15} aria-hidden /> Start sequence
      </button>
      <Dialog open={open !== undefined} onOpenChange={(next) => !next && !pending && setOpen(undefined)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{open === "sequence" ? `Start ${who} on a sequence` : `Add ${who} to a list`}</DialogTitle>
            <DialogDescription>
              {open === "sequence"
                ? "Anyone who is in it already, has been through it before, has no address or has opted out is left out."
                : "Fixed lists only. Live lists choose their own people."}
            </DialogDescription>
          </DialogHeader>
          {choices === undefined ? (
            <Loader2 size={18} className="animate-spin text-ink-4" aria-label="Loading" />
          ) : nothingRunning ? (
            <p>No sequence is running. Start one in Sequences first.</p>
          ) : (
            <div className="grid gap-2">
              <select
                className="input"
                aria-label={open === "sequence" ? "Sequence" : "List"}
                value={chosen}
                onChange={(e) => {
                  setChosen(e.target.value);
                  setAsk(undefined);
                }}
              >
                <option value="">{open === "sequence" ? "Choose a sequence" : "Choose a list"}</option>
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                {open === "list" ? <option value={NEW}>A new list…</option> : null}
              </select>
              {chosen === NEW ? (
                <input
                  className="input"
                  aria-label="Name of the new list"
                  placeholder="Name of the new list"
                  maxLength={120}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              ) : null}
            </div>
          )}
          {ask ? (
            <div role="alert" className="rounded-md bg-warn-bg px-3 py-2 text-warn-text">
              <StartPoints points={ask.points} />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-crit-text">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <button type="button" className="btn" disabled={pending} onClick={() => setOpen(undefined)}>
              {nothingRunning ? "Close" : "Cancel"}
            </button>
            {nothingRunning ? null : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={pending || !chosen || (chosen === NEW && !newName.trim())}
                onClick={go}
              >
                {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
                {open === "sequence" ? (ask?.confirmLabel ?? `Start ${who}`) : `Add ${who}`}
              </button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
