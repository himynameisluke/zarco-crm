import "server-only";

import { coreWords } from "./company-name";
import { aboutCompany, readNews, searchName, type NewsSubject } from "./news-read";
import { politely } from "./polite";
import { askProvider, PROVIDERS } from "./provider";
import { FetchProblem } from "./safe-fetch";
import type { NewsFacts } from "./types";

/** Recent headlines that name the company. Null when there are none we can be sure of. */
export async function lookUpNews(subject: NewsSubject, signal?: AbortSignal): Promise<NewsFacts | null> {
  const name = searchName(subject.name);
  // The search refuses very short phrases, and a name like "A1" finds nothing but noise.
  if (coreWords(name).join("").length < 4) return null;

  const url = PROVIDERS.news().replace("{query}", encodeURIComponent(`"${name}"`));
  // GDELT asks for no more than one request every five seconds.
  const answer = await politely("the news search", () => askProvider("The news search", url, { signal, timeoutMs: 15_000 }), {
    limit: 1,
    windowSeconds: 6,
    patienceMs: 14_000,
  });
  const stories = readNews(answer ?? "");
  if (!stories) throw new FetchProblem("unreadable", "The news search sent an answer we could not read");
  const items = aboutCompany(stories, subject);
  return items.length > 0 ? { items } : null;
}
