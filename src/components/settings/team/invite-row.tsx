"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { cancelInvite, makeNewLink } from "@/app/(app)/settings/team/actions";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Pill } from "@/components/kit/pill";

import { InviteLink } from "./invite-link";

type Props = {
  id: string;
  email: string;
  workspaceName: string;
  /** "Admin, invited by Alex, runs out on 3 Feb 2026" */
  detail: string;
  hasRunOut: boolean;
  canManage: boolean;
};

export function InviteRow({ id, email, workspaceName, detail, hasRunOut, canManage }: Props) {
  const [link, setLink] = useState<string>();
  const [pending, startTransition] = useTransition();

  function renew() {
    startTransition(async () => {
      const result = await makeNewLink(id);
      if ("error" in result) toast.error(result.error);
      else setLink(result.link);
    });
  }

  return (
    <li className="grid gap-3 border-t border-line-soft px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="flex items-center gap-2 font-medium [overflow-wrap:anywhere]">
            {email}
            {hasRunOut && !link ? <Pill tone="warn">Run out</Pill> : null}
          </p>
          <p className="text-[13px] text-ink-3">{detail}</p>
        </div>
        {canManage ? (
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm" disabled={pending} onClick={renew}>
              {pending ? "Making a link…" : "New link"}
            </button>
            <ConfirmButton
              action={cancelInvite.bind(null, id)}
              className="btn btn-sm"
              title={`Cancel the invite for ${email}?`}
              description="The link you sent stops working. You can invite them again."
              confirmLabel="Cancel invite"
              cancelLabel="Keep invite"
              successMessage="Invite cancelled"
            >
              Cancel invite
            </ConfirmButton>
          </div>
        ) : null}
      </div>
      {link ? <InviteLink link={link} email={email} workspaceName={workspaceName} /> : null}
    </li>
  );
}
