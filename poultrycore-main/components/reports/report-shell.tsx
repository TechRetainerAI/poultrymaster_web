"use client"

/**
 * Shared scaffolding for Water Company reports (Prompt 2 §16).
 *
 * Each report page renders a <ReportShell> with:
 *   - The company name + report title (printable)
 *   - A date range picker (optional, can be hidden)
 *   - Custom filter UI via the `filters` slot
 *   - Summary cards via the `summary` slot
 *   - A table via the `children` slot
 *   - An Export PDF button (uses window.print() against a print-friendly layout)
 *
 * The header + sidebar are hidden in print via `print:hidden` so the PDF
 * contains just the report.
 */

import { PrintLogo } from "@/components/company/company-logo"
import { ReactNode, useEffect, useState } from "react"
import Link from "next/link"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Loader2, ArrowLeft, Printer, AlertCircle, Mail, ChevronDown, ChevronUp } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useFarmSettingsStore } from "@/lib/currency"
import { useLogout } from "@/hooks/use-logout"
import { PeriodSelect } from "@/components/ui/period-select"
import { rangeToPeriod, defaultReportRange } from "@/lib/date-ranges"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { exportTableToPdf, emailTableAsPdf, type PdfExportOptions, type PdfExportColumn } from "@/lib/utils/pdf-export"
import { cn } from "@/lib/utils"

export interface ReportShellProps {
  title: string
  description?: string
  busy?: boolean
  error?: string | null
  onClearError?: () => void
  /**
   * Which frame to draw around the report.
   *
   *   "report"  (default) the catalogue chrome: a back button to `backHref`,
   *             the emerald accent bar, the white card and the farm / period /
   *             currency / generated header. What all 43 callers get today.
   *
   *   "page"    a plain page: NO back button, no card, and a Money-page header
   *             instead of the eyebrow one. For a statement that is reached
   *             from the sidebar rather than from the Reports catalogue -- there
   *             is nothing behind it to go back to, and a page that is not a
   *             report should not be wearing a report's frame.
   *
   * The BODY is identical either way. Only the frame changes, so the figures on
   * the two routes cannot drift apart.
   */
  chrome?: "report" | "page"
  /** Optional icon for the "page" chrome's header tile. Ignored by "report". */
  pageIcon?: ReactNode
  // Back-link target for the "Reports" button. Defaults to the water reports
  // index; poultry driver reports pass "/poultry-reports".
  backHref?: string
  // Date-range filter — usually present, omit when the report is point-in-time.
  fromDate?: string
  toDate?: string
  onFromDateChange?: (v: string) => void
  onToDateChange?: (v: string) => void
  /** @deprecated Filters now refetch automatically; the toolbar shows "Clear
   *  filters" instead of a manual refresh. Still accepted so existing pages
   *  compile, but no longer rendered. */
  onRefresh?: () => void
  // Reset this report's own custom filters (the `filters` slot) back to their
  // defaults. The shell already resets the date range on "Clear filters"; pass
  // this so pages with extra dropdowns clear those too.
  onClearFilters?: () => void
  // Free-form filters rendered to the right of the date range.
  filters?: ReactNode
  // Summary tiles rendered above the table.
  summary?: ReactNode
  children: ReactNode

  // Prompt 2 Part 3 §2/§3 — capture the active filter selections so the PDF
  // shows "Filters used: …" and the future email log can replay the query.
  // Pass an object with simple key→value entries (e.g. { Customer: "Acme",
  // "Payment method": "MoMo" }). Empty / falsy values are skipped.
  filterSummary?: Record<string, string | number | null | undefined>

  // Vector-PDF definition for this report (columns + rows + summary lines).
  // When provided, "Export PDF" downloads it and "Email report" sends it via
  // the single POST /api/Email/Report endpoint (lib/utils/pdf-export.ts). May
  // be a getter so the latest filtered data is captured at click time. When
  // omitted, Export falls back to window.print() and Email is disabled.
  pdf?: PdfExportOptions | (() => PdfExportOptions)

  /**
   * Phones render the report as scorecards built from `pdf` (columns + rows)
   * instead of the wide table. Pass false where `children` is more than the one
   * table that `pdf` describes — a rollup plus a detail list, say — and render
   * <ReportTableCards> around the wide parts yourself.
   */
  mobileCards?: boolean

