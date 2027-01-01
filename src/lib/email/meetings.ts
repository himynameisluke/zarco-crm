import type { EmailAddress } from "@/lib/db/schema";

import { cleanAddress, uniqueAddresses } from "./addresses";
import { matchMessage, outsiders, type Directory, type Us } from "./matching";
import type { StoredMeeting } from "./sync-state";

// Calendar events as Microsoft Graph describes them, and which of them are
// meetings with a customer. Pure.

type Attendee = { emailAddress?: { address?: string; name?: string } };

export type GraphEvent = {
  id: string;
  iCalUId?: string;
  subject?: string | null;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
  attendees?: Attendee[];
  organizer?: Attendee;
  isCancelled?: boolean;
  sensitivity?: string;
  responseStatus?: { response?: string };
  onlineMeeting?: { joinUrl?: string } | null;
};

/** No body, on purpose: what a meeting is for is between the people in it. */
export const EVENT_FIELDS =
  "id,iCalUId,subject,start,end,attendees,organizer,isCancelled,sensitivity,responseStatus,onlineMeeting";

export type Meeting = StoredMeeting & { contactIds: string[] };

const person = (a: Attendee | undefined): EmailAddress => ({
  email: cleanAddress(a?.emailAddress?.address ?? ""),
  name: a?.emailAddress?.name?.trim() || null,
});

export const eventPeople = (event: GraphEvent): EmailAddress[] =>
  uniqueAddresses([person(event.organizer), ...(event.attendees ?? []).map(person)]);

/** Graph gives times as asked for, in UTC, with seven decimals and no zone. */
function utc(time: string | undefined): string | null {
  const at = new Date(`${time?.slice(0, 19)}Z`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * The meeting, if it is one with somebody in the CRM. Not if it was called off
 * or turned down, or marked private in Outlook.
 */
export function readMeeting(event: GraphEvent, us: Us, directory: Directory): Meeting | null {
  if (event.isCancelled || event.responseStatus?.response === "declined") return null;
  if (event.sensitivity && event.sensitivity !== "normal") return null;
  const startsAt = utc(event.start?.dateTime);
  const endsAt = utc(event.end?.dateTime);
  if (!startsAt || !endsAt) return null;
  const [organizer, ...others] = eventPeople(event);
  if (!organizer) return null;
  const parties = { from: organizer, to: others, cc: [] };
  const match = matchMessage(parties, us, directory);
  if (!match) return null;
  const joinUrl = event.onlineMeeting?.joinUrl ?? "";
  return {
    id: event.iCalUId || event.id,
    title: event.subject?.trim().slice(0, 300).toWellFormed() || "Meeting",
    startsAt,
    endsAt,
    attendees: outsiders(parties, us).slice(0, 30),
    contactId: match.contactId,
    organizationId: match.organizationId,
    contactIds: match.contactIds,
    joinUrl: joinUrl.startsWith("https://") ? joinUrl : null,
  };
}

/** "With Claire Bennett and Gareth Lloyd, 45 minutes" */
export function describeMeeting(meeting: Pick<StoredMeeting, "attendees" | "startsAt" | "endsAt">): string {
  const names = meeting.attendees.map((a) => a.name || a.email);
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} others`] : names;
  const minutes = Math.round((Date.parse(meeting.endsAt) - Date.parse(meeting.startsAt)) / 60_000);
  const hours = minutes / 60;
  const length =
    minutes <= 0 || minutes >= 1440 ? "" : minutes < 60 ? `, ${minutes} minutes` : `, ${hours % 1 ? hours.toFixed(1) : hours} hour${hours === 1 ? "" : "s"}`;
  const list = shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0];
  return list ? `With ${list}${length}` : "";
}
