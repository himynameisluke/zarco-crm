import Link from "next/link";

type PaginationProps = {
  page: number;
  pageSize: number;
  total: number;
  /** The link to a page, keeping the list's filters. */
  hrefFor: (page: number) => string;
  /** What is being counted: "contacts". */
  noun: string;
};

/** "1–50 of 212 contacts", with links either way. Hidden buttons when there is one page. */
export function Pagination({ page, pageSize, total, hrefFor, noun }: PaginationProps) {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <div className="flex items-center justify-between gap-3 px-1 py-3 text-[13px] text-ink-3">
      <p className="t-num">
        {total <= pageSize
          ? `${total.toLocaleString("en-GB")} ${noun}`
          : `${first.toLocaleString("en-GB")}–${last.toLocaleString("en-GB")} of ${total.toLocaleString("en-GB")} ${noun}`}
      </p>
      {total > pageSize ? (
        <nav aria-label="Pages" className="flex gap-2">
          {page > 1 ? (
            <Link className="btn btn-sm" href={hrefFor(page - 1)} rel="prev">
              Previous
            </Link>
          ) : null}
          {last < total ? (
            <Link className="btn btn-sm" href={hrefFor(page + 1)} rel="next">
              Next
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}

/** Reads `?page=` safely: anything that is not a page that exists becomes page 1. */
export function parsePage(value: unknown): number {
  const n = typeof value === "string" ? Number.parseInt(value, 10) : 1;
  return Number.isFinite(n) && n >= 1 && n <= 100_000 ? n : 1;
}
