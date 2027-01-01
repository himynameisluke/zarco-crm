import type { LinkTab } from "@/components/kit/link-tabs";

export type InboxTab = "email" | "people" | "triage";

/** The three parts of the inbox, each with what is waiting in it. */
export function inboxTabs(active: InboxTab, counts: Record<InboxTab, number>): LinkTab[] {
  const tabs: { id: InboxTab; label: string; href: string }[] = [
    { id: "email", label: "Email", href: "/inbox" },
    { id: "people", label: "Suggested people", href: "/inbox/people" },
    { id: "triage", label: "To triage", href: "/inbox/triage" },
  ];
  return tabs.map((t) => ({ ...t, active: t.id === active, count: counts[t.id] || undefined }));
}
