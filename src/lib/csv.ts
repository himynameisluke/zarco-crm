type Cell = string | number | null | undefined;

/**
 * CSV for the export routes, safe to open in a spreadsheet.
 *
 * Text that starts like a formula gets a leading apostrophe. Otherwise a
 * contact named `=HYPERLINK(…)` runs when somebody opens the export.
 */
export function toCsv(headers: string[], rows: Cell[][]): string {
  const encode = (value: Cell): string => {
    if (value == null) return "";
    if (typeof value === "number") return String(value);
    const text = /^[=+\-@\t\r]/.test(value) && !/^[+-]?[\d\s().-]+$/.test(value) ? `'${value}` : value;
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [headers, ...rows].map((row) => row.map(encode).join(",")).join("\r\n");
}

/** A CSV download. The byte order mark makes Excel read accents and £ signs properly. */
export function csvResponse(filename: string, headers: string[], rows: Cell[][]): Response {
  return new Response(`\uFEFF${toCsv(headers, rows)}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
