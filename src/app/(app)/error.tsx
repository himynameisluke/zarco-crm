"use client";

import { useEffect } from "react";
import { RotateCw } from "lucide-react";

import { ErrorView } from "@/components/error-view";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <ErrorView
      title="Something went wrong"
      action={
        <button type="button" className="btn btn-primary" onClick={reset}>
          <RotateCw size={15} aria-hidden />
          Try again
        </button>
      }
    >
      <p>Nothing you saved before this has been lost. Try again, and if it keeps happening, note the time.</p>
      {error.digest ? <p className="t-code mt-2 text-[12px]">Reference {error.digest}</p> : null}
    </ErrorView>
  );
}
