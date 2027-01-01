"use client";

import { useState } from "react";

export type TemplateOption = { id: string; name: string; subject: string; bodyHtml: string };

/** Starts an email from a saved template. Asks first if something is written already. */
export function TemplateStart({
  templates,
  isEmpty,
  onUse,
}: {
  templates: TemplateOption[];
  isEmpty: () => boolean;
  onUse: (template: TemplateOption) => void;
}) {
  const [asking, setAsking] = useState<TemplateOption>();
  if (templates.length === 0) return null;

  function use(template: TemplateOption) {
    setAsking(undefined);
    onUse(template);
  }

  return (
    <div>
      <select
        className="input w-full sm:w-64"
        aria-label="Start from a template"
        value=""
        onChange={(e) => {
          const template = templates.find((t) => t.id === e.target.value);
          if (!template) return;
          if (isEmpty()) use(template);
          else setAsking(template);
        }}
      >
        <option value="">Start from a template…</option>
        {templates.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      {asking ? (
        <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-[13.5px]">
          Replace what you have written with “{asking.name}”?
          <button type="button" className="btn btn-sm" onClick={() => use(asking)}>
            Replace it
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAsking(undefined)}>
            Keep mine
          </button>
        </p>
      ) : null}
    </div>
  );
}
