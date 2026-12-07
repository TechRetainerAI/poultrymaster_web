"use client"

// Livestock reports on poultry's report frame (components/reports/report-shell):
// the back button to All reports, the report header with farm / period /
// currency, the period picker, summary tiles (SumTile), and PDF / Email export
// built from the report's first table. A report is data in, tables out:
//
//   <LivestockReport title=... range={useReportRange(fetch)} tiles=[...] sections=[...]>
//
// Each table column gives `value` (what is exported and sorted on) and,
// optionally, `cell` (what is drawn), so the PDF can never disagree with the
// screen.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { ReportShell, SumTile } from "@/components/reports/report-shell"
import type { PdfExportOptions } from "@/lib/utils/pdf-export"
import { defaultReportRange } from "@/lib/date-ranges"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"

export const LIVESTOCK_REPORTS_HREF = "/livestock/reports"

/** Loads a report for a date range (poultry's default: the last 30 days) and reloads on change. */
export function useReportRange<T>(fetcher: (from: string, to: string) => Promise<T>, deps: unknown[] = []) {
  const initial = useMemo(() => defaultReportRange(), [])
  const [from, setFrom] = useState(initial.from)
  const [to, setTo] = useState(initial.to)
  const [data, setData] = useState<T | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setBusy(true); setError(null)
    try { setData(await fetcher(from, to)) } catch (e: any) { setError(e?.message ?? String(e)) }
    finally { setBusy(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, ...deps])
  useEffect(() => { void load() }, [load])
  return { from, to, setFrom, setTo, data, busy, error, setError, load }
}

/** The same, for a report that is a snapshot of today (no period). */
export function useReportNow<T>(fetcher: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setBusy(true); setError(null)
    try { setData(await fetcher()) } catch (e: any) { setError(e?.message ?? String(e)) }
    finally { setBusy(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => { void load() }, [load])
  return { data, busy, error, setError, load }
}

export type ColKind = "text" | "money" | "num" | "date" | "pct"
export interface RCol<R> {
  label: string
  value: (r: R) => string | number | null | undefined
  kind?: ColKind
  /** Drawn on screen instead of the formatted value. */
  cell?: (r: R) => ReactNode
  /** Totals row: sum this column. */
  total?: boolean
}
export interface RSection<R = any> {
  title?: string
  note?: ReactNode
  rows: R[]
  cols: RCol<R>[]
  rowKey: (r: R, i: number) => string | number
  empty?: string
  pageSize?: number
}
export interface RTile { label: string; value: string; accent?: "green" | "rose" | "indigo" }

const right = (k?: ColKind) => k === "money" || k === "num" || k === "pct"

function useFormat() {
  const money = useFmt()
  return useCallback((v: string | number | null | undefined, k: ColKind = "text"): string => {
    if (v == null || v === "") return "—"
    if (k === "money") return money(Number(v))
    if (k === "num") return (Math.round(Number(v) * 100) / 100).toLocaleString()
    if (k === "pct") return `${v}%`
    if (k === "date") return formatDateShort(String(v))
    return String(v)
  }, [money])
}

export function ReportSection<R>({ s }: { s: RSection<R> }) {
  const f = useFormat()
  const pg = usePagination(s.rows, s.pageSize ?? 25)
  const totals = s.cols.some((c) => c.total)
  const body = s.rows.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">{s.empty ?? "Nothing in these dates."}</p> : (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader><TableRow>{s.cols.map((c) => <TableHead key={c.label} className={cn(right(c.kind) && "text-right")}>{c.label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {pg.pageItems.map((r, i) => (
            <TableRow key={s.rowKey(r, i)}>
              {s.cols.map((c) => (
                <TableCell key={c.label} className={cn(right(c.kind) && "text-right tabular-nums", c.kind === "date" && "whitespace-nowrap")}>
                  {c.cell ? c.cell(r) : f(c.value(r), c.kind)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
        {totals && (
          <TableFooter>
            <TableRow>
              {s.cols.map((c, i) => (
                <TableCell key={c.label} className={cn("font-semibold", right(c.kind) && "text-right tabular-nums")}>
                  {c.total ? f(s.rows.reduce((t, r) => t + (Number(c.value(r)) || 0), 0), c.kind) : i === 0 ? "Total" : ""}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        )}
      </Table>
      {s.rows.length > (s.pageSize ?? 25) && <DataPagination {...pg.paginationProps} variant="records" />}
    </div>
  )
  return (
    <Card className="mb-4">
      {s.title && <CardHeader className="pb-2"><CardTitle className="text-base">{s.title}</CardTitle>{s.note && <div className="text-xs text-slate-500">{s.note}</div>}</CardHeader>}
      <CardContent className={s.title ? undefined : "pt-4"}>{body}</CardContent>
    </Card>
  )
}

export function LivestockReport({
  title, description, range, now, tiles = [], sections, filters, filterSummary, onClearFilters, children, pdfSection = 0,
}: {
  title: string
  description: string
  range?: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void; busy: boolean; error: string | null; setError: (v: string | null) => void }
  now?: { busy: boolean; error: string | null; setError: (v: string | null) => void }
  tiles?: RTile[]
  sections: RSection[]
  filters?: ReactNode
  filterSummary?: Record<string, string | number | null | undefined>
  onClearFilters?: () => void
  children?: ReactNode
  pdfSection?: number
}) {
  const f = useFormat()
  const st = range ?? now!
  const s = sections[pdfSection]
  const pdf = useMemo<PdfExportOptions | undefined>(() => s ? {
    title: `Livestock ${title}`,
    filename: `livestock-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    summaryCards: tiles.map((t) => ({ label: t.label, value: t.value, accent: t.accent })),
    columns: s.cols.map((c) => ({ header: c.label, align: right(c.kind) ? "right" : "left" })),
    rows: s.rows.map((r) => s.cols.map((c) => f(c.value(r), c.kind))),
    headFillColor: [180, 83, 9],
  } : undefined, [s, tiles, title, f])

  return (
    <ReportShell
      backHref={LIVESTOCK_REPORTS_HREF}
      title={title}
      description={description}
      busy={st.busy} error={st.error} onClearError={() => st.setError(null)}
      fromDate={range?.from} toDate={range?.to}
      onFromDateChange={range?.setFrom} onToDateChange={range?.setTo}
      filters={filters}
      filterSummary={filterSummary}
      onClearFilters={onClearFilters}
      mobileCards={sections.length <= 1 && !children}
      pdf={pdf}
      summary={tiles.length > 0 ? <>{tiles.map((t) => <SumTile key={t.label} label={t.label} value={t.value} accent={t.accent} />)}</> : undefined}
    >
      {children}
      {sections.map((sec, i) => <ReportSection key={sec.title ?? i} s={sec} />)}
    </ReportShell>
  )
}
