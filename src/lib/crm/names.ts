type NamedContact = { firstName?: string | null; lastName?: string | null; email?: string | null };

/** A contact's name, or their email address, or "Unnamed contact". */
export function contactName(contact: NamedContact): string {
  const name = [contact.firstName, contact.lastName].filter(Boolean).join(" ").trim();
  return name || contact.email || "Unnamed contact";
}
