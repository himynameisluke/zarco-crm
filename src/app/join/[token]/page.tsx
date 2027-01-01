import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { signOutAndReturn } from "@/app/(auth)/actions";
import { SubmitButton } from "@/components/kit/form";
import { getSessionUser } from "@/lib/auth";
import { canCreateAccounts } from "@/lib/supabase/admin";
import { findInvite, type InviteForJoining } from "@/lib/workspace/invites";
import { roleLabel } from "@/lib/workspace/team-rules";

import { JoinForm, NewAccountForm } from "./join-forms";

export const metadata: Metadata = { title: "Join the team" };

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await findInvite(token);
  const user = await getSessionUser();

  if (!invite) {
    return (
      <Message title="This invite link does not work">
        Check that the whole link was copied. If it was replaced by a newer one, use that, or ask for another.
      </Message>
    );
  }
  if (invite.state === "accepted") {
    return (
      <Message title="This invite has been used">
        Each link works once. If it was you, <Link href="/" className="link">open the CRM</Link>.
      </Message>
    );
  }
  if (invite.state !== "pending") {
    return (
      <Message title={invite.state === "expired" ? "This invite has run out" : "This invite was cancelled"}>
        Ask {invite.invitedBy ?? "whoever invited you"} to send you a new link.
      </Message>
    );
  }

  if (user && user.email?.toLowerCase() !== invite.email) {
    return (
      <form action={signOutAndReturn.bind(null, `/join/${token}`)} className="grid gap-4">
        <Invitation invite={invite} />
        <p className="rounded-md bg-warn-bg px-3 py-2 text-[13.5px] text-warn-text">
          The invite is for {invite.email}, but you are signed in as {user.email}.
        </p>
        <SubmitButton pendingLabel="Signing out…">Sign out and carry on</SubmitButton>
      </form>
    );
  }

  return (
    <div className="grid gap-4">
      <Invitation invite={invite} />
      {user ? (
        <JoinForm token={token} />
      ) : invite.hasAccount ? (
        <>
          <p>You already have an account for {invite.email}. Sign in with it to join.</p>
          <Link
            href={`/login?${new URLSearchParams({ next: `/join/${token}`, email: invite.email })}`}
            className="btn btn-primary"
          >
            Sign in
          </Link>
        </>
      ) : canCreateAccounts() ? (
        <NewAccountForm token={token} email={invite.email} />
      ) : (
        <p role="alert" className="rounded-md bg-warn-bg px-3 py-2 text-[13.5px] text-warn-text">
          New accounts are not switched on yet. Tell {invite.invitedBy ?? "whoever invited you"}: the Team page says
          what is missing. Your link stays good.
        </p>
      )}
    </div>
  );
}

function Invitation({ invite }: { invite: InviteForJoining }) {
  return (
    <div>
      <h1 className="text-lg font-semibold">Join {invite.workspaceName}</h1>
      <p className="mt-0.5 text-ink-3">
        {invite.invitedBy ?? "Somebody in the team"} invited you to the CRM as{" "}
        {invite.role === "member" ? "a" : "an"} {roleLabel(invite.role).toLowerCase()}.
      </p>
    </div>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="mt-0.5 text-ink-3">{children}</p>
    </>
  );
}
