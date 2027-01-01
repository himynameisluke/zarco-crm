import type { Metadata } from "next";

import { Facts } from "@/components/kit/facts";
import { Section } from "@/components/kit/page";
import { SettingsPage } from "@/components/settings/settings-page";
import { requireUser } from "@/lib/auth";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { displayNameFromEmail } from "@/lib/workspace/display-name";
import { roleLabel } from "@/lib/workspace/team-rules";

import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = { title: "You" };

export default async function ProfilePage() {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();

  return (
    <SettingsPage tab="profile">
      <Section title="You">
        <Facts
          items={[
            { label: "Name", value: displayNameFromEmail(user.email ?? null) },
            { label: "Email", value: user.email },
            { label: "Role", value: roleLabel(workspace.role) },
          ]}
        />
        <p className="mt-3 text-[13px] text-ink-3">Your name comes from your email address. Neither can be changed here.</p>
      </Section>
      <Section
        title="Password"
        description="Changing it signs out your other devices and ends your AI connections, so nobody keeps access with the old one."
      >
        <ChangePasswordForm email={user.email ?? ""} />
      </Section>
    </SettingsPage>
  );
}
