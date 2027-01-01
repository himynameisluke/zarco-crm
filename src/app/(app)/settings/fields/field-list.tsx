"use client";

import { useTransition } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { ConfirmButton } from "@/components/kit/confirm-button";
import { CUSTOM_FIELD_TYPES, type CustomEntity, type CustomField } from "@/lib/crm/custom-fields-values";
import { counted } from "@/lib/crm/views";

import { deleteField, shiftField } from "./actions";
import { FieldDialogButton } from "./field-dialog";

const NOUN: Record<CustomEntity, [string, string]> = {
  contact: ["contact", "contacts"],
  organization: ["company", "companies"],
  deal: ["deal", "deals"],
};

type FieldListProps = { entity: CustomEntity; fields: Array<CustomField & { used: number }>; canEdit: boolean };

/** One kind of record's fields, in the order forms show them. */
export function FieldList({ entity, fields, canEdit }: FieldListProps) {
  const [pending, startTransition] = useTransition();
  const shift = (id: string, by: -1 | 1) =>
    startTransition(async () => {
      const result = await shiftField(id, by);
      if (result.error) toast.error(result.error);
    });

  return (
    <ul className="divide-y divide-line-soft border-t border-line-soft">
      {fields.map((field, i) => {
        const type = CUSTOM_FIELD_TYPES.find((t) => t.value === field.type)?.label;
        const use = counted(field.used, ...NOUN[entity]);
        return (
          <li key={field.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 pr-2 pl-4">
            <div className="min-w-0 flex-[1_1_12rem]">
              <p className="text-[13.5px] font-semibold [overflow-wrap:anywhere]">{field.label}</p>
              <p className="text-[12.5px] text-ink-3 [overflow-wrap:anywhere]">
                {field.type === "select" ? `${type}: ${field.options.join(", ")}` : type}
                {field.used ? `. Filled in on ${use}` : ""}
              </p>
            </div>
            {canEdit ? (
              <div className="flex">
                <button
                  type="button" className="btn btn-ghost btn-icon" aria-label={`Move ${field.label} up`}
                  disabled={pending || i === 0} onClick={() => shift(field.id, -1)}
                >
                  <ArrowUp size={15} aria-hidden />
                </button>
                <button
                  type="button" className="btn btn-ghost btn-icon" aria-label={`Move ${field.label} down`}
                  disabled={pending || i === fields.length - 1} onClick={() => shift(field.id, 1)}
                >
                  <ArrowDown size={15} aria-hidden />
                </button>
                <FieldDialogButton entity={entity} field={field} />
                <ConfirmButton
                  className="btn btn-ghost btn-icon"
                  ariaLabel={`Remove ${field.label}`}
                  title={`Remove the field ${field.label}?`}
                  description={
                    field.used
                      ? `What is filled in on ${use} goes with it. This cannot be undone.`
                      : "Nobody has filled it in, so nothing is lost."
                  }
                  confirmLabel="Remove field"
                  successMessage={`${field.label} removed`}
                  action={deleteField.bind(null, field.id)}
                >
                  <Trash2 size={15} aria-hidden />
                </ConfirmButton>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
