"use client";

import { useState } from "react";
import { ExternalLink, Link2, Plus, Trash2 } from "lucide-react";

import { addLink, deleteLink } from "@/app/(app)/projects/actions";
import { EmptyState } from "@/components/empty-state";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Field } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { formatDateShort } from "@/lib/format";
import { optionsOf, PROJECT_LINK_KIND_LABELS } from "@/lib/projects/labels";
import type { ProjectDetail } from "@/lib/projects/queries";

import { FormDialog, SelectField } from "./form-dialog";

type ProjectLink = ProjectDetail["links"][number];

/** Where a link goes, or null if it is not a web address. Some old ones are not. */
function webAddress(url: string): URL | null {
  try {
    const address = new URL(url);
    return ["http:", "https:"].includes(address.protocol) ? address : null;
  } catch {
    return null;
  }
}

/** Documents, repositories and folders kept somewhere else. */
export function LinksPanel({ projectId, links }: { projectId: string; links: ProjectLink[] }) {
  const [adding, setAdding] = useState(false);
  const add = (
    <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
      <Plus size={15} aria-hidden />
      Add link
    </button>
  );

  return (
    <>
      {links.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Link2}
            title="No links yet"
            description="Keep the project's documents, repositories and folders within reach."
            action={add}
          />
        </div>
      ) : (
        <Section title="Links" action={add} flush>
          <ul className="border-t border-line-soft">
            {links.map((link) => {
              const address = webAddress(link.url);
              const kind = PROJECT_LINK_KIND_LABELS[link.kind as keyof typeof PROJECT_LINK_KIND_LABELS];
              return (
                <li
                  key={link.id}
                  className="flex items-center justify-between gap-3 border-b border-line-soft px-4 py-3 last:border-b-0"
                >
                  <div className="min-w-0">
                    {address ? (
                      <a
                        href={address.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="link inline-flex max-w-full items-center gap-1.5 font-medium"
                      >
                        <span className="truncate">{link.title}</span>
                        <ExternalLink size={14} className="shrink-0" aria-label="Opens in a new tab" />
                      </a>
                    ) : (
                      <span className="font-medium break-words">{link.title}</span>
                    )}
                    <p className="truncate text-[13px] text-ink-3">
                      {[kind, address?.host ?? "Not a web address", `added ${formatDateShort(link.createdAt)}`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <ConfirmButton
                    action={() => deleteLink(projectId, link.id)}
                    title="Remove this link?"
                    description={`“${link.title}” is removed from the project. What it points to is not touched.`}
                    confirmLabel="Remove link"
                    ariaLabel={`Remove ${link.title}`}
                    className="btn btn-ghost btn-icon"
                  >
                    <Trash2 size={15} aria-hidden />
                  </ConfirmButton>
                </li>
              );
            })}
          </ul>
        </Section>
      )}
      {adding ? (
        <FormDialog
          title="Add a link"
          action={addLink.bind(null, projectId)}
          submitLabel="Add link"
          savedMessage="Link added"
          onClose={() => setAdding(false)}
        >
          {(errors) => (
            <>
              <Field label="Name" htmlFor="title" error={errors?.title}>
                <input id="title" name="title" className="input" aria-invalid={Boolean(errors?.title)} />
              </Field>
              <Field label="Web address" htmlFor="url" error={errors?.url}>
                <input
                  id="url"
                  name="url"
                  type="url"
                  className="input"
                  placeholder="https://"
                  aria-invalid={Boolean(errors?.url)}
                />
              </Field>
              <SelectField
                label="Kind"
                name="kind"
                options={optionsOf(PROJECT_LINK_KIND_LABELS)}
                empty="Not set"
                error={errors?.kind}
              />
            </>
          )}
        </FormDialog>
      ) : null}
    </>
  );
}
