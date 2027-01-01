import "server-only";

import type { FormState } from "@/lib/forms";

import { ProjectError } from "./writes";

/** A ProjectError as a form shows it. Anything else is a fault of ours, and is thrown on. */
export function refusal(error: unknown): NonNullable<FormState> {
  if (!(error instanceof ProjectError)) throw error;
  return { error: error.message, fieldErrors: error.field ? { [error.field]: error.message } : undefined };
}
