import type { CompanyValues } from "@/lib/enrichment/values";

/**
 * Puts what a lookup found into the company form. Anything already typed stays,
 * apart from the name and domain: choosing a company is choosing those.
 */
export function fillCompanyForm(form: HTMLFormElement, found: CompanyValues) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const setText = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  for (const [name, value] of Object.entries(found)) {
    if (!value) continue;
    const input = form.elements.namedItem(name);
    const isArea = input instanceof HTMLTextAreaElement;
    if (!isArea && !(input instanceof HTMLInputElement)) continue;
    if (input.value.trim() && name !== "name" && name !== "domain") continue;
    (isArea ? setText : setValue).call(input, value);
    // So that React and the form notice, as if it had been typed.
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const details = input.closest("details");
    if (details) details.open = true;
  }
}
