import type { SimilarRecord } from "@/lib/crm/contacts-save";
import { cn } from "@/lib/utils";

type SimilarRecordsProps = { title: string; path: string; records: SimilarRecord[] };

/** Records that look like the one being typed. Saving anyway is allowed: the server knows these were seen. */
export function SimilarRecords({ title, path, records }: SimilarRecordsProps) {
  return (
    // Always there, or a screen reader would not read out what appears in it.
    // While it is empty the margin takes back the form's gap.
    <div aria-live="polite" className={cn("sm:col-span-2", records.length === 0 && "-mb-4")}>
      {records.length > 0 ? (
        <div className="rounded-md bg-warn-bg px-3 py-2.5 text-[13.5px]">
          <p className="font-semibold text-warn-text">{title}</p>
          <ul className="mt-1 grid gap-1">
            {records.map((r) => (
              <li key={r.id} className="[overflow-wrap:anywhere]">
                <a href={`${path}/${r.id}`} target="_blank" rel="noopener" className="link font-medium">
                  {r.name}
                </a>{" "}
                <span className="text-ink-2">
                  {r.reason}
                  {r.detail ? ` · ${r.detail}` : ""}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[12.5px] text-ink-3">They open in a new tab. Carry on if this is somebody or something else.</p>
        </div>
      ) : null}
      <input type="hidden" name="seen" value={records.map((r) => r.id).join(",")} />
    </div>
  );
}
