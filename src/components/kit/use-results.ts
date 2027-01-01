"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

const TYPING_MS = 180;

type UseResultsOptions<T> = {
  /** What is in the search box, trimmed. */
  text: string;
  search: (text: string) => Promise<T[]>;
  /** False while there is nothing to look up. */
  enabled?: boolean;
  /** Enter was pressed before these were here. See awaitedChoice(). */
  onAwaited: (found: T[]) => void;
};

/**
 * The results for a search box, looked up a moment after typing stops. Until
 * the ones for the text in the box arrive, the last ones stay so that the list
 * does not flash, and `settled` is false. They answer another question, so the
 * keyboard must not take any of them: call `wait()` for Enter instead.
 */
export function useResults<T>({ text, search, enabled = true, onAwaited }: UseResultsOptions<T>) {
  const [answer, setAnswer] = useState<{ text: string; found: T[]; failed: boolean }>();
  /** The row somebody has moved to, or null while the list marks its own first choice. */
  const [moved, setMoved] = useState<number | null>(null);
  const awaited = useRef(false);
  const stop = useRef<() => void>(undefined);
  const lookUp = useEffectEvent(search);
  const arrive = useEffectEvent(onAwaited);

  useEffect(() => {
    awaited.current = false;
    if (!enabled) return;
    let current = true;
    const timer = setTimeout(
      async () => {
        const found = await lookUp(text).catch(() => null);
        if (!current) return;
        setAnswer({ text, found: found ?? [], failed: !found });
        setMoved(null);
        if (awaited.current) arrive(found ?? []);
        awaited.current = false;
      },
      text ? TYPING_MS : 0,
    );
    stop.current = () => {
      current = false;
      clearTimeout(timer);
    };
    return stop.current;
  }, [enabled, text]);

  const settled = answer?.text === text;
  return {
    found: answer?.found ?? [],
    settled,
    failed: settled && answer.failed,
    moved,
    moveTo: setMoved,
    wait: () => {
      awaited.current = true;
    },
    /** Closes the list until something else is typed. */
    dismiss: () => {
      stop.current?.();
      setAnswer({ text, found: [], failed: false });
    },
  };
}
