"use client";

import { useSearchParams } from "next/navigation";

import { connectProblem } from "@/lib/microsoft/connect-result";

/** What happened at Microsoft, for somebody who has just come back from there. */
export function ConnectResult() {
  const params = useSearchParams();
  const problem = connectProblem(params.get("mailbox_problem"));
  if (problem) {
    return (
      <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-crit-text">
        {problem}
      </p>
    );
  }
  if (params.get("mailbox") !== "connected") return null;
  return (
    <p role="status" className="rounded-md bg-ok-bg px-3 py-2 text-ok-text">
      Your mailbox is connected. Email with your customers will show in the inbox as it comes in.
    </p>
  );
}