  /** Extra toolbar buttons, left of "Email report" (Generic: Excel, Pin). Screen only. */
  actions?: ReactNode
  /** Hide Email / Export PDF: for a page that brings its own (permission-checked) export buttons. */
  hideExports?: boolean
}

export function ReportShell({
  title, description, busy, error, onClearError, backHref = "/water-reports",
  chrome = "report", pageIcon,
  fromDate, toDate, onFromDateChange, onToDateChange, onClearFilters,
  filters, summary, children, filterSummary, pdf, mobileCards: mobileCardsProp = true, actions, hideExports = false,
}: ReportShellProps) {
  const isReport = chrome === "report"
  const farmName = useAuthStore((s) => s.activeFarmName)
  const user = useAuthStore((s) => s.user)
  const companyEmail = useAuthStore((s) => s.companies.find((c) => c.farmId === s.activeFarmId)?.email)
  const settings = useFarmSettingsStore((s) => s.settings)
  const logout = useLogout()
  const { toast } = useToast()

  // Render the "Generated" timestamp only after mount. Computing `new Date()`
  // during render makes the server and client HTML differ (the clock moves
  // between SSR and hydration), which trips React's hydration check.
  const [generatedAt, setGeneratedAt] = useState("")
  useEffect(() => { setGeneratedAt(new Date().toLocaleString()) }, [])

  const [emailOpen, setEmailOpen] = useState(false)
  const [recipient, setRecipient] = useState("")
  const [sending, setSending] = useState(false)
  const [downloading, setDownloading] = useState(false)

  const generatedBy = user?.username || user?.email || "—"
  const activeFilters = Object.entries(filterSummary ?? {})
    .filter(([, v]) => v != null && String(v).trim().length > 0 && String(v).trim().toUpperCase() !== "ALL")

  // Inverted date range — the page's fetch will return nothing; warn the user
  // instead of showing a silently-empty report.
  const invalidRange = !!(fromDate && toDate && fromDate > toDate)

  // Changing a filter already refetches, so the toolbar offers "Clear filters"
  // rather than a redundant refresh: reset the date range to the default window
  // and let the page reset its own custom filters via onClearFilters.
  const hasDateRange = !!(onFromDateChange && onToDateChange)
  const defaultRange = defaultReportRange()
  const rangeIsDefault = !hasDateRange || (fromDate === defaultRange.from && toDate === defaultRange.to)
  const canClear = (!rangeIsDefault || activeFilters.length > 0) && !busy
  function clearFilters() {
    if (hasDateRange) {
      onFromDateChange!(defaultRange.from)
      onToDateChange!(defaultRange.to)
    }
    onClearFilters?.()
  }

  // Enrich the page's PDF definition with the metadata the shell already knows
  // (company, period, currency, who generated it, active filters) so every
  // report gets a consistent branded letterhead without each page repeating it.
  const withBrandMeta = (opts: PdfExportOptions): PdfExportOptions => ({
    ...opts,
    farmName: opts.farmName ?? farmName ?? undefined,
    fromDate: opts.fromDate ?? fromDate,
    toDate: opts.toDate ?? toDate,
    generatedBy: opts.generatedBy ?? (generatedBy !== "—" ? generatedBy : undefined),
    currencyLabel:
      opts.currencyLabel ?? `${settings?.currencyCode ?? "GHS"} (${settings?.currencySymbol ?? "GHC"})`,
    filtersUsed:
      opts.filtersUsed ??
      (activeFilters.length > 0
        ? activeFilters.map(([k, v]) => ({ label: k, value: String(v) }))
        : undefined),
  })

  const resolvePdf = (): PdfExportOptions | undefined => (typeof pdf === "function" ? pdf() : pdf)
  // Render-time copy (for the record count + disabled state); handlers re-resolve
  // at click time so the latest filtered data is captured.
  const resolvedPdf = resolvePdf()
  const recordCount = resolvedPdf?.rows?.length
  // The phone card view is built from that same definition, so it only exists
  // where a report supplies one AND has rows: an empty report falls back to the
  // table so its own "nothing here" row is what the user sees.
  const mobileCards = mobileCardsProp && !!(resolvedPdf?.columns?.length && resolvedPdf?.rows?.length)

  async function exportPdf() {
    const opts = resolvePdf()
    if (!opts) { window.print(); return }   // fallback for pages not yet converted
    setDownloading(true)
    try {
      await exportTableToPdf(withBrandMeta(opts))
    } catch (e: any) {
      toast({ title: "Export failed", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setDownloading(false)
    }
  }

  function openEmail() {
    setRecipient(companyEmail || user?.email || "")
    setEmailOpen(true)
  }

  async function sendEmail() {
    const opts = resolvePdf()
    if (!opts) return
    // Accept several addresses, comma / semicolon / newline separated.
    const recipients = recipient.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean)
    if (recipients.length === 0) {
      toast({ title: "Enter at least one email", variant: "destructive" })
      return
    }
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const invalid = recipients.filter((e) => !emailRe.test(e))
    if (invalid.length > 0) {
      toast({ title: "Invalid email address", description: invalid.join(", "), variant: "destructive" })
      return
    }
    setSending(true)
    try {
      const res = await emailTableAsPdf(withBrandMeta(opts), { to: recipients.join(",") })
      if (res.success) {
        const sentTo = recipients.length === 1 ? recipients[0] : `${recipients.length} recipients`
        toast({ title: "Report emailed", description: `Sent to ${sentTo}.` })
        setEmailOpen(false)
      } else {
        toast({ title: "Email failed", description: res.message ?? "Could not send.", variant: "destructive" })
      }
    } catch (e: any) {
      toast({ title: "Email failed", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="flex h-screen bg-slate-50 print:bg-white">
      <div className="print:hidden"><DashboardSidebar onLogout={logout} /></div>
      <div className="flex-1 flex flex-col min-w-0">
        <div className="print:hidden"><DashboardHeader /></div>

        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 pb-16 print:p-0 min-w-0">
          <div className="mb-4 flex items-center justify-between gap-2 flex-wrap print:hidden">
            {/* The back button belongs to the CATALOGUE. On a page reached from
                the sidebar it would offer to return you somewhere you have never
                been, so the slot is held empty and the export buttons stay put
                on the right. */}
            {isReport ? (
              <Button asChild variant="outline" size="sm">
                <Link href={backHref}><ArrowLeft className="h-4 w-4 mr-1" /> Reports</Link>
              </Button>
            ) : <div />}
            <div className="flex items-center gap-2 flex-wrap justify-end">
              {actions}
              {!hideExports && (<>
              {/* Emails a PDF of this report (generated client-side from the same
                  data) to the entered address, via POST /api/Email/Report. */}
              <Button
                size="sm"
                variant="outline"
                onClick={openEmail}
                disabled={!pdf}
                title={pdf ? "Email this report as a PDF" : "Email not available for this report"}
                className="gap-1"
              >
                <Mail className="h-4 w-4" /> Email report
              </Button>
              <Button onClick={exportPdf} disabled={downloading} size="sm" className="gap-1">
                {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                Export PDF
              </Button>
              </>)}
            </div>
          </div>

          <div className={isReport
            ? "bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden print:border-0 print:shadow-none print:rounded-none"
            : undefined}>
            {/* Branded accent bar (screen only — print/PDF use their own letterhead). */}
            {isReport && <div className="h-1.5 bg-gradient-to-r from-emerald-600 to-emerald-500 print:hidden" />}
            <div className={isReport ? "p-4 sm:p-6 print:p-0" : undefined}>
            {!isReport && (
              /* The Money-page header, matching Cash Flow and the poultry P&L:
                 an icon tile, a bold title, and the description. No farm
                 eyebrow and no period/currency/generated line -- those belong to
                 a document you print, and this one is a screen you work on. */
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3 min-w-0">
                  {pageIcon && (
                    <div className="w-10 h-10 shrink-0 rounded-lg bg-emerald-100 flex items-center justify-center text-emerald-700">
                      {pageIcon}
                    </div>
                  )}
                  <div className="min-w-0">
                    <h1 className="text-xl sm:text-2xl font-bold text-slate-900">{title}</h1>
                    {description && <p className="text-sm text-slate-600">{description}</p>}
                  </div>
                </div>
              </div>
            )}
            {isReport && (
            <header className="mb-4 border-b border-slate-200 pb-4 print:pb-3">
              <PrintLogo />
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">{farmName ?? "—"}</div>
                  <h1 className="text-2xl font-semibold text-slate-900 mt-0.5">{title}</h1>
                  {description && <p className="text-sm text-slate-500 mt-1">{description}</p>}
                </div>
                {typeof recordCount === "number" && (
                  <div className="text-right shrink-0">
                    <div className="text-2xl font-semibold tabular-nums text-slate-900">{recordCount.toLocaleString()}</div>
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">records</div>
                  </div>
                )}
              </div>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm text-slate-500">
                {fromDate && toDate && (
                  <div><span className="font-medium text-slate-600">Period:</span> {fromDate} → {toDate}</div>
                )}
                <div><span className="font-medium text-slate-600">Currency:</span> {settings?.currencyCode ?? "GHS"} ({settings?.currencySymbol ?? "GHC"})</div>
                <div><span className="font-medium text-slate-600">Generated:</span> {generatedAt}</div>
                {/* Track WHO produced the report so the printed copy is auditable. */}
                <div><span className="font-medium text-slate-600">Generated by:</span> {generatedBy}</div>
                {/* Active filter values rendered into the PDF so the
                    recipient sees exactly which slice they're looking at. */}
                {activeFilters.length > 0 && (
                  <div className="break-words sm:col-span-2">
                    <span className="font-medium text-slate-600">Filters used:</span>{" "}
                    {activeFilters.map(([k, v], i) => (
                      <span key={k}>{i > 0 ? "; " : ""}<span className="text-slate-700">{k}</span> = <span className="font-mono">{String(v)}</span></span>
                    ))}
                  </div>
                )}
              </div>
            </header>
            )}

            {/* Filters row — hidden in print to keep the PDF tight. */}
            {(onFromDateChange || filters || onClearFilters) && (
              <div className="print:hidden mb-4 flex items-center gap-2 flex-wrap">
                {onFromDateChange && onToDateChange && (
                  <div className="flex items-center gap-1.5">
                    <Label className="text-xs text-slate-600 whitespace-nowrap">Period</Label>
                    <PeriodSelect
                      label={null}
                      value={rangeToPeriod(fromDate ?? "", toDate ?? "")}
                      onChange={(_p, range) => {
                        if (range) { onFromDateChange(range.from); onToDateChange(range.to) }
                      }}
                    />
                  </div>
                )}
                {onFromDateChange && (
                  <div className="flex items-center gap-1.5">
                    <Label className="text-xs text-slate-600 whitespace-nowrap">From</Label>
                    <Input type="date" value={fromDate ?? ""} onChange={(e) => onFromDateChange(e.target.value)} className="w-40" />
                  </div>
                )}
                {onToDateChange && (
                  <div className="flex items-center gap-1.5">
                    <Label className="text-xs text-slate-600 whitespace-nowrap">To</Label>
                    <Input type="date" value={toDate ?? ""} onChange={(e) => onToDateChange(e.target.value)} className="w-40" />
                  </div>
                )}
                {filters}
                {(hasDateRange || onClearFilters) && (
                  <Button variant="outline" size="sm" onClick={clearFilters} disabled={!canClear}>
                    Clear filters
                  </Button>
                )}
              </div>
            )}

            {invalidRange && (
              <div className="mb-4 rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-800 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <div className="min-w-0 break-words flex-1">
                  The <span className="font-medium">From</span> date ({fromDate}) is after the <span className="font-medium">To</span> date ({toDate}). Adjust the range to see results.
                </div>
              </div>
            )}

            {error && (
              <div className="mb-4 rounded-md bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-800 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <div className="min-w-0 break-words flex-1">{error}</div>
                {onClearError && (
                  <button onClick={onClearError} className="text-rose-500 hover:text-rose-700 text-xs ml-auto shrink-0 print:hidden">dismiss</button>
                )}
              </div>
            )}

            {busy ? (
              <div className="space-y-4 animate-pulse" aria-busy="true">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-20 rounded-lg bg-slate-100" />
                  ))}
                </div>
                <div className="space-y-2">
                  <div className="h-9 rounded bg-slate-100" />
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="h-7 rounded bg-slate-50" />
                  ))}
                </div>
                <div className="flex items-center gap-2 text-slate-400 text-sm"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
              </div>
            ) : (
              <>
                {summary && <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-3 print:gap-2">{summary}</div>}
                {/* Scoped table polish: branded header tint, zebra rows, aligned
                    cells — applied to every <Table> the report renders without
                    touching the shared ui/table component. */}
                <div className="
                  [&_[data-slot=table-head]]:bg-emerald-50 [&_[data-slot=table-head]]:text-emerald-900
                  [&_[data-slot=table-head]]:text-xs [&_[data-slot=table-head]]:uppercase [&_[data-slot=table-head]]:tracking-wider
                  [&_[data-slot=table-body]_tr:nth-child(even)]:bg-slate-50/60
                  [&_[data-slot=table-cell]]:py-2.5
                  [&_[data-slot=table-cell]:not(.text-right)]:whitespace-normal
                  [&_[data-slot=table-cell]:not(.text-right)]:break-words
                  [&_[data-slot=table-cell]:not(.text-right)]:align-top
                  print:[&_[data-slot=table-head]]:bg-slate-100
                ">
                  {/* Phones get scorecards built from the report's own PDF
                      definition; the table itself stays for lg+ and for print.
                      A report that has no rows (or no pdf definition) falls
                      through to the table alone, so its own empty-state row
                      still shows. */}
                  {mobileCards ? (
                    <ReportTableCards
                      columns={resolvedPdf!.columns}
                      rows={resolvedPdf!.rows}
                      totalsRow={resolvedPdf!.totalsRow}
                    >
                      {children}
                    </ReportTableCards>
                  ) : (
                    children
                  )}
                </div>
              </>
            )}
            </div>
          </div>
        </main>
      </div>

      {/* Email report dialog (hidden in print). */}
      <Dialog open={emailOpen} onOpenChange={(o) => { if (!sending) setEmailOpen(o) }}>
        <DialogContent className="print:hidden">
          <DialogHeader>
            <DialogTitle>Email “{title}”</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="report-email-to" className="text-xs">Recipient email(s)</Label>
            <Input
              id="report-email-to"
              type="text"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="owner@example.com, accountant@example.com"
            />
            <p className="text-xs text-slate-500">
              Separate multiple addresses with commas. A PDF of this report (current
              date range and filters) will be generated and sent to each recipient.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEmailOpen(false)} disabled={sending}>Cancel</Button>
            <Button onClick={sendEmail} disabled={sending} className="gap-1">
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
              {sending ? "Sending…" : "Send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

import { Card, CardContent } from "@/components/ui/card"


/**
 * Responsive wrapper for a report table.
 *
 * Every converted report already describes its table as data so the vector PDF
 * can be built from it (`pdf.columns` + `pdf.rows`), so the phone view is
 * derived from that same definition instead of asking 20-odd report pages to
 * hand-roll a card list each. Cards show every field at once — the app's
 * default-open scorecard convention — and "View table format" flips to the
 * real table for whoever wants the columns side by side.
 *
 * The table it wraps is rendered once, either way: hidden below `lg` while the
 * cards are showing, and always present for print, so a printed report looks
 * exactly as it always has.
 */
export function ReportTableCards({
  columns, rows, totalsRow, children,
}: {
  columns: PdfExportColumn[]
  rows: (string | number | null | undefined)[][] | Record<string, any>[]
  totalsRow?: (string | number | null | undefined)[]
  children: ReactNode
}) {
  // Reports routinely run to hundreds of rows, and `rows` is the whole filtered
  // set rather than a page of it — grow the list on demand instead of mounting
  // a card per row on a phone.
  const STEP = 20
  const [showTable, setShowTable] = useState(false)
  const [limit, setLimit] = useState(STEP)
  const text = (v: string | number | null | undefined) =>
    v == null || v === "" ? "—" : String(v)

  const cell = (row: (string | number | null | undefined)[] | Record<string, any>, idx: number) => {
    if (Array.isArray(row)) return row[idx]
    const k = columns[idx]?.key
    return k ? row[k] : undefined
  }

  // Nothing to card up: let the table through at every width so the report's
  // own "no rows in this period" message is what the reader gets.
  if (rows.length === 0) return <>{children}</>

  const shown = rows.slice(0, limit)
  const rest = rows.length - shown.length

  return (
    <>
      {showTable ? (
        <div className="lg:hidden print:hidden mb-2 flex items-center justify-between gap-2 rounded-lg border bg-slate-50 px-3 py-2">
          <span className="text-xs text-slate-600">Table • Scroll → for more</span>
          <Button variant="ghost" size="sm" onClick={() => setShowTable(false)}>
            <ChevronUp className="h-4 w-4 mr-1" /> Cards
          </Button>
        </div>
      ) : (
        <div className="lg:hidden print:hidden space-y-2">
          {shown.map((row, i) => (
            <div key={i} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <div className="font-semibold text-slate-900 break-words">{text(cell(row, 0))}</div>
              {columns.length > 1 && (
                <div className="mt-0.5 text-sm text-slate-600 break-words">{text(cell(row, 1))}</div>
              )}
              {columns.length > 2 && (
                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-sm">
                  {columns.slice(2).map((c, ci) => (
                    <div key={ci} className="min-w-0">
                      <div className="text-xs text-slate-500">{c.header}</div>
                      <div className={cn("font-medium break-words", c.align === "right" && "tabular-nums")}>
                        {text(cell(row, ci + 2))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {/* The totals row lives in the table footer, which the phone does not
              show — repeat it so the cards add up to the same report. */}
          {totalsRow && totalsRow.some((v) => v != null && v !== "") && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-emerald-900">Totals</div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                {columns.map((c, ci) => {
                  const v = totalsRow[ci]
                  if (v == null || v === "") return null
                  return (
                    <div key={ci} className="min-w-0">
                      <div className="text-xs text-emerald-800/70">{c.header}</div>
                      <div className="font-semibold tabular-nums break-words">{String(v)}</div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {rest > 0 && (
            <Button variant="outline" size="sm" className="h-10 w-full bg-white" onClick={() => setLimit((l) => l + STEP)}>
              Show {Math.min(STEP, rest).toLocaleString()} more
              <span className="ml-1 text-slate-500">
                ({shown.length.toLocaleString()} of {rows.length.toLocaleString()})
              </span>
            </Button>
          )}
          <Button variant="ghost" size="sm" className="w-full text-slate-600" onClick={() => setShowTable(true)}>
            View table format <ChevronDown className="h-4 w-4 ml-1" />
          </Button>
        </div>
      )}

      {/* `print:block!` is important on purpose: it has to beat the `hidden`
          that keeps the table out of the way while the cards are showing, so a
          printed report still contains the table at any paper width. */}
      <div className={cn("print:block!", showTable ? "overflow-x-auto lg:overflow-visible" : "hidden lg:block")}>
        {children}
      </div>
    </>
  )
}

export function SumTile({ label, value, accent }: { label: string; value: string; accent?: "green" | "rose" | "indigo" }) {
  const valueCls =
    accent === "green"  ? "text-emerald-700" :
    accent === "rose"   ? "text-rose-700"   :
    accent === "indigo" ? "text-indigo-700" : "text-slate-900"
  const barCls =
    accent === "green"  ? "bg-emerald-500" :
    accent === "rose"   ? "bg-rose-500"   :
    accent === "indigo" ? "bg-indigo-500" : "bg-slate-300"
  return (
    <Card className="relative overflow-hidden border-slate-200 shadow-sm print:border print:shadow-none">
      <div className={`absolute inset-y-0 left-0 w-1 ${barCls}`} />
      <CardContent className="p-4 pl-5 print:p-3 print:pl-4">
        <div className="text-xs uppercase tracking-wider text-slate-500">{label}</div>
        <div className={`text-lg sm:text-xl font-semibold tabular-nums mt-1 ${valueCls}`}>{value}</div>
      </CardContent>
    </Card>
  )
}
