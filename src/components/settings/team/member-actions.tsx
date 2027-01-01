"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { remove, setRole } from "@/app/(app)/settings/team/actions";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { FormError } from "@/components/kit/form";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { WorkspaceRole } from "@/lib/workspace/current";
import { ROLES } from "@/lib/workspace/team-rules";

type Person = {
  id: string;
  name: string;
  role: WorkspaceRole;
  openDeals: number;
  openTasks: number;
  hasMailbox: boolean;
};

const plural = (n: number, noun: string) => `${n} open ${noun}${n === 1 ? "" : "s"}`;

export function ChangeRoleButton({ person, roles, isSelf }: { person: Person; roles: WorkspaceRole[]; isSelf: boolean }) {
  const [open, setOpen] = useState(false);
  const [role, pick] = useState(person.role);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function save() {
    setError(undefined);
    startTransition(async () => {
      const result = await setRole(person.id, role);
      if (result.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      toast.success(`${person.name} is now ${role === "member" ? "a" : "an"} ${role}`);
    });
  }

  function show() {
    pick(person.role);
    setError(undefined);
    setOpen(true);
  }

  return (
    <>
      <button type="button" className="btn btn-sm" aria-label={`Change ${person.name}’s role`} onClick={show}>
        Change role
      </button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{isSelf ? "Change your role" : `Change ${person.name}’s role`}</DialogTitle>
          </DialogHeader>
          <div role="radiogroup" aria-label="Role" className="grid gap-1">
            {ROLES.filter((r) => roles.includes(r.value)).map((r) => (
              <label key={r.value} className="flex cursor-pointer gap-3 rounded-lg p-2.5 hover:bg-sunken">
                <input
                  type="radio"
                  name="role"
                  value={r.value}
                  checked={role === r.value}
                  onChange={() => pick(r.value)}
                  className="mt-1 self-start"
                />
                <span>
                  <span className="block font-medium">{r.label}</span>
                  <span className="block text-[13px] text-ink-3">{r.can}</span>
                </span>
              </label>
            ))}
          </div>
          {isSelf && role !== person.role ? (
            <p className="text-[13px] text-ink-3">You cannot undo this yourself. Somebody else would have to.</p>
          ) : null}
          <FormError>{error}</FormError>
          <DialogFooter>
            <button type="button" className="btn" disabled={pending} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={pending || role === person.role}
              onClick={save}
            >
              {pending ? "Saving…" : "Save role"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RemoveButton({
  person,
  others,
  isSelf,
}: {
  person: Person;
  others: Array<{ id: string; name: string }>;
  isSelf: boolean;
}) {
  const [heir, setHeir] = useState(others[0]?.id ?? "");
  const work = `${plural(person.openDeals, "deal")} and ${plural(person.openTasks, "task")}`;
  return (
    <ConfirmButton
      action={() => remove(person.id, heir || null)}
      className="btn btn-sm"
      ariaLabel={isSelf ? "Leave the team" : `Remove ${person.name}`}
      title={isSelf ? "Leave the team?" : `Remove ${person.name}?`}
      confirmLabel={isSelf ? "Leave" : "Remove"}
      cancelLabel={isSelf ? "Stay" : undefined}
      successMessage={isSelf ? undefined : `${person.name} is out of the team`}
      description={
        <div className="grid gap-3">
          <p>
            {isSelf ? "You lose" : `${person.name} loses`} access straight away.
            {person.hasMailbox ? " The mailbox is disconnected and sequences running from it stop." : ""} AI
            connections are ended. Everything already in the CRM stays, and finished work keeps the same owner.
          </p>
          <div className="grid gap-1.5">
            <label htmlFor={`heir-${person.id}`} className="text-[13px] font-semibold text-ink-2">
              Who takes over {isSelf ? "your" : "their"} work?
            </label>
            <select
              id={`heir-${person.id}`}
              className="input text-ink"
              value={heir}
              onChange={(e) => setHeir(e.target.value)}
            >
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
              <option value="">Nobody for now</option>
            </select>
            <p className="text-[12.5px]">
              {work}, and the companies, contacts, contracts and projects {isSelf ? "you look" : "they look"} after.
            </p>
          </div>
        </div>
      }
    >
      {isSelf ? "Leave" : "Remove"}
    </ConfirmButton>
  );
}
