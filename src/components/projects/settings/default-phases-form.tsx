"use client";

import { useState } from "react";
import { toast } from "sonner";

import { saveDefaultPhases } from "@/app/(app)/settings/projects/actions";
import { FormError, SubmitButton } from "@/components/kit/form";
import { useActionForm } from "@/lib/use-action-form";

import { phaseDrafts, PhaseList } from "./phase-list";

/** The phases a project takes when it has no template. Give it the version as its `key`. */
export function DefaultPhasesForm({ phases: saved, version }: { phases: string[]; version?: string }) {
  const [phases, setPhases] = useState(() => phaseDrafts(saved));
  const form = useActionForm(saveDefaultPhases, { onSuccess: () => void toast.success("Usual phases saved") });
  const names = phases.map((phase) => phase.name);
  return (
    <form onSubmit={form.onSubmit} className="grid gap-3">
      <input type="hidden" name="phases" value={JSON.stringify(names)} />
      {version ? <input type="hidden" name="version" value={version} /> : null}
      <div>
        <PhaseList phases={phases} onChange={setPhases} />
      </div>
      <FormError>{form.state?.error}</FormError>
      <div className="flex justify-end">
        <SubmitButton pending={form.pending} tone="plain">
          Save phases
        </SubmitButton>
      </div>
    </form>
  );
}
