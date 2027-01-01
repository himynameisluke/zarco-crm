"use client";

import { FormError, SubmitButton } from "@/components/kit/form";
import type { AuthorizeParams } from "@/lib/oauth/authorize-request";
import { useActionForm } from "@/lib/use-action-form";

import { decide } from "./actions";

export function ConsentForm({ params, workspaceId }: { params: AuthorizeParams; workspaceId: string }) {
  const form = useActionForm(decide.bind(null, params, workspaceId));
  return (
    <form onSubmit={form.onSubmit} className="grid gap-3">
      <FormError>{form.state?.error}</FormError>
      <div className="grid grid-cols-2 gap-2">
        <button type="submit" name="decision" value="deny" className="btn" disabled={form.pending}>
          Do not allow
        </button>
        <SubmitButton name="decision" value="allow" pending={form.pending} pendingLabel="Connecting…">
          Allow
        </SubmitButton>
      </div>
    </form>
  );
}
