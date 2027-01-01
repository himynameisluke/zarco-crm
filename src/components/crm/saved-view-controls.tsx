"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Bookmark, ChevronDown } from "lucide-react";
import { toast } from "sonner";

import { Field, FormError } from "@/components/kit/form";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { SavedView } from "@/lib/crm/views-saved";

import { createView, deleteView, updateView, type Listed } from "./actions";

type SavedViewControlsProps = {
  entity: Listed;
  /** The list as it is now. */
  query: string;
  /** The view that is open, if any. */
  view: SavedView | null;
  path: string;
};

/** Saves the list as a view, or changes the view that is open. */
export function SavedViewControls({ entity, query, view, path }: SavedViewControlsProps) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"new" | "edit" | "delete" | null>(null);
  const [pending, startTransition] = useTransition();
  const changed = view !== null && view.query !== query;

  function saveChanges() {
    if (!view) return;
    startTransition(async () => {
      const result = await updateView(entity, view.id, { query });
      if (result.error) toast.error(result.error);
      else toast.success(`${view.name} now shows this list`);
    });
  }

  if (!view) {
    return query ? (
      <>
        <button type="button" className="btn btn-ghost" onClick={() => setDialog("new")}>
          <Bookmark size={15} aria-hidden /> Save view
        </button>
        <ViewDialog
          open={dialog === "new"}
          title="Save this view"
          confirmLabel="Save view"
          onClose={() => setDialog(null)}
          onSave={async (name, shared) => {
            const result = await createView(entity, { name, shared, query });
            if (result.id) router.push(`${path}?${query}&view=${result.id}`);
            return result.error;
          }}
        />
      </>
    ) : null;
  }

  const mayShare = view.canRemove;
  return (
    <>
      {changed ? (
        <button type="button" className="btn" disabled={pending} onClick={saveChanges}>
          Save changes to view
        </button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger className="btn btn-ghost">
          View <ChevronDown size={14} aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={() => setDialog("edit")}>{mayShare ? "Rename or share" : "Rename"}</DropdownMenuItem>
          {changed ? <DropdownMenuItem onClick={() => setDialog("new")}>Save as a new view</DropdownMenuItem> : null}
          {view.canRemove ? (
            <DropdownMenuItem variant="destructive" onClick={() => setDialog("delete")}>
              Delete view
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <ViewDialog
        open={dialog === "edit"}
        title={mayShare ? "Rename or share" : "Rename"}
        confirmLabel="Save"
        name={view.name}
        shared={view.shared}
        fixed={!mayShare}
        onClose={() => setDialog(null)}
        onSave={async (name, shared) => (await updateView(entity, view.id, mayShare ? { name, shared } : { name })).error}
      />
      <ViewDialog
        open={dialog === "new"}
        title="Save as a new view"
        confirmLabel="Save view"
        onClose={() => setDialog(null)}
        onSave={async (name, shared) => {
          const result = await createView(entity, { name, shared, query });
          if (result.id) router.push(`${path}?${query}&view=${result.id}`);
          return result.error;
        }}
      />
      <Dialog open={dialog === "delete"} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete the view {view.name}?</DialogTitle>
          </DialogHeader>
          <p>
            {view.shared ? "It goes for everyone in the team. " : ""}The {entity === "contacts" ? "contacts" : "companies"} in it
            are not touched.
          </p>
          <DialogFooter>
            <button type="button" className="btn" onClick={() => setDialog(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const result = await deleteView(entity, view.id);
                  if (result.error) return void toast.error(result.error);
                  setDialog(null);
                  router.push(path);
                })
              }
            >
              Delete view
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ViewDialog({
  open,
  title,
  confirmLabel,
  name = "",
  shared = false,
  fixed = false,
  onClose,
  onSave,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  name?: string;
  shared?: boolean;
  /** Whether it is shared is not theirs to change. */
  fixed?: boolean;
  onClose: () => void;
  /** Returns what went wrong, if anything. */
  onSave: (name: string, shared: boolean) => Promise<string | undefined>;
}) {
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(async () => {
      const problem = await onSave(String(data.get("name") ?? ""), data.get("shared") === "on");
      setError(problem);
      if (!problem) onClose();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <FormError>{error}</FormError>
          <Field label="Name" htmlFor="view-name">
            <input id="view-name" name="name" className="input" defaultValue={name} maxLength={60} autoFocus autoComplete="off" />
          </Field>
          {fixed ? (
            <p className="text-[13px] text-ink-3">
              Everyone in the team sees the new name. Whoever made this view, or an admin, can stop sharing it.
            </p>
          ) : (
            <label className="flex min-h-[40px] items-center gap-2.5 text-[13.5px]">
              <input type="checkbox" name="shared" defaultChecked={shared} className="size-4 accent-link" />
              Everyone in the team can see and change it
            </label>
          )}
          <DialogFooter>
            <button type="button" className="btn" disabled={pending} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? "Saving…" : confirmLabel}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
