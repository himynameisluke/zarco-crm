import type { Metadata } from "next";

import { PersonAvatar } from "@/components/kit/avatar";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { SettingsPage } from "@/components/settings/settings-page";
import { InviteForm } from "@/components/settings/team/invite-form";
import { InviteRow } from "@/components/settings/team/invite-row";
import { ChangeRoleButton, RemoveButton } from "@/components/settings/team/member-actions";
import { formatDateShort } from "@/lib/format";
import { canCreateAccounts } from "@/lib/supabase/admin";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getOpenInvites } from "@/lib/workspace/invites";
import { getTeam } from "@/lib/workspace/team";
import { canManage, grantableRoles, roleLabel } from "@/lib/workspace/team-rules";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const workspace = await requireCurrentWorkspace();
  const roles = grantableRoles(workspace.role);
  const isAdmin = roles.length > 0;
  const [team, invites] = await Promise.all([
    getTeam(workspace.id),
    isAdmin ? getOpenInvites(workspace.id) : Promise.resolve([]),
  ]);

  return (
    <SettingsPage tab="team">
      {isAdmin && workspace.type === "real" ? (
        <Section title="Invite somebody" description="You get a link to send them. The CRM does not email it for you.">
          {canCreateAccounts() ? null : (
            <p role="alert" className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-[13.5px] text-warn-text">
              Only people who already have an account can use an invite. To let new people choose a password, set{" "}
              <code className="t-code">SUPABASE_SERVICE_ROLE_KEY</code> on the server. See docs/SETUP.md.
            </p>
          )}
          <InviteForm roles={roles} workspaceName={workspace.name} />
        </Section>
      ) : null}

      <Section
        title="Team"
        description={
          workspace.type === "demo"
            ? "A demo workspace is for you alone. Invite people to your own one."
            : isAdmin
              ? undefined
              : "Ask an owner or admin to invite somebody or change a role."
        }
        flush
      >
        <ul>
          {team.map((person) => {
            const isSelf = person.id === workspace.userId;
            const manageable = canManage(workspace.role, person.role);
            const forActions = { ...person, hasMailbox: person.mailbox === "active" };
            return (
              <li
                key={person.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line-soft px-4 py-3"
              >
                <PersonAvatar name={person.name} size={34} />
                <div className="min-w-0 flex-1 basis-48">
                  <p className="flex flex-wrap items-center gap-x-2 font-medium">
                    {person.name}
                    {isSelf ? <span className="font-normal text-ink-3">(you)</span> : null}
                    <Pill tone={person.role === "owner" ? "petal" : "neutral"}>{roleLabel(person.role)}</Pill>
                  </p>
                  <p className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">
                    {person.email}, joined {formatDateShort(person.joinedAt)}
                  </p>
                </div>
                {manageable ? (
                  <div className="flex gap-2">
                    <ChangeRoleButton person={forActions} roles={roles} isSelf={isSelf} />
                    <RemoveButton
                      person={forActions}
                      others={team.filter((p) => p.id !== person.id).map(({ id, name }) => ({ id, name }))}
                      isSelf={isSelf}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Section>

      {invites.length > 0 ? (
        <Section title="Waiting to join" flush>
          <ul>
            {invites.map((invite) => (
              <InviteRow
                key={invite.id}
                id={invite.id}
                email={invite.email}
                workspaceName={workspace.name}
                hasRunOut={invite.hasRunOut}
                canManage={roles.includes(invite.role)}
                detail={[
                  roleLabel(invite.role),
                  invite.invitedBy ? `invited by ${invite.invitedBy}` : null,
                  `${invite.hasRunOut ? "ran out" : "runs out"} on ${formatDateShort(invite.expiresAt)}`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              />
            ))}
          </ul>
        </Section>
      ) : null}
    </SettingsPage>
  );
}
