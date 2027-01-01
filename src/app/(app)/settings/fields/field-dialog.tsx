"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";

import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CUSTOM_FIELD_TYPES, type CustomEntity, type CustomField, type CustomFieldType } from "@/lib/crm/custom-fields-values";
import { useActionForm } from "@/lib/use-action-form";

import { saveField } from "./actions";

/** "Add field", or the pencil beside one. */
export function FieldDialogButton({ entity, field }: { entity: CustomEntity; field?: CustomField }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {field ? (
        <button type="button" className="btn btn-ghost btn-icon" aria-label={`Edit ${field.label}`} onClick={() => setOpen(true)}>
          <Pencil size={15} aria-hidden />
        </button>
      ) : (
        <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
          <Plus size={15} aria-hidden /> Add field
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <FieldForm entity={entity} field={field} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function FieldForm({ entity, field, onDone }: { entity: CustomEntity; field?: CustomField; onDone: () => void }) {
  const form = useActionForm(saveField.bind(null, entity, field?.id ?? null), { onSuccess: onDone });
  const errors = form.state?.fieldErrors;
  const [type, setType] = useState<CustomFieldType>(field?.type ?? "text");
  return (
    <form onSubmit={form.onSubmit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{field ? `Edit ${field.label}` : "Add a field"}</DialogTitle>
      </DialogHeader>
      {errors ? null : <FormError>{form.state?.error}</FormError>}
      <Field label="Name" htmlFor="field-label" error={errors?.label}>
        <input id="field-label" name="label" className="input" defaultValue={field?.label} maxLength={60} autoComplete="off" autoFocus />
      </Field>
      {field ? (
        <input type="hidden" name="type" value={field.type} />
      ) : (
        <Field label="What goes in it" htmlFor="field-type" hint="This cannot be changed later.">
          <select
            id="field-type" name="type" className="input" value={type}
            onChange={(e) => setType(e.target.value as CustomFieldType)}
          >
            {CUSTOM_FIELD_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      {type === "select" ? (
        <Field
          label="Choices"
          htmlFor="field-options"
          error={errors?.options}
          hint={field ? "One to a line. Records keep a choice you take off here." : "One to a line."}
        >
          <textarea id="field-options" name="options" className="input" rows={6} defaultValue={field?.options.join("\n")} />
        </Field>
      ) : null}
      <DialogFooter>
        <button type="button" className="btn" disabled={form.pending} onClick={onDone}>
          Cancel
        </button>
        <SubmitButton pending={form.pending}>{field ? "Save" : "Add field"}</SubmitButton>
      </DialogFooter>
    </form>
  );
}
