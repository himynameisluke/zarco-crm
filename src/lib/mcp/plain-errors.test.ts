import { DrizzleQueryError } from "drizzle-orm/errors";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BAD_CHARACTER, COULD_NOT_BE_DONE, hasNullCharacter, ToolProblem, withPlainErrors } from "./plain-errors";

type Tool = (...args: unknown[]) => Promise<unknown>;

/** What a tool answers once it is registered through the wrapper. */
function answerOf(tool: Tool, ...args: unknown[]) {
  let registered: Tool | undefined;
  const server = { registerTool: (_name: string, _config: object, t: Tool) => (registered = t) };
  withPlainErrors(server as unknown as McpServer).registerTool("test", {}, tool as never);
  return registered!(...args);
}
const failed = (text: string) => ({ isError: true, content: [{ type: "text", text }] });

describe("withPlainErrors", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps a query, and what was in it, for the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new DrizzleQueryError("select secret from deals", ["value"], new Error("out of range"));
    expect(await answerOf(() => Promise.reject(error), {}, {})).toEqual(failed(COULD_NOT_BE_DONE));
    expect(log.mock.calls.flat().join(" ")).toContain("out of range");
  });

  it("passes on a problem that was worded for the assistant", async () => {
    expect(await answerOf(() => Promise.reject(new ToolProblem("Reconnect it.")), {}, {})).toEqual(failed("Reconnect it."));
  });

  it("leaves an answer as it is", async () => {
    expect(await answerOf(async (input) => input, { a: 1 }, {})).toEqual({ a: 1 });
  });

  it("refuses text the database cannot hold before the tool sees it", async () => {
    const tool = vi.fn(async () => "ran");
    expect(await answerOf(tool, { lines: [{ description: "a\0b" }] }, {})).toEqual(failed(BAD_CHARACTER));
    expect(tool).not.toHaveBeenCalled();
  });
});

describe("hasNullCharacter", () => {
  it("looks all the way down, and is not fooled by the written-out form", () => {
    expect(hasNullCharacter({ a: ["x", { b: "\0" }] })).toBe(true);
    expect(hasNullCharacter({ a: "\\u0000", b: null, c: 3 })).toBe(false);
  });
});
