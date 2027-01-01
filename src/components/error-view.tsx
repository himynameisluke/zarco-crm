import Link from "next/link";

import { SunMark } from "@/components/brand/sun-mark";

/** A full-page message for when there is nothing to show. */
export function ErrorView({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[60vh] flex-1 items-center justify-center p-6">
      <div className="max-w-md text-center">
        <SunMark size={48} className="mx-auto mb-4" />
        <h1 className="t-display text-[22px]">{title}</h1>
        <div className="mt-2 mb-5 text-ink-3">{children}</div>
        <div className="flex justify-center gap-2">
          {action}
          <Link href="/" className="btn">
            Go to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
