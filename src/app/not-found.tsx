import Link from "next/link";

import { SunMark } from "@/components/brand/sun-mark";
import { getSessionUser } from "@/lib/auth";

/** Seen by people outside the team too, such as a client with a mangled quote link. */
export default async function NotFound() {
  const user = await getSessionUser().catch(() => null);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-sky to-sky-soft p-4">
      <div className="w-full max-w-md rounded-[var(--r-xl)] bg-surface p-7 text-center shadow-pop">
        <SunMark size={48} className="mx-auto mb-4" />
        <h1 className="t-display text-[22px]">We could not find that page</h1>
        <p className="mt-2 text-ink-3">
          Check that the whole link was copied. If somebody sent it to you, ask them to send it again.
        </p>
        {user ? (
          <Link href="/" className="btn mt-5">
            Go to Home
          </Link>
        ) : null}
      </div>
    </main>
  );
}
