import { NextResponse, type NextRequest } from "next/server";

import { findRecords, latestRecords, searchRecords } from "@/lib/search/query";
import { parseRefs } from "@/lib/search/records";
import { searchTerms } from "@/lib/search/text";
import type { Suggestions } from "@/lib/search/suggestions";
import { getCurrentWorkspace } from "@/lib/workspace/current";

const PER_KIND = 5;
const RECENT = 8;

/**
 * What the command palette shows: matches for ?q=, or before anything is typed
 * the records in ?recent= (the ones this browser opened last). A route and not
 * a server action, because actions wait for each other and typing should not.
 */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const params = request.nextUrl.searchParams;
  const terms = searchTerms(params.get("q"));
  let answer: Suggestions;
  if (terms) {
    answer = { groups: await searchRecords(workspace.id, terms, { limit: PER_KIND }), recent: [] };
  } else {
    const opened = await findRecords(workspace.id, parseRefs(params.get("recent")).slice(0, RECENT));
    answer = { groups: [], recent: opened.length > 0 ? opened : await latestRecords(workspace.id, RECENT) };
  }
  return NextResponse.json(answer, { headers: { "cache-control": "private, no-store" } });
}
