"use client"

/**
 * The frame every Generic report sits in: the shared ReportShell (letterhead,
 * period, PDF, email, phone cards) plus what Generic adds on top:
 *   - Excel: the same columns and rows as the PDF, as a spreadsheet file;
 *   - Pin: keeps the report at the top of the Reports home;
 *   - "recently opened" on the Reports home;
 *   - a non-Generic company is sent to its own dashboard.
 */

import { useEffect, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { FileSpreadsheet, Pin, PinOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ReportShell, type ReportShellProps } from "@/components/reports/report-shell"
import { useAuthStore } from "@/lib/store/auth-store"
import { rememberReportOpened, useReportPins } from "@/lib/generic/report-pins"
import { downloadCsv } from "@/lib/utils/download-csv"
import { companyCurrency } from "@/lib/currency"
import type { PdfExportOptions } from "@/lib/utils/pdf-export"

export type GenericReportShellProps = Omit<ReportShellProps, "backHref"> & {
  /** Pin / recent id. Defaults to this page's path (plus ?report= when present). */
  reportId?: string
}

/** Rows of a PDF definition as plain arrays, in column order. */
function rowsOf(p: PdfExportOptions): (string | number | null | undefined)[][] {
  return (p.rows as any[]).map((row) =>
    Array.isArray(row) ? row : p.columns.map((c) => (c.key ? row[c.key] : undefined)))
}

export function exportPdfAsExcel(p: PdfExportOptions) {
  const headers = p.columns.map((c) => c.header)
  const body = rowsOf(p)
  if (p.totalsRow) body.push(p.totalsRow)
  const name = (p.filename ?? p.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "report"
  // Formatted figures carry the currency symbol; say which currency once, in its own column.
  downloadCsv(name, [...headers, "Currency"], body.map((r) => [...r, companyCurrency().code]))
}

export function GenericReportShell({ reportId, actions, pdf, ...props }: GenericReportShellProps) {
  const router = useRouter()
  const pathname = usePathname() ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const farmId = useAuthStore((s) => s.activeFarmId)
  const { isPinned, togglePin } = useReportPins()
  // ?report= (partnership's fifteen reports share one page) read after mount:
  // useSearchParams would make every report page need a Suspense boundary.
  const [report, setReport] = useState<string | null>(null)
  useEffect(() => { setReport(new URLSearchParams(window.location.search).get("report")) }, [pathname])
  const id = reportId ?? (report ? `${pathname}?report=${report}` : pathname)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard")
  }, [activeFarmType, router])
  useEffect(() => { if (farmId) rememberReportOpened(farmId, id) }, [farmId, id])

  const pinned = isPinned(id)
  const resolve = () => (typeof pdf === "function" ? pdf() : pdf)

  return (
    <ReportShell
      {...props}
      pdf={pdf}
      backHref="/generic-reports"
      actions={
        <>
          {actions}
          <Button size="sm" variant="outline" className="gap-1" onClick={() => togglePin(id)}
            title={pinned ? "Remove from the top of Reports" : "Keep at the top of Reports"}>
            {pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
            {pinned ? "Unpin" : "Pin"}
          </Button>
          {!props.hideExports && <Button size="sm" variant="outline" className="gap-1" disabled={!pdf}
            onClick={() => { const p = resolve(); if (p) exportPdfAsExcel(p) }}
            title="Download the table as a spreadsheet (opens in Excel)">
            <FileSpreadsheet className="h-4 w-4" /> Excel
          </Button>}
        </>
      }
    />
  )
}
