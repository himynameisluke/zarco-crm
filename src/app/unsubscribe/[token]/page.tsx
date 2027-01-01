import type { Metadata } from "next";

import { SunMark } from "@/components/brand/sun-mark";
import { SubmitButton } from "@/components/kit/form";
import { findSendByToken, recordEmailEvent } from "@/lib/email/events";
import { findSuppressed } from "@/lib/email/suppressions";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false } };

/**
 * Opt-out page for the people we email. It takes a button press, because mail
 * scanners open every link and would otherwise unsubscribe everybody.
 */
export default async function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const send = await findSendByToken(token);
  const done = send ? (await findSuppressed(send.workspaceId, [send.toEmail])).size > 0 : false;

  async function unsubscribe() {
    "use server";
    const found = await findSendByToken(token);
    if (found) {
      await recordEmailEvent(found, { type: "unsubscribed", externalId: `unsubscribe:${found.id}` });
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-sky to-sky-soft p-4">
      <div className="w-full max-w-md rounded-[var(--r-xl)] bg-surface p-7 text-center shadow-pop">
        <SunMark size={44} className="mx-auto mb-4" />
        {!send ? (
          <>
            <h1 className="t-display text-[22px]">This link is not valid</h1>
            <p className="mt-2 text-ink-3">Reply to the email instead and we will take you off the list.</p>
          </>
        ) : done ? (
          <>
            <h1 className="t-display text-[22px]">You are unsubscribed</h1>
            <p className="mt-2 text-ink-3">We will not send any more marketing email to {send.toEmail}.</p>
          </>
        ) : (
          <form action={unsubscribe}>
            <h1 className="t-display text-[22px]">Stop emails from us?</h1>
            <p className="mt-2 mb-5 text-ink-3">
              {send.toEmail} will get no more marketing email. We may still write about work you have
              with us.
            </p>
            <SubmitButton pendingLabel="Unsubscribing…">Unsubscribe</SubmitButton>
          </form>
        )}
      </div>
    </main>
  );
}
