import { SunMark } from "@/components/brand/sun-mark";

export default function QuoteNotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-sky to-sky-soft p-4">
      <div className="w-full max-w-md rounded-[var(--r-xl)] bg-surface p-7 text-center shadow-pop">
        <SunMark size={48} className="mx-auto mb-4" />
        <h1 className="t-display text-[22px]">This quote is not available</h1>
        <p className="mt-2 text-ink-3">
          It may have been withdrawn so that we can change it. Reply to the email the link came in and we
          will help. If you typed the link, check that all of it is there.
        </p>
      </div>
    </main>
  );
}
