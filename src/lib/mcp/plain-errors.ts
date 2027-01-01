import { DrizzleQueryError } from "drizzle-orm/errors";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

// A tool that throws has its error's message passed on to the assistant. One
// from the database holds the whole query and everything in it, which helps
// nobody there, so it goes to the server log and the assistant gets this.

export const COULD_NOT_BE_DONE =
  "Something went wrong, so this may not have been done. Look at the record before you try again, and check the numbers and dates you passed. If it fails again, tell the user.";
export const BAD_CHARACTER = "The text has a null character in it, which cannot be stored. Take it out and try again.";

/** A problem with words for the assistant to read. Any other error is for the log. */
export class ToolProblem extends Error {}

/** Whether any text in here, at any depth, has the one character Postgres cannot store. */
export function hasNullCharacter(value: unknown): boolean {
  if (typeof value === "string") return value.includes("\0");
  if (value && typeof value === "object") return Object.values(value).some(hasNullCharacter);
  return false;
}

const failed = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

type Tool = (...args: unknown[]) => unknown;

/** The same server, whose tools answer in plain words when something goes wrong. */
export function withPlainErrors(server: McpServer): McpServer {
  const register = (name: string, config: object, tool: Tool) =>
    (server.registerTool as unknown as (name: string, config: object, tool: Tool) => unknown).call(
      server,
      name,
      config,
      async (...args: unknown[]) => {
        // The input comes first. A tool that takes none gets only the request.
        if (args.length > 1 && hasNullCharacter(args[0])) return failed(BAD_CHARACTER);
        try {
          return await tool(...args);
        } catch (error) {
          if (error instanceof ToolProblem) return failed(error.message);
          console.error(`mcp tool ${name} failed`, error instanceof DrizzleQueryError ? error.cause : error);
          return failed(COULD_NOT_BE_DONE);
        }
      },
    );
  return new Proxy(server, {
    get: (target, key) => (key === "registerTool" ? register : Reflect.get(target, key, target)),
  });
}
