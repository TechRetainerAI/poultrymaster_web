"use client"

/**
 * The table every Generic report renders through.
 *
 * A column states its value ONCE (`value`). The screen, the sort, the totals
 * row, the PDF and the Excel download all come from it, so a figure cannot read
 * one way on screen and another in the file someone emails their accountant.
 * `render` may dress a cell up on screen (a badge, a colour) but never feeds an
 * export.
 *
 *   const grid = useReportGrid(columns, rows, { sort: { key: "revenue", dir: "desc" } })
 *   <GenericReportShell pdf={() => grid.pdf({ title: "Sales by product" })} …>
 *     <ReportGrid grid={grid} />
 */

import { useEffect, useMemo, useState, type ReactNode } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown, FileX2 } from "lucide-react"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { fmtMoney, useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import type { PdfExportColumn, PdfExportOptions, PdfExportSummaryCard } from "@/lib/utils/pdf-export"

export type CellFormat = "money" | "int" | "num" | "pct" | "date" | "text"
type Raw = string | number | null | undefined

export interface GridColumn<T> {
  key: string
  header: string
  /** The cell's value: sorts, totals and exports use it. Numbers stay numbers. */
  value: (row: T) => Raw
  /** How a number is shown. Defaults: number → "num", string → "text". */
  format?: CellFormat
  /** Screen-only dressing; exports still use `value`. */
  render?: (row: T) => ReactNode
  align?: "left" | "right"
  /** Totals row: sum the column, average it, or compute it from all rows. */
  total?: "sum" | "avg" | ((rows: T[]) => Raw)
  /** Extra classes for this column's cells (or per row). */
  cellClassName?: string | ((row: T) => string | undefined)
  /** Not sortable (e.g. an actions column). */
  noSort?: boolean
  /** Left out of PDF/Excel (screen-only columns such as links). */
  screenOnly?: boolean
  /** Bold, left column that names the row. */
  primary?: boolean
}

export interface SortState { key: string; dir: "asc" | "desc" }

export function formatCell(v: Raw, format: CellFormat | undefined): string {
  if (v === null || v === undefined || v === "") return "—"
  const f = format ?? (typeof v === "number" ? "num" : "text")
  if (typeof v !== "number") return String(v)
  switch (f) {
    case "money": return fmtMoney(v)
    case "int": return Math.round(v).toLocaleString()
    case "pct": return `${v.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`
    case "num": return v.toLocaleString(undefined, { maximumFractionDigits: 2 })
    default: return String(v)
  }
}

const isNumeric = <T,>(c: GridColumn<T>) => c.align === "right" || (c.format !== undefined && c.format !== "text" && c.format !== "date")

function compare(a: Raw, b: Raw): number {
  const an = a === null || a === undefined || a === "", bn = b === null || b === undefined || b === ""
  if (an || bn) return an && bn ? 0 : an ? 1 : -1          // blanks last either way
  if (typeof a === "number" && typeof b === "number") return a - b
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" })
}

export function useReportGrid<T>(columns: GridColumn<T>[], rows: T[], opts?: { sort?: SortState; totalsLabel?: string }) {
  useFmt()  // re-render when the company currency loads
  const [sort, setSort] = useState<SortState | null>(opts?.sort ?? null)

  const sorted = useMemo(() => {
    if (!sort) return rows
    const col = columns.find((c) => c.key === sort.key)
    if (!col) return rows
    const out = [...rows].sort((a, b) => compare(col.value(a), col.value(b)))
    return sort.dir === "desc" ? out.reverse() : out
  }, [rows, columns, sort])

  const totals = useMemo(() => {
    if (!columns.some((c) => c.total)) return null
    return columns.map((c) => {
      if (!c.total) return undefined
      if (typeof c.total === "function") return c.total(rows)
      const nums = rows.map((r) => c.value(r)).filter((v): v is number => typeof v === "number" && Number.isFinite(v))
      if (nums.length === 0) return 0
      const sum = nums.reduce((a, n) => a + n, 0)
      return c.total === "avg" ? sum / nums.length : sum
    })
  }, [rows, columns])

  const toggleSort = (key: string) =>
    setSort((s) => (s?.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: isNumeric(columns.find((c) => c.key === key)!) ? "desc" : "asc" }))

  const exportCols = columns.filter((c) => !c.screenOnly)
  const totalsLabel = opts?.totalsLabel ?? `Total · ${rows.length.toLocaleString()} ${rows.length === 1 ? "row" : "rows"}`

  /** The PDF/Excel definition: same columns, same order, formatted the same. */
  const pdf = (o: Omit<PdfExportOptions, "columns" | "rows" | "totalsRow"> & { summaryCards?: PdfExportSummaryCard[] }): PdfExportOptions => ({
    ...o,
    orientation: o.orientation ?? (exportCols.length > 6 ? "landscape" : "portrait"),
    columns: exportCols.map<PdfExportColumn>((c) => ({ header: c.header, align: isNumeric(c) ? "right" : "left" })),
    rows: sorted.map((r) => exportCols.map((c) => formatCell(c.value(r), c.format))),
    totalsRow: totals
      ? exportCols.map((c, i) => {
          if (i === 0 && !c.total) return totalsLabel
          const v = totals[columns.indexOf(c)]
          return v === undefined ? "" : formatCell(v, c.format)
        })
      : undefined,
  })

  return { columns, rows: sorted, count: rows.length, sort, toggleSort, totals, totalsLabel, pdf }
}

