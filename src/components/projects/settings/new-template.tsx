"use client";

import { useState } from "react";
import { Plus } from "lucide-react";

import { createTemplate } from "@/app/(app)/settings/projects/actions";

import { FormDialog } from "../form-dialog";
import { TemplateFields } from "./template-fields";

export function NewTemplate() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        <Plus size={15} aria-hidden />
        New template
      </button>
      {open ? (
        <FormDialog
          title="New template"
          description="Its phases, milestones and tasks come next."
          action={createTemplate}
          submitLabel="Create template"
          savedMessage="Template created"
          onClose={() => setOpen(false)}
        >
          {(errors) => <TemplateFields errors={errors} />}
        </FormDialog>
      ) : null}
    </>
  );
}
