// An email we send can end three ways: it went, it did not go, or nobody knows,
// because the answer never came. Pure.
//
// The third is kept as "sent" with the reason beside it. So it is never sent
// again by itself, an answer to it is still recognised, and it counts towards
// the daily limit, as it may well have gone. unconfirmed.ts clears the reason
// once something shows that it did.

export const isUnconfirmed = (send: { status: string; failureReason: string | null }): boolean =>
  send.status === "sent" && send.failureReason !== null;

/** Said wherever an open is. It is a picture being fetched, and that is not always a person reading. */
export const OPEN_IS_AN_ESTIMATE =
  "An estimate: a mail app can open it by itself, and so can you by looking in Sent Items.";

const LOOK = "Look in Sent Items before sending it again.";

/** What an email in that state says. `service` is who was asked to send it. */
export const noAnswer = (service: "mailbox" | "resend"): string =>
  service === "mailbox" ? `Microsoft did not confirm that it went. ${LOOK}` : "Resend did not confirm that it went. Look in its list of emails before sending it again.";

export const interrupted = (service: "mailbox" | "resend"): string =>
  service === "mailbox"
    ? `The CRM was interrupted while sending it, so it may have gone. ${LOOK}`
    : "The CRM was interrupted while sending it, so it may have gone. Look in Resend's list of emails before sending it again.";
