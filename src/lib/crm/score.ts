import { counted, listed } from "./views";

// How warm a contact is, from 0 to 100. Five parts that anyone can check
// against the record, so the number can always be explained. Pure: the facts
// are read in score-refresh.ts.

export type ScoreSignals = {
  lastReplyAt: Date | null;
  /** Emails of ours they opened, and clicked in, in the last 30 days. */
  opened: number;
  clicked: number;
  /** Calls and meetings in the last 60 days. */
  calls: number;
  meetings: number;
  openDeals: number;
  /** Of those, how many have reached a proposal or further. */
  lateDeals: number;
  wonDeals: number;
  /** What is filled in on the record. */
  has: { email: boolean; phone: boolean; company: boolean; title: boolean };
};

export type ScorePart = { label: string; points: number; max: number; reason: string };
export type Score = { score: number; parts: ScorePart[] };

const DAY = 86_400_000;

export function scoreContact(signals: ScoreSignals, now = new Date()): Score {
  const parts = [replies(signals, now), interest(signals), conversations(signals), deals(signals), record(signals)];
  return { score: parts.reduce((sum, p) => sum + p.points, 0), parts };
}

function replies({ lastReplyAt }: ScoreSignals, now: Date): ScorePart {
  const part = { label: "Replies", max: 30 };
  if (!lastReplyAt) return { ...part, points: 0, reason: "No reply yet" };
  const days = Math.max(0, Math.floor((now.getTime() - lastReplyAt.getTime()) / DAY));
  const points = days <= 14 ? 30 : days <= 30 ? 20 : days <= 90 ? 10 : 0;
  return { ...part, points, reason: days === 0 ? "Last replied today" : `Last replied ${counted(days, "day")} ago` };
}

function interest({ opened, clicked }: ScoreSignals): ScorePart {
  const points = Math.min(20, opened * 4 + clicked * 8);
  const reason = listed([opened ? `opened ${opened}` : "", clicked ? `clicked in ${clicked}` : ""].filter(Boolean));
  return {
    label: "Opens and clicks",
    max: 20,
    points,
    reason: reason ? `${reason[0].toUpperCase()}${reason.slice(1)} of our emails in 30 days` : "No opens in 30 days",
  };
}

function conversations({ calls, meetings }: ScoreSignals): ScorePart {
  const points = Math.min(20, meetings * 12 + calls * 6);
  const reason = listed([meetings ? counted(meetings, "meeting") : "", calls ? counted(calls, "call") : ""].filter(Boolean));
  return {
    label: "Calls and meetings",
    max: 20,
    points,
    reason: reason ? `${reason} in 60 days` : "None in 60 days",
  };
}

function deals({ openDeals, lateDeals, wonDeals }: ScoreSignals): ScorePart {
  const part = { label: "Deals", max: 20 };
  if (lateDeals > 0) return { ...part, points: 20, reason: "In a deal that has reached a proposal" };
  if (openDeals > 0) return { ...part, points: 14, reason: `In ${counted(openDeals, "open deal")}` };
  if (wonDeals > 0) return { ...part, points: 8, reason: `${counted(wonDeals, "deal")} won, none open` };
  return { ...part, points: 0, reason: "Not in a deal" };
}

function record({ has }: ScoreSignals): ScorePart {
  const fields = [
    { name: "email", filled: has.email, points: 4 },
    { name: "phone", filled: has.phone, points: 2 },
    { name: "company", filled: has.company, points: 2 },
    { name: "job title", filled: has.title, points: 2 },
  ];
  const missing = fields.filter((f) => !f.filled).map((f) => f.name);
  return {
    label: "Details filled in",
    max: 10,
    points: fields.reduce((sum, f) => sum + (f.filled ? f.points : 0), 0),
    reason: missing.length ? `Missing ${listed(missing)}` : "Nothing missing",
  };
}
