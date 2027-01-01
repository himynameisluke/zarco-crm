"use client";

export type ComposeButtonProps = {
  /** Who it is to. Leave out to choose in the window. */
  to?: { contactId: string; name: string; email: string } | null;
  dealId?: string;
  subject?: string;
  className?: string;
  children?: React.ReactNode;
};

/** Opens a window to write an email from your own mailbox. */
export function ComposeButton(_: ComposeButtonProps) {
  return null;
}
