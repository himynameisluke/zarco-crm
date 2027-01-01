export type IntegrationCardProps = {
  workspaceId: string;
  userId: string;
  /** Only owners and admins may change a connection. Check again in the action. */
  isAdmin: boolean;
};
