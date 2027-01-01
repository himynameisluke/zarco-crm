"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Forward, Loader2, Reply, ReplyAll } from "lucide-react";
import { toast } from "sonner";

import { startAnswer, type Answer } from "@/app/(app)/inbox/compose-actions";
import { Composer } from "@/components/email/composer";
import { EmptyState } from "@/components/empty-state";
import { KeyHint } from "@/components/inbox/list-keys";
import type { ReplyMode } from "@/lib/email/compose";

import { archiveWithUndo } from "./thread-actions";
import { useKeys } from "./use-keys";

type Answering = { mode: ReplyMode; messageId: string };
type ReplyContextValue = { answering: Answering | null; answer: (mode: ReplyMode, messageId?: string) => void; close: () => void };

const ReplyContext = createContext<ReplyContextValue | null>(null);

/** Which message is being answered, shared by the buttons at the top, on each message and at the bottom. */
export function useReply(): ReplyContextValue {
  const value = useContext(ReplyContext);
  if (!value) throw new Error("useReply needs a <ReplyProvider>");
  return value;
}

export function ReplyProvider({ lastMessageId, children }: { lastMessageId: string; children: React.ReactNode }) {
  const [answering, setAnswering] = useState<Answering | null>(null);
  const answer = (mode: ReplyMode, messageId = lastMessageId) => setAnswering({ mode, messageId });
  return (
    <ReplyContext.Provider value={{ answering, answer, close: () => setAnswering(null) }}>{children}</ReplyContext.Provider>
  );
}

/** The one yellow button on the page, until there is a Send button to press. */
export function TopReplyButton() {
  const { answering, answer } = useReply();
  if (answering) return null;
  return (
    <button type="button" className="btn btn-primary" onClick={() => answer("reply")}>
      <Reply size={15} aria-hidden />
      Reply
    </button>
  );
}

const TITLE: Record<ReplyMode, string> = { reply: "Reply", replyAll: "Reply to all", forward: "Forward" };

/** Under the last message: the buttons to answer, and then the place to write. */
export function ReplyArea({ dealId, threadId }: { dealId: string | null; threadId: string }) {
  const { answering, answer, close } = useReply();
  const router = useRouter();
  const place = useRef<HTMLElement>(null);

  // "R" in the list opens the conversation at #reply.
  useEffect(() => {
    if (window.location.hash !== "#reply") return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    answer("reply");
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (answering) place.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [answering]);

  if (!answering) {
    return (
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["reply", Reply],
            ["replyAll", ReplyAll],
            ["forward", Forward],
          ] as const
        ).map(([mode, Icon]) => (
          <button key={mode} type="button" className="btn" onClick={() => answer(mode)}>
            <Icon size={15} aria-hidden />
            {mode === "replyAll" ? "Reply all" : TITLE[mode]}
          </button>
        ))}
      </div>
    );
  }

  function sent(sentTo: string | null) {
    close();
    const elsewhere = sentTo && sentTo !== threadId;
    toast.success(
      "Sent",
      // A forward to somebody new, or an answer to an email in a colleague's mailbox, is a conversation of its own.
      elsewhere ? { action: { label: "Open it", onClick: () => router.push(`/inbox/${sentTo}`) } } : undefined,
    );
  }

  return (
    <section ref={place} className="card flex scroll-mt-4 flex-col" aria-label={TITLE[answering.mode]}>
      <h2 className="px-4 pt-3.5 pb-1 text-[15px] font-semibold sm:px-5">{TITLE[answering.mode]}</h2>
      <AnswerComposer key={`${answering.messageId}:${answering.mode}`} answering={answering} dealId={dealId} onSent={sent} onCancel={close} />
    </section>
  );
}

function AnswerComposer({
  answering,
  dealId,
  onSent,
  onCancel,
}: {
  answering: Answering;
  dealId: string | null;
  onSent: (threadId: string | null) => void;
  onCancel: () => void;
}) {
  const [start, setStart] = useState<Answer | "failed" | null>(null);
  const { mode, messageId } = answering;
  useEffect(() => {
    let current = true;
    startAnswer(messageId, mode)
      .then((answer) => current && setStart(answer ?? "failed"))
      .catch(() => current && setStart("failed"));
    return () => {
      current = false;
    };
  }, [messageId, mode]);

  if (start === "failed") {
    return <EmptyState title="This could not be opened" description="The email may have been removed. Reload the page and try again." />;
  }
  if (!start) {
    return (
      <p role="status" className="flex items-center justify-center gap-2 py-20 text-ink-3">
        <Loader2 size={16} className="animate-spin" aria-hidden />
        Opening…
      </p>
    );
  }
  return (
    <Composer
      start={{ ...start, dealId, answering }}
      draftKey={`${mode}:${messageId}`}
      onSent={onSent}
      onCancel={onCancel}
    />
  );
}

/** J and K go to the next and the last conversation in the list this one was opened from. */
export function ConversationKeys({
  threadId,
  archived,
  listHref,
  newerHref,
  olderHref,
}: {
  threadId: string;
  /** Null if it is not theirs to archive. */
  archived: boolean | null;
  listHref: string;
  newerHref: string | null;
  olderHref: string | null;
}) {
  const router = useRouter();
  const { answer } = useReply();
  useKeys({
    j: () => olderHref && router.push(olderHref),
    k: () => newerHref && router.push(newerHref),
    r: () => answer("reply"),
    a: () => answer("replyAll"),
    f: () => answer("forward"),
    u: () => router.push(listHref),
    e: async () => {
      if (archived === null) return;
      if (await archiveWithUndo(threadId, !archived)) router.push(olderHref ?? listHref);
    },
  });
  return (
    <KeyHint
      keys={[
        ["J", "K", "older and newer"],
        ["R", "reply"],
        ["A", "reply all"],
        ["F", "forward"],
        ...(archived === null ? [] : [["E", "archive"]]),
        ["U", "back to the list"],
      ]}
    />
  );
}
