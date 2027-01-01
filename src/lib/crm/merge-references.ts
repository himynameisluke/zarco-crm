import type { PgColumn } from "drizzle-orm/pg-core";

import {
  contacts,
  contracts,
  dealContacts,
  deals,
  emailSends,
  emailThreads,
  invoices,
  licenceAccounts,
  mailingListMembers,
  organizations,
  projects,
  quotes,
  sequenceEnrollments,
} from "@/lib/db/schema";

// Every column that points at a contact or a company. When two records are
// merged, all of these move to the one that stays. merge-references.test.ts
// reads the schema and fails if a new table is missing from here.

type References = {
  /** Pointed at the staying record with a plain update. */
  moved: PgColumn[];
  /** Part of a primary key, so the staying record may be there already. */
  combined: PgColumn[];
};

export const CONTACT_REFERENCES: References = {
  moved: [
    deals.primaryContactId,
    quotes.contactId,
    emailSends.contactId,
    emailThreads.contactId,
    sequenceEnrollments.contactId,
  ],
  combined: [dealContacts.contactId, mailingListMembers.contactId],
};

export const COMPANY_REFERENCES: References = {
  moved: [
    contacts.organizationId,
    deals.organizationId,
    projects.organizationId,
    quotes.organizationId,
    contracts.organizationId,
    organizations.parentId,
    emailThreads.organizationId,
    licenceAccounts.organizationId,
    invoices.organizationId,
  ],
  combined: [],
};
