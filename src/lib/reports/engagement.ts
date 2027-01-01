export type Engagement = {
  who: string;
  did: "opened" | "clicked" | "opened_quote";
  /** The email's subject, or the quote's number. */
  what: string;
  href: string;
  at: Date;
};

/** A click says more than an open of the same email, so it takes its place. */
const WEIGHT = { opened: 0, clicked: 1, opened_quote: 1 };

/** One line per person per thing, newest first: six opens of one email are one line. */
export function combineEngagement(events: Engagement[], limit: number): Engagement[] {
  const lines = new Map<string, Engagement>();
  for (const event of events) {
    const key = `${event.href}|${event.what}`;
    const line = lines.get(key);
    if (!line) {
      lines.set(key, event);
      continue;
    }
    lines.set(key, {
      ...line,
      did: WEIGHT[event.did] > WEIGHT[line.did] ? event.did : line.did,
      at: event.at > line.at ? event.at : line.at,
    });
  }
  return [...lines.values()].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}
