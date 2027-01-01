import { readBody } from "@/lib/body-limit";

/** The fields of a form-encoded request, or null if it is not one or is far too long. */
export async function readForm(request: Request): Promise<URLSearchParams | null> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/x-www-form-urlencoded")) return null;
  const text = await readBody(request, 16 * 1024);
  return text === null ? null : new URLSearchParams(text);
}
