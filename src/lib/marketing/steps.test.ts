import { describe, expect, it } from "vitest";

import { canResume, NEW_ADDRESS, saysSomethingElse, sequenceProblem, stepProblem, stoppedBecause, whenDue } from "./steps";

const email = (subject: string | null, bodyHtml = "<p>Hello {{first_name|there}}</p>") => ({
  kind: "email" as const, delayDays: 0, subject, bodyHtml, taskTitle: null,
});
const task = (taskTitle: string | null) => ({ kind: "task" as const, delayDays: 0, subject: null, bodyHtml: null, taskTitle });

describe("sequenceProblem", () => {
  it("wants at least one step", () => {
    expect(sequenceProblem([])).toMatch(/at least one/);
  });

  it("wants a subject on the first email, even after a task", () => {
    expect(sequenceProblem([task("Ring"), email(null)])).toBe("Step 2 is the first email, so it needs a subject.");
  });

  it("lets later emails be replies", () => {
    expect(sequenceProblem([email("Hello"), email(null), task("Ring")])).toBeNull();
  });

  it("names the step that is at fault", () => {
    expect(sequenceProblem([email("Hello"), email(null, "<p> </p>")])).toBe("Step 2 is an empty email.");
  });
});

describe("stepProblem", () => {
  it("finds a field we do not know", () => {
    expect(stepProblem(email("Hi {{nickname}}"))).toBe("uses {{nickname}}, which is not a field we know");
    expect(stepProblem(task(" "))).toBe("has nothing to do in it");
  });
});

describe("words", () => {
  it("says when a step is due", () => {
    expect(whenDue(0, 0)).toBe("As soon as somebody is added");
    expect(whenDue(1, 0)).toBe("1 working day after being added");
    expect(whenDue(0, 2)).toBe("Straight after step 2");
    expect(whenDue(3, 1)).toBe("3 working days after step 1");
  });

  it("explains why somebody stopped, and passes an error on as it is", () => {
    expect(stoppedBecause("unsubscribed")).toBe("They opted out");
    expect(stoppedBecause("Mailbox full")).toBe("Mailbox full");
    expect(stoppedBecause(null)).toBeNull();
  });
});

describe("canResume", () => {
  it("lets a person send somebody on after a stop by hand or a new address, and not after an answer or an opt-out", () => {
    expect(["stopped", NEW_ADDRESS].every(canResume)).toBe(true);
    expect(["replied", "unsubscribed", "bounced", null].some(canResume)).toBe(false);
  });
});

describe("saysSomethingElse", () => {
  const before = { subject: "Hi", bodyHtml: "<p>One</p>" };
  it("is about the words of an email", () => {
    expect(saysSomethingElse(before, { ...before, bodyHtml: "<p>Two</p>" })).toBe(true);
    expect(saysSomethingElse(before, { ...before, subject: null })).toBe(true);
    expect(saysSomethingElse(before, { ...before })).toBe(false);
  });
});
