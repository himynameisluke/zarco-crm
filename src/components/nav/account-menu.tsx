"use client";

import { useTransition } from "react";
import { Check, ChevronsUpDown, FlaskConical, Loader2, LogOut, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";

import { signOut } from "@/app/(auth)/actions";
import { mayLeave } from "@/components/kit/unsaved";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { createDemoWorkspace, switchWorkspace } from "@/lib/workspace/actions";
import { canMakeDemo } from "@/lib/workspace/team-rules";
import { getInitials } from "@/lib/format";

export type WorkspaceOption = { id: string; name: string; type: "real" | "demo"; role: string };

type AccountMenuProps = {
  user: { name: string; email: string };
  workspaces: WorkspaceOption[];
  currentWorkspaceId: string;
};

/** Who is signed in, which workspace they are in, and the way out of both. */
export function AccountMenu({ user, workspaces, currentWorkspaceId }: AccountMenuProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const current = workspaces.find((w) => w.id === currentWorkspaceId);
  const leave = (how: () => Promise<void>) => {
    if (mayLeave()) startTransition(how);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={pending}
        aria-label={`Account: ${user.name}, ${current?.name ?? "no workspace"}`}
        className="flex w-full items-center gap-2.5 rounded-[var(--r-md)] px-2 py-1.5 text-left transition-colors hover:bg-white/55"
      >
        <span className="zk-avatar">{getInitials(...user.name.split(" "))}</span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[13.5px] font-semibold">{user.name}</span>
          <span className="block truncate text-[12px] text-ink-3">{current?.name}</span>
        </span>
        {pending ? (
          <Loader2 size={14} className="animate-spin text-ink-3" />
        ) : (
          <ChevronsUpDown size={14} className="text-ink-3" />
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" side="top" sideOffset={6} className="w-64">
        {/* base-ui throws if a label sits outside a group. */}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate font-normal text-ink-3">{user.email}</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => mayLeave() && router.push("/settings/profile")}>
            <UserRound size={15} /> Your profile
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {workspaces.map((w) => (
            <DropdownMenuItem
              key={w.id}
              onClick={() => {
                if (w.id !== currentWorkspaceId) leave(() => switchWorkspace(w.id));
              }}
            >
              <span className="flex-1 truncate">{w.name}</span>
              {w.id === currentWorkspaceId ? <Check size={15} /> : null}
            </DropdownMenuItem>
          ))}
          {canMakeDemo(workspaces) ? (
            <DropdownMenuItem onClick={() => leave(() => createDemoWorkspace())}>
              <FlaskConical size={15} /> Create a demo workspace
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => leave(() => signOut())}>
            <LogOut size={15} /> Sign out
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
