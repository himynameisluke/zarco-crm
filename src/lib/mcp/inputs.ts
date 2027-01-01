import { z } from "zod";

import { dateField } from "@/lib/forms";

// Parts of a tool's input that several tools share. Pure, so it can be tested.

/** A web address. Only http and https: anything else, such as "javascript:", would be stored as a link to run code. */
export const webAddress = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((v) => /^https?:\/\//i.test(v), "Use an address that starts with https://");

/** YYYY-MM-DD, and a day that exists: 30 February has the right shape too. */
export const dateInput = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((v) => dateField.safeParse(v).success, "That date does not exist");

export const ownerIdInput = z
  .string()
  .uuid()
  .optional()
  .describe("Who looks after it: an id from list_team_members. The connected person if left out.");

/** What an update tool answers when it was given nothing to change. Saying "updated" would be untrue. */
export const NOTHING_TO_CHANGE = {
  error: "no_fields",
  message: "No fields to change were given, so nothing was changed. Pass at least one.",
};

/** The fields that were given, without the ones that were left out. Text left empty is stored as nothing. */
export function givenFields<T extends Record<string, unknown>>(patch: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(patch)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, typeof value === "string" ? value.trim() || null : value]),
  ) as Partial<T>;
}
