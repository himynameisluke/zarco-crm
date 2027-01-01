"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Loader2, Merge, Tags, Trash2, UserRound, X } from "lucide-react";
import { toast } from "sonner";

import { Field, FormError } from "@/components/kit/form";
import { ContactBulkMarketing } from "@/components/marketing/contact-bulk-actions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { counted, MAX_SELECTION } from "@/lib/crm/views";

import { changeField, changeTags, selectAllMatching, type Listed } from "./actions";
import { DeleteButton } from "./delete-button";
import { TagInput } from "./tag-input";

type Option = { value: string; label: string };
export type BulkOptions = { owners: Option[]; stages: Option[]; tags: string[] };

type BulkBarProps = {
  entity: Listed;
  ids: string[];
  total: number;
  query: string;
  options: BulkOptions;
  onSelect: (ids: string[]) => void;
};

/** What can be done with the ticked rows. Stays in view while the list scrolls. */
export function BulkBar({ entity, ids, total, query, options, onSelect }: BulkBarProps) {
  const [pending, startTransition] = useTransition();
  const isContacts = entity === "contacts";
  const noun = (n: number) => (isContacts ? counted(n, "contact") : counted(n, "company", "companies"));
  const clear = () => onSelect([]);

  function set(field: "owner" | "stage", value: string | null) {
    startTransition(async () => {
      const result = await changeField({ entity, ids, field, value });
      if (result.error) toast.error(result.error);
      else {
        toast.success(`${noun(result.changed ?? 0)} changed`);
        clear();
      }
    });
  }

  function selectAll() {
    startTransition(async () => {
      const all = await selectAllMatching(entity, query);
      onSelect(all);
      if (all.length < total) toast.info(`The first ${noun(all.length)} are selected, in the order of the list`);
    });
  }

  return (
    <div className="pointer-events-none sticky bottom-3 z-30 mt-3 flex justify-center">
      <div
        role="region"
        aria-label="Selected rows"
        className="pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-lg bg-surface p-2 shadow-pop"
      >
        <p className="px-2 text-[13.5px] font-semibold" aria-live="polite">
          {ids.length.toLocaleString("en-GB")} selected
        </p>
        {ids.length < Math.min(total, MAX_SELECTION) ? (
          <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={selectAll}>
            Select {total > MAX_SELECTION ? "the first" : "all"} {Math.min(total, MAX_SELECTION).toLocaleString("en-GB")}
          </button>
        ) : null}
        <BulkMenu
          label="Owner"
          icon={<UserRound size={15} aria-hidden />}
          disabled={pending}
          options={[...options.owners, { value: "", label: "Nobody" }]}
          onChoose={(value) => set("owner", value || null)}
        />
        <BulkMenu
          label={isContacts ? "Stage" : "Kind"}
          disabled={pending}
          options={options.stages}
          onChoose={(value) => set("stage", value)}
        />
        <TagsButton entity={entity} ids={ids} suggestions={options.tags} what={noun(ids.length)} onDone={clear} />
        {isContacts ? <ContactBulkMarketing contactIds={ids} onDone={clear} /> : null}
        {ids.length === 2 ? (
          <Link className="btn btn-sm" href={`/${entity}/merge?keep=${ids[0]}&other=${ids[1]}`}>
            <Merge size={15} aria-hidden /> Merge
          </Link>
        ) : null}
        <DeleteButton entity={entity} ids={ids} onDone={clear} className="btn btn-sm">
          <Trash2 size={15} aria-hidden /> Delete
        </DeleteButton>
        <button type="button" className="btn btn-sm btn-ghost btn-icon" aria-label="Clear the selection" onClick={clear}>
          {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <X size={15} aria-hidden />}
        </button>
      </div>
    </div>
  );
}

function BulkMenu({
  label,
  icon,
  disabled,
  options,
  onChoose,
}: {
  label: string;
  icon?: React.ReactNode;
  disabled: boolean;
  options: Option[];
  onChoose: (value: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="btn btn-sm" disabled={disabled}>
        {icon}
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top">
        {options.map((o) => (
          <DropdownMenuItem key={o.value} className="pointer-coarse:min-h-[40px]" onClick={() => onChoose(o.value)}>
            {o.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TagsButton({
  entity,
  ids,
  suggestions,
  what,
  onDone,
}: {
  entity: Listed;
  ids: string[];
  suggestions: string[];
  what: string;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [add, setAdd] = useState<string[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function save() {
    startTransition(async () => {
      const result = await changeTags({ entity, ids, add, remove });
      if (result.error) return setError(result.error);
      toast.success(result.changed ? `Tags changed on ${result.changed.toLocaleString("en-GB")}` : "They had those tags already");
      setOpen(false);
      onDone();
    });
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          setAdd([]);
          setRemove([]);
          setError(undefined);
          setOpen(true);
        }}
      >
        <Tags size={15} aria-hidden /> Tags
      </button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Change tags on {what}</DialogTitle>
            <DialogDescription>Press Enter after each tag. Other tags stay as they are.</DialogDescription>
          </DialogHeader>
          <FormError>{error}</FormError>
          <Field label="Add" htmlFor="bulk-add-tags">
            <TagInput id="bulk-add-tags" suggestions={suggestions} onChange={setAdd} placeholder="Tags to add" />
          </Field>
          <Field label="Take off" htmlFor="bulk-remove-tags">
            <TagInput id="bulk-remove-tags" suggestions={suggestions} onChange={setRemove} placeholder="Tags to take off" />
          </Field>
          <DialogFooter>
            <button type="button" className="btn" disabled={pending} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={pending || add.length + remove.length === 0}
              onClick={save}
            >
              {pending ? "Saving…" : "Change tags"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
