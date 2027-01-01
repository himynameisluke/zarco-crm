"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

import { TableWrap } from "@/components/kit/page";
import type { SortDir } from "@/lib/crm/views";
import { cn } from "@/lib/utils";

import type { Listed } from "./actions";
import { BulkBar, type BulkOptions } from "./bulk-bar";

export type TableColumn = {
  label: string;
  /** Where clicking the heading goes. Left out for a column that cannot be sorted. */
  sortHref?: string;
  /** Set on the column the list is sorted by. */
  sorted?: SortDir;
  numeric?: boolean;
  /** Hides the column until there is room for it. */
  from?: "lg" | "xl" | "2xl";
};

export type TableRow = {
  id: string;
  /** What a screen reader calls the row. */
  name: string;
  href: string;
  cells: ReactNode[];
  /** The same record as a card, for a phone. */
  card: ReactNode;
};

type RecordTableProps = {
  entity: Listed;
  columns: TableColumn[];
  rows: TableRow[];
  /** How many match in all, over every page. */
  total: number;
  /** The list's filters, for "select all". */
  query: string;
  bulk: BulkOptions;
};

const FROM = { lg: "hidden lg:table-cell", xl: "hidden xl:table-cell", "2xl": "hidden 2xl:table-cell" };

/**
 * A list of records: a table with sortable headings, or cards on a phone, with
 * boxes to tick. Give it `key={query}`, so that ticks last from page to page but
 * not when the filters change and the ticked rows may be out of sight.
 */
export function RecordTable({ entity, columns, rows, total, query, bulk }: RecordTableProps) {
  const router = useRouter();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const ids = useMemo(() => [...selected], [selected]);
  const onPage = rows.filter((r) => selected.has(r.id)).length;

  // So that a record's page can offer the one before and after it.
  useEffect(() => {
    sessionStorage.setItem(`list:${entity}`, JSON.stringify(rows.map((r) => r.id)));
  }, [entity, rows]);

  function toggle(id: string) {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  }

  function togglePage() {
    const next = new Set(selected);
    for (const { id } of rows) {
      if (onPage === rows.length) next.delete(id);
      else next.add(id);
    }
    setSelected(next);
  }

  function openRow(e: MouseEvent, href: string) {
    // Links, boxes and buttons in the row do their own thing, and so does selecting text.
    if ((e.target as Element).closest("a, button, input, label") || window.getSelection()?.toString()) return;
    if (e.metaKey || e.ctrlKey) window.open(href, "_blank", "noopener");
    else router.push(href);
  }

  return (
    <>
      <div className="card hidden overflow-hidden md:block">
        <TableWrap>
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col" className="w-0 pr-0!">
                  <PageBox checked={onPage === rows.length} mixed={onPage > 0} onChange={togglePage} />
                </th>
                {columns.map((c) => (
                  <th
                    key={c.label}
                    scope="col"
                    aria-sort={c.sorted ? (c.sorted === "asc" ? "ascending" : "descending") : undefined}
                    className={cn(c.numeric && "text-right!", c.from && FROM[c.from])}
                  >
                    {c.sortHref ? (
                      <Link href={c.sortHref} scroll={false} className="inline-flex items-center gap-1 hover:text-ink">
                        {c.label}
                        {c.sorted === "asc" ? <ArrowUp size={13} aria-hidden /> : null}
                        {c.sorted === "desc" ? <ArrowDown size={13} aria-hidden /> : null}
                      </Link>
                    ) : (
                      c.label
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className={cn("cursor-pointer", selected.has(row.id) && "--sel")}
                  onClick={(e) => openRow(e, row.href)}
                >
                  <td className="w-0 pr-0!">
                    <RowBox name={row.name} checked={selected.has(row.id)} onChange={() => toggle(row.id)} />
                  </td>
                  {row.cells.map((cell, i) => (
                    <td
                      key={columns[i].label}
                      className={cn(columns[i].numeric && "t-num text-right", columns[i].from && FROM[columns[i].from])}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </div>

      <ul className="card divide-y divide-line-soft overflow-hidden md:hidden">
        {rows.map((row) => (
          <li
            key={row.id}
            className={cn("flex cursor-pointer gap-1 py-3 pr-4 pl-1", selected.has(row.id) && "bg-link-soft")}
            onClick={(e) => openRow(e, row.href)}
          >
            <RowBox name={row.name} checked={selected.has(row.id)} onChange={() => toggle(row.id)} />
            <div className="min-w-0 flex-1">{row.card}</div>
          </li>
        ))}
      </ul>

      {ids.length > 0 ? (
        <BulkBar entity={entity} ids={ids} total={total} query={query} options={bulk} onSelect={(all) => setSelected(new Set(all))} />
      ) : null}
    </>
  );
}

const BOX = "grid size-9 shrink-0 cursor-pointer place-items-center pointer-coarse:size-[40px]";

function RowBox({ name, checked, onChange }: { name: string; checked: boolean; onChange: () => void }) {
  return (
    <label className={BOX}>
      <input type="checkbox" className="size-4 accent-link" aria-label={`Select ${name}`} checked={checked} onChange={onChange} />
    </label>
  );
}

function PageBox({ checked, mixed, onChange }: { checked: boolean; mixed: boolean; onChange: () => void }) {
  const box = useRef<HTMLInputElement>(null);
  // "Some of them" has no HTML attribute. It can only be set from a script.
  useEffect(() => {
    if (box.current) box.current.indeterminate = mixed && !checked;
  }, [mixed, checked]);
  return (
    <label className={BOX}>
      <input ref={box} type="checkbox" className="size-4 accent-link" aria-label="Select this page" checked={checked} onChange={onChange} />
    </label>
  );
}
