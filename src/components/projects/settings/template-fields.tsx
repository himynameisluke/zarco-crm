import { Field } from "@/components/kit/form";
import { optionsOf, PROJECT_TYPE_LABELS } from "@/lib/projects/labels";

import { SelectField } from "../form-dialog";

/** What a template is called and what it is for. */
export function TemplateFields({
  template,
  errors,
}: {
  template?: { name: string; description: string | null; projectType: string | null };
  errors: Record<string, string> | undefined;
}) {
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="name" error={errors?.name}>
          <input
            id="name"
            name="name"
            className="input"
            defaultValue={template?.name}
            aria-invalid={Boolean(errors?.name)}
          />
        </Field>
        <SelectField
          label="Type of project"
          name="projectType"
          options={optionsOf(PROJECT_TYPE_LABELS)}
          empty="Any"
          defaultValue={template?.projectType}
          error={errors?.projectType}
        />
      </div>
      <Field label="When to use it" htmlFor="description" error={errors?.description} optional>
        <textarea
          id="description"
          name="description"
          className="input min-h-20"
          defaultValue={template?.description ?? ""}
          aria-invalid={Boolean(errors?.description)}
        />
      </Field>
    </div>
  );
}
