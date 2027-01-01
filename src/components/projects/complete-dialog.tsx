"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { openWork, type OpenWork } from "@/lib/projects/open-work";

/** Asks before a project with work still to do is marked as completed. */
export function CompleteDialog({
  name,
  work,
  onConfirm,
  onClose,
}: {
  name: string;
  work: OpenWork;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Complete {name}?</DialogTitle>
          <DialogDescription>
            It still has {openWork(work)}. They stay open, and you can reopen the project at any time.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            Complete project
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
