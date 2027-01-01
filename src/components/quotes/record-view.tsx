"use client";

import { useEffect, useRef } from "react";

/** Says that the quote has been read, once it has been on the screen for a second. */
export function RecordView({ record }: { record: () => Promise<void> }) {
  const done = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const start = () => {
      clearTimeout(timer);
      if (done.current || document.visibilityState !== "visible") return;
      timer = setTimeout(() => {
        done.current = true;
        // The client has nothing to do about it if this fails.
        record().catch(() => undefined);
      }, 1000);
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", start);
    };
  }, [record]);

  return null;
}
