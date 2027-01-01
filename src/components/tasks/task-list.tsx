"use client";

import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { Check, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";

import { moveTask, setTaskDone } from "@/app/(app)/tasks/actions";
import { PersonAvatar } from "@/components/kit/avatar";
import { Pill } from "@/components/kit/pill";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { businessDateString, dueLabel } from "@/lib/dates/business";
import { addDays, startOfWeek } from "@/lib/dates/calendar";
import { formatAgo } from "@/lib/format";
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from "@/lib/projects/labels";
import { dueTime, moveDueTo } from "@/lib/tasks/due";
import { taskGroup } from "@/lib/tasks/groups";
import type { TaskItem } from "@/lib/tasks/queries";
import type { OpenStatus } from "@/lib/tasks/writes";
import { cn } from "@/lib/utils";

import type { TaskPerson } from "./task-add";
import { TaskDialog } from "./task-dialog";

type TaskListProps = {
  tasks: TaskItem[];
  people: TaskPerson[];
  /** Leave out the name of the record on its own page. */
  hideSubject?: boolean;
  /** Leave out who it is for when the whole list is one person's. */
  hideAssignee?: boolean;
  label?: string;
};

const NETWORK = { error: "That did not save. Check your connection and try again." };

/** Tasks you can tick, move and edit, in the order given. */
export function TaskList({ tasks: saved, people, hideSubject, hideAssignee, label = "Tasks" }: TaskListProps) {
  const [tasks, showDone] = useOptimistic(saved, (list, { id, done }: { id: string; done: boolean }) =>
    list.map((t) => (t.id === id ? { ...t, status: done ? ("done" as const) : ("todo" as const) } : t)),
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const open = saved.find((t) => t.id === editing);

  function tick(task: TaskItem, done: boolean) {
    const before = (task.status === "done" || task.status === "cancelled" ? "todo" : task.status) as OpenStatus;
    startTransition(async () => {
      showDone({ id: task.id, done });
      const result = await setTaskDone(task.id, done).catch(() => NETWORK);
      if (result.error) {
        toast.error(result.error);
      } else if (done) {
        toast.success(`Done: ${task.title}`, {
          duration: 7000,
          action: {
            label: "Undo",
            onClick: () =>
              startTransition(async () => {
                const undone = await setTaskDone(task.id, false, before).catch(() => NETWORK);
                if (undone.error) toast.error(undone.error);
              }),
          },
        });
      }
    });
  }

  function moveTo(task: TaskItem, date: string, name: string) {
    const due = moveDueTo(date, task.dueAt);
    if (!due) return;
    startTransition(async () => {
      const result = await moveTask(task.id, due.toISOString()).catch(() => NETWORK);
      if (result.error) toast.error(result.error);
      else toast.success(`Moved to ${name}`);
    });
  }

  return (
    <>
      <ul aria-label={label} className="divide-y divide-line-soft">
        {tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            hideSubject={hideSubject}
            hideAssignee={hideAssignee}
            onTick={(done) => tick(task, done)}
            onMove={(date, name) => moveTo(task, date, name)}
            onEdit={() => setEditing(task.id)}
          />
        ))}
      </ul>
      {open ? <TaskDialog key={open.id} task={open} people={people} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function TaskRow({
  task,
  hideSubject,
  hideAssignee,
  onTick,
  onMove,
  onEdit,
}: {
  task: TaskItem;
  hideSubject?: boolean;
  hideAssignee?: boolean;
  onTick: (done: boolean) => void;
  onMove: (date: string, name: string) => void;
  onEdit: () => void;
}) {
  const cancelled = task.status === "cancelled";
  const done = task.status === "done" || cancelled;
  const now = new Date();
  const today = businessDateString(now);
  const group = taskGroup(task.dueAt, now);
  const time = task.dueAt ? dueTime(task.dueAt) : null;
  return (
    <li data-task={task.id} className="flex items-start gap-1 px-2 py-1.5 sm:px-3">
      <label className="relative grid size-9 shrink-0 cursor-pointer place-items-center pointer-coarse:size-11">
        <input
          type="checkbox"
          checked={done}
          onChange={(e) => onTick(e.target.checked)}
          aria-label={`Done: ${task.title}`}
          className="peer absolute size-5 cursor-pointer appearance-none rounded-full border-2 border-line-2 checked:border-ok-text checked:bg-ok-text hover:border-link"
        />
        <Check size={13} strokeWidth={3} aria-hidden className="pointer-events-none relative text-surface opacity-0 peer-checked:opacity-100" />
      </label>
      <div className="min-w-0 flex-1 py-1.5">
        <button
          type="button"
          onClick={onEdit}
          className={cn(
            "text-left text-[14px] leading-5 font-medium [overflow-wrap:anywhere] hover:underline",
            done && "text-ink-4 line-through",
          )}
        >
          {task.title}
        </button>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-ink-3">
          {cancelled ? (
            <Pill>{TASK_STATUS_LABELS.cancelled}</Pill>
          ) : done ? (
            <span>Done {task.completedAt ? formatAgo(task.completedAt) : "just now"}</span>
          ) : task.dueAt ? (
            <span
              className={cn(
                group === "overdue" && "font-semibold text-crit-text",
                group === "today" && "font-semibold text-high-text",
              )}
            >
              {dueLabel(task.dueAt, now).replace(/^./, (c) => c.toUpperCase())}
              {time ? `, ${time}` : ""}
            </span>
          ) : null}
          {task.subject && !hideSubject ? (
            <Link href={task.subject.href} className="max-w-72 truncate hover:text-ink hover:underline">
              {task.subject.name}
            </Link>
          ) : null}
          {!done && (task.priority === "high" || task.priority === "urgent") ? (
            <Pill tone={task.priority === "urgent" ? "crit" : "high"}>{TASK_PRIORITY_LABELS[task.priority]}</Pill>
          ) : null}
          {task.status === "blocked" || task.status === "in_progress" ? (
            <Pill tone={task.status === "blocked" ? "warn" : "info"}>{TASK_STATUS_LABELS[task.status]}</Pill>
          ) : null}
        </div>
      </div>
      {hideAssignee ? null : (
        <span className="flex h-9 shrink-0 items-center gap-1.5 text-[12.5px] text-ink-3 pointer-coarse:h-11">
          {task.assigneeName ? <PersonAvatar name={task.assigneeName} size={22} /> : null}
          <span className="max-sm:sr-only">{task.assigneeName ?? "Nobody yet"}</span>
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`More for ${task.title}`}
          className="btn btn-ghost btn-icon shrink-0 pointer-coarse:size-11"
        >
          <MoreHorizontal size={16} aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="pointer-coarse:[&_[role=menuitem]]:py-2.5">
          {done ? null : (
            <>
              {group === "today" ? null : (
                <DropdownMenuItem onClick={() => onMove(today, "today")}>Move to today</DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => onMove(addDays(today, 1), "tomorrow")}>
                Move to tomorrow
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onMove(addDays(startOfWeek(today), 7), "next Monday")}>
                Move to next week
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onClick={onEdit}>Edit or delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