export type ReportGridModel<T> = ReturnType<typeof useReportGrid<T>>

export function ReportGrid<T>({
  grid, rowKey, onRowClick, empty = "Nothing to show for these filters.", rowClassName, caption, pageSize = 50,
}: {
  grid: ReportGridModel<T>
  rowKey: (row: T, i: number) => string | number
  onRowClick?: (row: T) => void
  empty?: ReactNode
  rowClassName?: (row: T) => string | undefined
  caption?: ReactNode
  /** Rows per screen page (exports always carry every row). 0 = no paging. */
  pageSize?: number
}) {
  const { columns, rows: allRows, sort, toggleSort, totals, totalsLabel } = grid
  const [page, setPage] = useState(0)
  const pages = pageSize > 0 ? Math.max(1, Math.ceil(allRows.length / pageSize)) : 1
  const current = Math.min(page, pages - 1)
  // Back to the first page whenever the rows change (new filter, new sort).
  useEffect(() => { setPage(0) }, [allRows])
  const rows = pages > 1 ? allRows.slice(current * pageSize, (current + 1) * pageSize) : allRows
  return (
    <div className="rounded-lg border border-slate-200 overflow-hidden">
      {caption && <div className="px-4 py-3 border-b border-slate-200 bg-white text-sm font-semibold text-slate-800">{caption}</div>}
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((c) => {
                const active = sort?.key === c.key
                const Icon = !active ? ArrowUpDown : sort!.dir === "asc" ? ArrowUp : ArrowDown
                return (
                  <TableHead key={c.key} className={cn(isNumeric(c) && "text-right", "whitespace-nowrap")}
                    aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}>
                    {c.noSort ? c.header : (
                      <button type="button" onClick={() => toggleSort(c.key)}
                        className={cn("inline-flex items-center gap-1 hover:text-emerald-700", isNumeric(c) && "flex-row-reverse")}>
                        {c.header}
                        <Icon className={cn("h-3 w-3 print:hidden", active ? "opacity-100" : "opacity-40")} aria-hidden />
                      </button>
                    )}
                  </TableHead>
                )
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns.length} className="py-12 text-center text-slate-500">
                  <FileX2 className="h-6 w-6 mx-auto mb-2 text-slate-300" aria-hidden />
                  {empty}
                </TableCell>
              </TableRow>
            ) : rows.map((r, i) => (
              <TableRow key={rowKey(r, i)} onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={cn(onRowClick && "cursor-pointer hover:bg-emerald-50/60", rowClassName?.(r))}>
                {columns.map((c) => {
                  const extra = typeof c.cellClassName === "function" ? c.cellClassName(r) : c.cellClassName
                  return (
                    <TableCell key={c.key} className={cn(isNumeric(c) && "text-right tabular-nums whitespace-nowrap", c.primary && "font-medium text-slate-900", extra)}>
                      {c.render ? c.render(r) : formatCell(c.value(r), c.format)}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
          {totals && allRows.length > 0 && (
            <TableFooter>
              <TableRow className="bg-slate-50 font-semibold">
                {columns.map((c, i) => (
                  <TableCell key={c.key} className={cn(isNumeric(c) && "text-right tabular-nums whitespace-nowrap")}>
                    {i === 0 && !c.total ? totalsLabel : totals[i] === undefined ? "" : formatCell(totals[i], c.format)}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>
      {pages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-4 py-2 text-sm text-slate-600 print:hidden">
          <span>Showing {(current * pageSize + 1).toLocaleString()}–{Math.min((current + 1) * pageSize, allRows.length).toLocaleString()} of {allRows.length.toLocaleString()} · totals cover all rows</span>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setPage(current - 1)} disabled={current === 0}
              className="rounded-md border border-slate-300 px-3 py-1 disabled:opacity-40 hover:bg-slate-50">Previous</button>
            <span className="px-2 tabular-nums">{current + 1} / {pages}</span>
            <button type="button" onClick={() => setPage(current + 1)} disabled={current >= pages - 1}
              className="rounded-md border border-slate-300 px-3 py-1 disabled:opacity-40 hover:bg-slate-50">Next</button>
          </div>
        </div>
      )}
    </div>
  )
}

/** A headline figure, optionally with its change against the comparison period. */
export function KpiTile({
  label, value, hint, change, upIsGood = true, tone,
}: {
  label: string
  value: string
  hint?: ReactNode
  /** Percentage change vs the comparison period; null = no comparison possible. */
  change?: number | null
  upIsGood?: boolean
  tone?: "good" | "bad" | "neutral"
}) {
  const good = change == null ? null : change === 0 ? null : (change > 0) === upIsGood
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 print:p-3 flex flex-col gap-1 min-w-0">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={cn("text-xl sm:text-2xl font-semibold tabular-nums tracking-tight truncate",
        tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-rose-700" : "text-slate-900")} title={value}>{value}</div>
      {change !== undefined && (
        <div className={cn("text-xs font-medium", good === null ? "text-slate-500" : good ? "text-emerald-700" : "text-amber-700")}>
          {change === null ? "No earlier figures to compare"
            : change === 0 ? "No change vs comparison period"
            : `${change > 0 ? "▲" : "▼"} ${Math.abs(change).toLocaleString(undefined, { maximumFractionDigits: 1 })}% vs comparison period`}
        </div>
      )}
      {hint && <div className="text-xs text-slate-500">{hint}</div>}
    </div>
  )
}

/** % change from `before` to `now`; null when there is nothing to compare with. */
export function pctChange(now: number, before: number | null | undefined): number | null {
  if (before === null || before === undefined || before === 0) return null
  return ((now - before) / Math.abs(before)) * 100
}

/** The period of equal length just before [from, to] (ISO dates). */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const d = (s: string) => new Date(`${s}T00:00:00Z`)
  const iso = (x: Date) => x.toISOString().slice(0, 10)
  const days = Math.round((d(to).getTime() - d(from).getTime()) / 86_400_000) + 1
  const end = new Date(d(from).getTime() - 86_400_000)
  const start = new Date(end.getTime() - (days - 1) * 86_400_000)
  return { from: iso(start), to: iso(end) }
}
