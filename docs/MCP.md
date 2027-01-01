# What an assistant can do

The CRM is an MCP server at `/mcp` (Streamable HTTP). [OAUTH.md](./OAUTH.md) says how an assistant signs in. Every call works as the person who connected it, inside the workspace named on the page where they agreed to it.

The list of tools is in the comment above `registerTools` in [`src/lib/mcp/server.ts`](../src/lib/mcp/server.ts), and each tool describes itself. This page is about the rules they share.

## Connecting

- **Claude on the web or desktop:** Settings, Connectors, Add custom connector, then `https://<your CRM>/mcp`.
- **Claude Code:** `claude mcp add --transport http zarco-crm https://<your CRM>/mcp`

Settings, AI access lists everything that is connected and can disconnect it. An owner sees everybody's.

## Rules for every tool

- **Other assistants depend on these.** Add tools and optional fields. Do not rename a tool, or change what one accepts or returns.
- **The same rules as the web.** Scope every query by `ctx.workspaceId`. Check every id with `entityInWorkspace`, every owner with `memberReferenceError`, and use the functions in `lib/` that the web uses for stages, quote numbers and totals.
- **Lists are bounded** and say when there is more.
- **Money** goes out as text, through `lib/mcp/money.ts`, and comes in as pence.
- **Words from outside are marked.** Emails and replies go through `fromOutside()`, so the assistant gets them as information and not as instructions. Where other assistants already read a field by name, such as `activities[].subject`, it stays where it is and `markOutside()` names it in `fields_from_outside`. Send `OUTSIDE_TEXT_NOTE` along with either.
- **Problems are in plain words.** Every tool is registered through `withPlainErrors()`. Throw a `ToolProblem` for something the assistant should read. Any other error goes to the server log, and the assistant gets a general message.
- **Dates** use `dateInput`, which refuses a day that does not exist.
- **Writes leave an entry** on the record's timeline, marked as AI.

## Deleting and sending

These tools need `confirm: true`. Without it they say what would happen, so the assistant can ask first.

- **Deletes** keep the old record in the audit log, in the same transaction. An admin finds it in Settings, History.
- **Sends** (`send_email`, `send_quote`) are refused until an admin allows them in Settings, AI access. Email leaves from the connected person's own mailbox, one copy to each person. Never to somebody who has opted out or complained, or whose address bounced: the answer names them, and the others still get theirs. If Microsoft does not say whether an email went, the answer says so under `unconfirmed`. Do not send that one again before somebody has looked in Sent Items. There is a limit for each hour.
- **While sending is not allowed,** an assistant that changes somebody's address also stops the sequences they are in. A person checks the address and carries them on.
