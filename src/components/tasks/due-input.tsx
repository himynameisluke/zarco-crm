"use client";

import { useId, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";

import { formatWeekday } from "@/lib/dates/calendar";
import { parseDueText } from "@/lib/tasks/due";
import { cn } from "@/lib/utils";

type DueInputProps = {
  id?: string;
  /** What the box says to start with: "Wed 3 Feb 2027, 09:00". */
  defaultValue?: string;
  error?: string;
  className?: string;
};

/**
 * A due date you can type: "tomorrow", "fri", "3 feb 9am". What it was taken
 * to mean shows underneath, and that is what the form sends, in a field called
 * `due`. Nonsense is sent as it is, for the server to refuse.
 */
export function DueInput({ id, defaultValue = "", error, className }: DueInputProps) {
  const hintId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(defaultValue);
  const typed = text.trim();
  const due = typed ? parseDueText(typed) : null;
  const wrong = Boolean(typed) && !due;
  // What the server said stops being true once the box makes sense.
  const bad = wrong || (Boolean(error) && !due);
  return (
    <div className={cn("relative", className)}>
      <div className={cn("input pr-1", bad && "border-crit")}>
        <input
          id={id}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Due, such as fri"
          aria-label="Due date"
          aria-describedby={hintId}
          aria-invalid={bad}
          autoComplete="off"
        />
        <button
          type="button"
          aria-label="Choose a date"
          className="grid size-7 shrink-0 place-items-center rounded-md text-ink-4 hover:bg-sunken hover:text-ink pointer-coarse:size-10"
          onClick={() => picker.current?.showPicker()}
        >
          <CalendarDays size={15} aria-hidden />
        </button>
        <input
          ref={picker}
          type="date"
          tabIndex={-1}
          aria-hidden
          value={due?.value.slice(0, 10) ?? ""}
          onChange={(e) => setText(e.target.value ? formatWeekday(e.target.value) : "")}
          className="pointer-events-none absolute right-0 bottom-0 size-px opacity-0"
        />
      </div>
      <input type="hidden" name="due" value={due?.value ?? typed} />
      <p
        id={hintId}
        aria-live="polite"
        className={cn("pt-1 text-[12.5px] empty:hidden", bad ? "text-crit-text" : "text-ink-3")}
      >
        {wrong ? "Try “tomorrow”, “fri” or “3 feb”" : due ? (due.label === typed ? null : due.label) : error}
      </p>
    </div>
  );
}
