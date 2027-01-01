import { is } from "drizzle-orm";
import { getTableConfig, PgTable, type PgColumn } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import * as schema from "@/lib/db/schema";

import { COMPANY_REFERENCES, CONTACT_REFERENCES } from "./merge-references";

const tables = (Object.values(schema) as unknown[]).filter((value): value is PgTable => is(value, PgTable));
const nameOf = (column: PgColumn) => `${getTableConfig(column.table).name}.${column.name}`;

/** Every foreign key in both schema files that points at this table. */
function foreignKeysTo(target: PgTable): string[] {
  return tables.flatMap((table) =>
    getTableConfig(table).foreignKeys.flatMap((key) => {
      const { columns, foreignTable } = key.reference();
      return foreignTable === target ? columns.map((c) => nameOf(c as PgColumn)) : [];
    }),
  );
}

/** Columns that look like a link, whether or not anything enforces it. */
const columnsNamed = (...names: string[]) =>
  tables.flatMap((table) =>
    getTableConfig(table).columns.filter((c) => names.includes(c.name)).map((c) => nameOf(c)),
  );

const handled = ({ moved, combined }: typeof CONTACT_REFERENCES) => [...moved, ...combined].map(nameOf).sort();

describe("merging moves every reference", () => {
  it("covers every foreign key to contacts", () => {
    expect(handled(CONTACT_REFERENCES)).toEqual(foreignKeysTo(schema.contacts).sort());
  });

  it("covers every foreign key to organizations", () => {
    expect(handled(COMPANY_REFERENCES)).toEqual(foreignKeysTo(schema.organizations).sort());
  });

  it("covers links that have no foreign key", () => {
    const links = columnsNamed("contact_id", "primary_contact_id");
    expect(links.filter((name) => !handled(CONTACT_REFERENCES).includes(name))).toEqual([]);
    const companyLinks = columnsNamed("organization_id", "company_id");
    expect(companyLinks.filter((name) => !handled(COMPANY_REFERENCES).includes(name))).toEqual([]);
    // Moved by hand in merge-run.ts. A third one would have to be added there.
    expect(columnsNamed("subject_id").sort()).toEqual(["activities.subject_id", "tasks.subject_id"]);
  });
});
