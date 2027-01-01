import "server-only";
import { cache } from "react";
import { and, asc, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { customFields } from "@/lib/db/schema";

import type { CustomEntity, CustomField } from "./custom-fields-values";

export { customValues, mergeCustom, parseCustomFields } from "./custom-fields-values";
export type { CustomField, CustomValues } from "./custom-fields-values";

/** The extra fields this workspace keeps on a kind of record, in their order. */
export const getCustomFields = cache(
  async (workspaceId: string, entity: CustomEntity): Promise<CustomField[]> =>
    db
      .select({
        id: customFields.id,
        key: customFields.key,
        label: customFields.label,
        type: customFields.type,
        options: customFields.options,
      })
      .from(customFields)
      .where(and(eq(customFields.workspaceId, workspaceId), eq(customFields.entity, entity)))
      .orderBy(asc(customFields.position), asc(customFields.createdAt)),
);
