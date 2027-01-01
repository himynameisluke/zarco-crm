import type { RecordKind, SearchHit } from "./records";

/** What /search/suggest answers. */
export type Suggestions = {
  /** Matches by kind, the kind with the best one first. */
  groups: Array<{ kind: RecordKind; total: number; hits: SearchHit[] }>;
  /** Before anything is typed: the records opened last, or changed last. */
  recent: SearchHit[];
};
