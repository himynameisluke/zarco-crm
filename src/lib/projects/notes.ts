/** What a person types in, as opposed to what the CRM writes down itself. */
export const WRITTEN_TYPES = ["note", "call", "meeting", "email"] as const;

// Before entries carried a kind, only their wording told them from notes.
const OLD_LOG = /^(Project created$|Owner changed$|Task created: |Link added: )/;

/** Whether somebody wrote this entry themselves. What the CRM logs has a `kind`. */
export function isWrittenByPerson(entry: {
  type: string;
  title: string | null;
  metadata: Record<string, unknown>;
}): boolean {
  return (
    WRITTEN_TYPES.some((type) => type === entry.type) &&
    entry.metadata.kind === undefined &&
    !OLD_LOG.test(entry.title ?? "")
  );
}
