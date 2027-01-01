import type { Tone } from "@/components/kit/pill";

export type CampaignStatus = "draft" | "scheduled" | "sending" | "paused" | "sent" | "cancelled";

export const CAMPAIGN_STATUSES: Array<{ value: CampaignStatus; label: string; tone: Tone }> = [
  { value: "draft", label: "Draft", tone: "neutral" },
  { value: "scheduled", label: "Scheduled", tone: "info" },
  { value: "sending", label: "Sending", tone: "warn" },
  { value: "paused", label: "Paused", tone: "high" },
  { value: "sent", label: "Sent", tone: "ok" },
  { value: "cancelled", label: "Cancelled", tone: "neutral" },
];

export const campaignStatus = (status: CampaignStatus) =>
  CAMPAIGN_STATUSES.find((s) => s.value === status) ?? CAMPAIGN_STATUSES[0];
