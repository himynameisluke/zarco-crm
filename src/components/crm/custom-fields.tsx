import { Facts } from "@/components/kit/facts";
import { Field } from "@/components/kit/form";
import {
  customInputName,
  customText,
  customValues,
  type CustomField,
  type CustomValue,
} from "@/lib/crm/custom-fields-values";

type CustomFieldsProps = {
  fields: CustomField[];
  /** The record's `custom` column. */
  values?: unknown;
};

/**
 * The workspace's own fields, for a create or edit form. Renders one Field
 * each and no wrapper, so they take their place in the form's own grid.
 */
export function CustomFieldInputs({
  fields,
  values,
  errors,
}: CustomFieldsProps & { errors?: Record<string, string> }) {
  const current = customValues(values);
  return fields.map((field) => {
    const name = customInputName(field.key);
    const id = `custom-${field.key}`;
    return (
      <Field key={field.id} label={field.label} htmlFor={id} error={errors?.[name]} optional>
        <CustomFieldInput field={field} id={id} name={name} value={current[field.key]} invalid={Boolean(errors?.[name])} />
      </Field>
    );
  });
}

function CustomFieldInput({
  field,
  id,
  name,
  value,
  invalid,
}: {
  field: CustomField;
  id: string;
  name: string;
  value: CustomValue | undefined;
  invalid: boolean;
}) {
  const shared = { id, name, className: "input", "aria-invalid": invalid || undefined };
  if (field.type === "checkbox") {
    return (
      <span className="flex h-[var(--ctrl-h)] items-center">
        {/* An empty tick box sends nothing, which would look like "not on this form". */}
        <input type="hidden" name={name} value="false" />
        <input type="checkbox" id={id} name={name} value="true" defaultChecked={value === true} className="size-5 accent-link" />
      </span>
    );
  }
  if (field.type === "select") {
    const stored = typeof value === "string" ? value : "";
    const options = stored && !field.options.includes(stored) ? [...field.options, stored] : field.options;
    return (
      <select {...shared} defaultValue={stored}>
        <option value="">Not set</option>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    );
  }
  const text = value === null || value === undefined ? "" : String(value);
  if (field.type === "date") return <input {...shared} type="date" defaultValue={text} />;
  if (field.type === "number") return <input {...shared} inputMode="decimal" defaultValue={text} autoComplete="off" />;
  return <input {...shared} defaultValue={text} maxLength={2000} autoComplete="off" />;
}

/** The workspace's own fields on a detail page. Renders nothing if none is filled in. */
export function CustomFieldFacts({ fields, values }: CustomFieldsProps) {
  const current = customValues(values);
  const facts = fields
    .map((field) => ({ label: field.label, value: customText(field, current[field.key]) }))
    .filter((fact) => fact.value !== null);
  return facts.length > 0 ? <Facts items={facts} /> : null;
}
