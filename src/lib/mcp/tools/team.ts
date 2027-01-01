import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { getWorkspaceMembers } from "@/lib/workspace/members";
import { requireMcpWorkspace, textResult } from "../context";

export function registerTeamTools(server: McpServer) {
  server.registerTool(
    "list_team_members",
    {
      description:
        "List the people in this workspace: id, name, email, role, and which one you are connected as. Use the id wherever a tool takes an ownerId or assignedTo.",
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async (_input, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);
      const members = await getWorkspaceMembers(workspaceId);
      return textResult({
        count: members.length,
        members: members.map((m) => ({ ...m, isYou: m.id === userId })),
      });
    },
  );
}
