"use client";

import { useTransition } from "react";
import { Archive, ArchiveRestore } from "lucide-react";
import { toast } from "sonner";

import { archiveThread } from "@/app/(app)/inbox/actions";

/** Archives a conversation, or brings it back, and offers to undo that. */
export async function archiveWithUndo(threadId: string, archive: boolean): Promise<boolean> {
  const { error } = await archiveThread(threadId, archive);
  if (error) {
    toast.error(error);
    return false;
  }
  toast.success(archive ? "Archived" : "Back in the inbox", {
    action: {
      label: "Undo",
      onClick: async () => {
        const undone = await archiveThread(threadId, !archive);
        if (undone.error) toast.error(undone.error);
      },
    },
  });
  return true;
}

/** The archive button at the end of a row, shown when the row is pointed at or reached by keyboard. */
export function RowArchiveButton({ threadId, archived, who }: { threadId: string; archived: boolean; who: string }) {
  const [pending, start] = useTransition();
  const label = archived ? "Bring back to the inbox" : "Archive";
  return (
    <button
      type="button"
      data-archive
      disabled={pending}
      aria-label={`${label}: ${who}`}
      title={label}
      onClick={() => start(async () => void (await archiveWithUndo(threadId, !archived)))}
      className="btn btn-ghost btn-icon mr-2 shrink-0 self-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden"
    >
      {archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
    </button>
  );
}
