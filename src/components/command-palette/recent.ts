import { parseRefs, type RecordRef } from "@/lib/search/records";

// The records this browser opened last, newest first. Only their ids are kept
// here. The server looks the names up each time and leaves out anything
// deleted or in another workspace.

const KEY = "zarco:recent-records";
const KEPT = 12;

const write = (refs: RecordRef[]) => refs.map((r) => `${r.kind}:${r.id}`).join(",");

export function recentRecords(): string {
  try {
    return write(parseRefs(localStorage.getItem(KEY)));
  } catch {
    return ""; // Storage can be turned off.
  }
}

export function rememberRecord(ref: RecordRef) {
  try {
    const others = parseRefs(localStorage.getItem(KEY)).filter((r) => r.id !== ref.id);
    localStorage.setItem(KEY, write([ref, ...others].slice(0, KEPT)));
  } catch {
    // Nothing is lost but a shortcut.
  }
}
