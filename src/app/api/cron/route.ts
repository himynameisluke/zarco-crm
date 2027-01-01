import { NextResponse, type NextRequest } from "next/server";

import { safeEqual } from "@/lib/crypto/secrets";
import { runDueJobs } from "@/lib/jobs/runner";

// Called on a schedule (vercel.json). Vercel sends CRON_SECRET as a bearer
// token; any other scheduler can do the same.

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(given, `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Not authorised" }, { status: 401 });
  }
  const jobs = await runDueJobs();
  const failed = jobs.some((j) => j.status === "failed");
  return NextResponse.json({ jobs }, { status: failed ? 500 : 200 });
}
