import type { PostalAddress } from "./types";

/** An address on one line, without the country, or null if there is nothing in it. */
export function addressLine(a: Omit<PostalAddress, "country"> | null | undefined): string | null {
  return a ? [a.addressLine, a.city, a.postcode].filter((part) => part?.trim()).join(", ") || null : null;
}
