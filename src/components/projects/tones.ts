import type { Tone } from "@/components/kit/pill";
import type {
  ProjectHealthLabelValue,
  ProjectRiskSeverityValue,
  ProjectStatusValue,
  TaskPriorityValue,
} from "@/lib/projects/labels";

export const STATUS_TONE: Record<ProjectStatusValue, Tone> = {
  not_started: "neutral",
  in_progress: "info",
  on_hold: "warn",
  completed: "ok",
};

export const HEALTH_TONE: Record<ProjectHealthLabelValue, Tone> = {
  on_track: "ok",
  at_risk: "warn",
  off_track: "crit",
};

export const SEVERITY_TONE: Record<ProjectRiskSeverityValue, Tone> = {
  low: "neutral",
  medium: "warn",
  high: "high",
  critical: "crit",
};

export const PRIORITY_TONE: Record<TaskPriorityValue, Tone> = {
  low: "neutral",
  normal: "neutral",
  high: "high",
  urgent: "crit",
};
