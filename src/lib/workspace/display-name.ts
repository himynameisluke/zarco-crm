/**
 * A person's name, from their email address: "jo.bloggs@example.com" is
 * "Jo Bloggs". There is nowhere to keep a chosen name yet, and this is used
 * everywhere, so that one person never has two names.
 */
export function displayNameFromEmail(email: string | null): string {
  if (!email) return "Unknown user";
  const local = email.split("@")[0] ?? "";
  const words = local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1));
  return words.length ? words.join(" ") : email;
}
