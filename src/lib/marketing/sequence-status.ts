import type { Tone } from "@/components/kit/pill";

type Status<V extends string> = { value: V; label: string; tone: Tone };

export const SEQUENCE_STATUSES: Status<"draft" | "active" | "paused">[] = [
  { value: "draft", label: "Draft", tone: "neutral" },
  { value: "active", label: "Running", tone: "ok" },
  { value: "paused", label: "Paused", tone: "high" },
];

export const ENROLLMENT_STATUSES: Status<"active" | "replied" | "completed" | "stopped" | "failed">[] = [
  { value: "active", label: "In it now", tone: "info" },
  { value: "replied", label: "Replied", tone: "ok" },
  { value: "completed", label: "Finished", tone: "neutral" },
  { value: "stopped", label: "Stopped", tone: "warn" },
  { value: "failed", label: "Could not send", tone: "crit" },
];

export const statusOf = <V extends string>(statuses: Status<V>[], value: V): Status<V> =>
  statuses.find((s) => s.value === value) ?? statuses[0];
