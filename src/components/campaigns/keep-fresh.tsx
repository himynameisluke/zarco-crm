"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Reloads the figures every few seconds while a campaign is going out and the page is being looked at. */
export function KeepFresh({ seconds = 4 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
