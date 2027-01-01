import { db } from "@/lib/db";
import { people } from "@/lib/marketing/figures";
import { sendersOfStep } from "@/lib/marketing/sequences";
import type { CurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

type Props = { workspace: CurrentWorkspace; sequenceId: string; position: number };

/** Says, before somebody writes a step, in whose name it goes out besides their own. */
export async function ColleaguesSend({ workspace, sequenceId, position }: Props) {
  const [senders, members] = await Promise.all([sendersOfStep(db, sequenceId, position), getWorkspaceMembers(workspace.id)]);
  const others = senders.filter((s) => s.userId !== workspace.userId);
  if (others.length === 0) return null;
  const total = others.reduce((sum, s) => sum + s.people, 0);
  const names = others.map((s) => members.find((m) => m.id === s.userId)?.name ?? "somebody who has left");
  return (
    <p className="mb-4 rounded-lg bg-warn-bg px-4 py-3 text-[13.5px] text-warn-text">
      Colleagues added {people(total)} who will get this step. An email goes to them in the name of{" "}
      {new Intl.ListFormat("en-GB").format(names)}, so they are told when you change what it says.
    </p>
  );
}
