"use client";

import { useEffect } from "react";

/** On a phone the tabs run off the side, so bring the current one into view. */
export function ShowCurrentTab({ href }: { href: string }) {
  useEffect(() => {
    document
      .querySelector(`header nav a[href="${href}"]`)
      ?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [href]);
  return null;
}
