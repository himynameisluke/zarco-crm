import { CommandPalette } from "@/components/command-palette/command-palette";
import { MobileNav } from "@/components/nav/mobile-nav";
import { Sidebar } from "@/components/nav/sidebar";
import { WorkspaceGuard } from "@/components/nav/workspace-guard";
import { NotificationBell } from "@/components/notifications/bell";
import { Toaster } from "@/components/ui/sonner";
import { requireUser } from "@/lib/auth";
import { getSidebarCounts } from "@/lib/nav/counts";
import { getNotifications } from "@/lib/notifications/queries";
import { listMyWorkspaces } from "@/lib/workspace/actions";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { displayNameFromEmail } from "@/lib/workspace/display-name";

/**
 * The frame round every signed-in page: navigation on a sky background, and
 * the page itself in one white panel. Each page renders a <Topbar> and then a
 * scrolling <Page>.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const [workspaces, counts, notifications] = await Promise.all([
    listMyWorkspaces(),
    getSidebarCounts(workspace.id, user.id),
    getNotifications(workspace.id, user.id),
  ]);

  const sidebar = {
    user: { name: displayNameFromEmail(user.email ?? null), email: user.email ?? "" },
    counts,
    workspaces,
    currentWorkspaceId: workspace.id,
  };

  return (
    <div className="flex h-dvh flex-col bg-gradient-to-b from-[#a9d8f9] to-sky-soft md:flex-row">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-surface px-3 py-2 font-semibold focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <aside className="hidden w-60 shrink-0 md:block">
        <Sidebar {...sidebar} bell={<NotificationBell {...notifications} />} />
      </aside>
      {/* A new one for each workspace, so that the drawer closes when they switch. */}
      <MobileNav key={workspace.id} bell={<NotificationBell {...notifications} />}>
        <Sidebar {...sidebar} />
      </MobileNav>
      <main
        id="main"
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas shadow-card md:my-2 md:mr-2 md:rounded-[18px]"
      >
        {workspace.type === "demo" ? (
          <p className="shrink-0 bg-petal-soft px-4 py-1.5 text-center text-[13px] font-medium">
            This is the demo workspace. Everything in it is made up, and nothing is sent from it.
          </p>
        ) : null}
        {children}
      </main>
      <CommandPalette />
      <WorkspaceGuard id={workspace.id} name={workspace.name} />
      <Toaster />
    </div>
  );
}
