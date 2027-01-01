import type { LinkTab } from "@/components/kit/link-tabs";

/** Campaigns and the two pages that go with them. */
export function campaignTabs(active: "campaigns" | "templates" | "opt-outs"): LinkTab[] {
  return [
    { id: "campaigns", label: "Campaigns", href: "/campaigns", active: active === "campaigns" },
    { id: "templates", label: "Templates", href: "/campaigns/templates", active: active === "templates" },
    { id: "opt-outs", label: "Opt-outs", href: "/campaigns/opt-outs", active: active === "opt-outs" },
  ];
}
