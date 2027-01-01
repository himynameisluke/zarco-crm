import "server-only";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { contacts, mailboxes, organizations, suggestedContacts } from "@/lib/db/schema";

import { cleanAddress, companyDomains, companyNameFromDomain, domainOf, isFreeMail, splitName } from "./addresses";
import { attachContacts, loadDirectory } from "./threads";

// Turning addresses the mailboxes have come across into contacts.

type Who = { workspaceId: string; userId: string };

/**
 * SQL for the suggestions from a person's own mailbox. Whom somebody writes to,
 * and about what, is for them alone until they add that person.
 */
export const suggestedTo = ({ workspaceId, userId }: Who) =>
  and(
    eq(suggestedContacts.workspaceId, workspaceId),
    inArray(
      suggestedContacts.mailboxId,
      db
        .select({ id: mailboxes.id })
        .from(mailboxes)
        .where(and(eq(mailboxes.workspaceId, workspaceId), eq(mailboxes.userId, userId))),
    ),
  );

/** The company an address belongs to: one we have, a name for a new one, or neither for a free mail address. */
export type CompanyGuess = { id: string; name: string } | { id: null; name: string; domain: string } | null;

export async function guessCompanies(workspaceId: string, emails: string[]): Promise<Map<string, CompanyGuess>> {
  const directory = await loadDirectory(workspaceId, emails);
  const ids = [...new Set(emails.flatMap((e) => directory.companyFor(e)?.id ?? []))];
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({ id: organizations.id, name: organizations.name })
          .from(organizations)
          .where(and(eq(organizations.workspaceId, workspaceId), inArray(organizations.id, ids)));
  return new Map(
    emails.map((email): [string, CompanyGuess] => {
      const known = rows.find((r) => r.id === directory.companyFor(email)?.id);
      if (known) return [email, known];
      // mail.acme.co.uk is a server at acme.co.uk, so take the shortest.
      const domain = companyDomains(domainOf(email)).at(-1);
      return [email, domain && !isFreeMail(domain) ? { id: null, name: companyNameFromDomain(domain), domain } : null];
    }),
  );
}

export type NewPerson = {
  email: string;
  firstName: string;
  lastName: string | null;
  company: CompanyGuess;
};

/**
 * Adds somebody as a contact, with a new company if need be, and gives them the
 * conversations we already had with their address. Returns the contact we have,
 * if there is one with that address.
 */
export async function addPerson(who: Who, person: NewPerson): Promise<{ contactId: string; isNew: boolean }> {
  const email = cleanAddress(person.email);
  const { workspaceId } = who;
  const result = await db.transaction(async (tx) => {
    // Two people adding the same address at once take turns.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`person:${workspaceId}:${email}`}, 0))`);
    const [existing] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.workspaceId, workspaceId), sql`lower(${contacts.email}) = ${email}`))
      .limit(1);
    if (existing) return { contactId: existing.id, isNew: false };

    let organizationId = person.company?.id ?? null;
    if (person.company && !person.company.id && "domain" in person.company) {
      const { name, domain } = person.company;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`company:${workspaceId}:${domain}`}, 0))`);
      const [there] = await tx
        .select({ id: organizations.id })
        .from(organizations)
        .where(and(eq(organizations.workspaceId, workspaceId), sql`lower(${organizations.domain}) = ${domain}`))
        .limit(1);
      const [company] = there
        ? [there]
        : await tx
            .insert(organizations)
            .values({ workspaceId, name, domain, website: `https://${domain}`, ownerId: who.userId })
            .returning({ id: organizations.id });
      organizationId = company.id;
    }
    const [contact] = await tx
      .insert(contacts)
      .values({
        workspaceId,
        firstName: person.firstName || null,
        lastName: person.lastName,
        email,
        organizationId,
        ownerId: who.userId,
      })
      .returning({ id: contacts.id });
    return { contactId: contact.id, isNew: true };
  });
  await db
    .update(suggestedContacts)
    .set({ status: "added" })
    .where(and(eq(suggestedContacts.workspaceId, workspaceId), eq(suggestedContacts.email, email)));
  await attachContacts(workspaceId, [result.contactId]);
  return result;
}

/** Adds people with the names and companies we would guess for them. Returns the contacts' ids. */
export async function addPeopleAsGuessed(who: Who, people: { email: string; name: string | null }[]): Promise<string[]> {
  const guesses = await guessCompanies(who.workspaceId, people.map((p) => p.email));
  const ids: string[] = [];
  for (const { email, name } of people) {
    const { firstName, lastName } = splitName(name, email);
    const { contactId } = await addPerson(who, {
      email,
      firstName,
      lastName: lastName || null,
      company: guesses.get(email) ?? null,
    });
    ids.push(contactId);
  }
  return ids;
}

export const PEOPLE_PAGE = 50;

/** People a person's own mailbox has come across who are not contacts, the most recent first. */
export async function listSuggestions(who: Who, status: "pending" | "ignored", page: number) {
  const where = and(suggestedTo(who), eq(suggestedContacts.status, status));
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(suggestedContacts)
      .where(where)
      .orderBy(desc(suggestedContacts.lastSeenAt), desc(suggestedContacts.id))
      .limit(PEOPLE_PAGE)
      .offset((page - 1) * PEOPLE_PAGE),
    db.select({ n: count() }).from(suggestedContacts).where(where),
  ]);
  const guesses = await guessCompanies(who.workspaceId, rows.map((r) => r.email));
  return {
    people: rows.map((r) => ({
      id: r.id,
      email: r.email,
      ...splitName(r.name, r.email),
      messageCount: r.messageCount,
      lastSubject: r.lastSubject,
      lastSeenAt: r.lastSeenAt,
      company: guesses.get(r.email) ?? null,
    })),
    total: total.n,
  };
}
export type Suggestion = Awaited<ReturnType<typeof listSuggestions>>["people"][number];

/** Hides people from the list, or puts them back. Returns how many changed. */
export async function setIgnored(who: Who, ids: string[], ignored: boolean): Promise<number> {
  const rows = await db
    .update(suggestedContacts)
    .set({ status: ignored ? "ignored" : "pending" })
    .where(
      and(
        suggestedTo(who),
        inArray(suggestedContacts.id, ids),
        eq(suggestedContacts.status, ignored ? "pending" : "ignored"),
      ),
    )
    .returning({ id: suggestedContacts.id });
  return rows.length;
}
