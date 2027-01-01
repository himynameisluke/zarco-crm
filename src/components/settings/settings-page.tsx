import type { ReactNode } from "react";

import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";

import { ShowCurrentTab } from "./show-current-tab";

/** Every settings page, in the order of their tabs. */
export const SETTINGS_TABS = [
  { id: "profile", label: "You", href: "/settings/profile" },
  { id: "workspace", label: "Company details", href: "/settings/workspace" },
  { id: "team", label: "Team", href: "/settings/team" },
  { id: "integrations", label: "Connections", href: "/settings/integrations" },
  { id: "fields", label: "Custom fields", href: "/settings/fields" },
  { id: "projects", label: "Project templates", href: "/settings/projects" },
  { id: "mcp", label: "AI access", href: "/settings/mcp" },
  { id: "history", label: "History", href: "/settings/history" },
] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

/** The frame round a settings page: the tabs, and a narrow column of cards. */
export function SettingsPage({
  tab,
  actions,
  children,
}: {
  tab: SettingsTab;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const current = SETTINGS_TABS.find((t) => t.id === tab);
  return (
    <>
      {current ? <ShowCurrentTab href={current.href} /> : null}
      <Topbar
        crumbs={[{ label: "Settings" }]}
        tabs={SETTINGS_TABS.map((t) => ({ ...t, active: t.id === tab }))}
        actions={actions}
      />
      <Page width="narrow" className="grid content-start gap-4">
        {children}
      </Page>
    </>
  );
}
