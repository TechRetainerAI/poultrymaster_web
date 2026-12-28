import { placePdfLogo } from "@/lib/company/logo"
import { isRegionalCompanyActive } from "@/lib/regional/scope"
import { pdfSafeDeep } from "@/lib/regional/money-format"

export interface PdfExportColumn {
  header: string
  /** Object key used to extract the value from row objects (when rows are records). */
  key?: string
  align?: "left" | "right" | "center"
  width?: number
  /** Display format hint (e.g. "currency"). Informational — callers pre-format values. */
  format?: string
}

export interface PdfExportFilter {
  label: string
  value: string
}

export interface PdfExportSummaryCard {
  label: string
  value: string
  /** Scope caveat under the value (e.g. a balance that ignores the date range). */
  note?: string
  /** Accent colour for the card's left bar + value, matching the on-screen SumTile. */
  accent?: "green" | "rose" | "indigo"
}

export interface PdfExportOptions {
  title: string
  filename?: string
  farmName?: string
  /** Optional explicit subtitle line. When omitted, a "Generated … | Records …" line is built. */
  subtitle?: string
  /**
   * KPI summary, rendered as branded card boxes (matching the on-screen tiles).
   * Prefer this over `summaryLines` — it carries the accent colour. When only
   * `summaryLines` is supplied, each "Label: value" line is parsed into a
   * neutral card so existing callers still get cards without code changes.
   */
  summaryCards?: PdfExportSummaryCard[]
  summaryLines?: string[]
  columns: PdfExportColumn[]
  /**
   * Table rows. Two formats are accepted:
   *  - `(string|number|null|undefined)[][]` — positional arrays (classic format)
   *  - `Record<string, any>[]` — object arrays where each column's `key` names
   *    the property to read (used by report pages that pass data objects directly)
   */
  rows: (string | number | null | undefined)[][] | Record<string, any>[]
  totalsRow?: (string | number | null | undefined)[]
  orientation?: "portrait" | "landscape"
  /** Override the table header fill (defaults to the brand colour). */
  headFillColor?: [number, number, number]

  // ---- Branded letterhead metadata (populated by ReportShell; all optional) ----
  /** Reporting period, rendered as "From → To" in the letterhead. */
  fromDate?: string
  toDate?: string
  /** Who generated the report (username/email) — for the audit trail. */
  generatedBy?: string
  /** Currency label, e.g. "GHS (GHC)". */
  currencyLabel?: string
  /** Active filter selections, rendered as "Filters: a = x; b = y". */
  filtersUsed?: PdfExportFilter[]
  /**
   * What one row IS, plural — "stock movements", "sales", "employees".
   * The letterhead says "Showing: all 73 stock movements" rather than the bare
   * "Records: 73" it used to print. Defaults to "records".
   */
  recordLabel?: string
  /**
   * How many rows there were BEFORE the on-screen filters narrowed them, so the
   * letterhead can say "73 of 412" — the number a reader actually needs to know
   * whether they are holding the whole picture or a slice of it.
   */
  totalBeforeFilters?: number
  /** Brand colour for the letterhead band + table header. Defaults to emerald. */
  brandColor?: [number, number, number]
}

// Brand palette (emerald — matches the app accent). RGB tuples for jsPDF.
const BRAND_EMERALD: [number, number, number] = [5, 150, 105] // emerald-600
const BAND_EMERALD: [number, number, number] = [4, 120, 87] // emerald-700
const ZEBRA: [number, number, number] = [236, 253, 245] // emerald-50
const TOTALS_BG: [number, number, number] = [209, 250, 229] // emerald-100
const INK: [number, number, number] = [15, 23, 42] // slate-900
const MUTED: [number, number, number] = [100, 116, 139] // slate-500
const RULE: [number, number, number] = [226, 232, 240] // slate-200

// Accent palette for summary cards (mirrors SumTile in report-shell.tsx).
const ACCENT_GREEN: [number, number, number] = [4, 120, 87] // emerald-700
const ACCENT_ROSE: [number, number, number] = [190, 18, 60] // rose-700
const ACCENT_INDIGO: [number, number, number] = [67, 56, 202] // indigo-700
const ACCENT_NEUTRAL: [number, number, number] = [203, 213, 225] // slate-300

function accentColor(accent?: "green" | "rose" | "indigo"): [number, number, number] {
  if (accent === "green") return ACCENT_GREEN
  if (accent === "rose") return ACCENT_ROSE
  if (accent === "indigo") return ACCENT_INDIGO
  return ACCENT_NEUTRAL
}

// Coerce a caller's summary into structured cards: prefer explicit
// `summaryCards`, otherwise split each "Label: value" line into a neutral card.
function resolveSummaryCards(opts: PdfExportOptions): PdfExportSummaryCard[] {
  if (opts.summaryCards && opts.summaryCards.length > 0) return opts.summaryCards
  return (opts.summaryLines ?? []).map((line) => {
    const idx = line.indexOf(":")
    if (idx === -1) return { label: "", value: line.trim() }
    return { label: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() }
  })
}

const CHIP_BG: [number, number, number] = [241, 245, 249] // slate-100

const MARGIN = 14

/**
 * The letterhead's scope line: what this report actually covers.
 *
 * It replaces a bare "Records: 73", which told the reader the size of the file
 * and nothing about its scope — 73 out of how many, narrowed by what? Reading
 * the three cases:
 *
 *   Showing:  73 of 412 stock movements  (filters cut it down)
 *   Showing:  all 412 stock movements    (nothing was filtered out)
 *   Showing:  73 stock movements         (no total was supplied to compare to)
 */
function scopeLine(
  shown: number,
  total: number | undefined,
  recordLabel: string | undefined,
  hasFilters: boolean,
): string {
  const noun = recordLabel?.trim() || "records"
  const n = shown.toLocaleString()
  if (total != null && total > shown) return `Showing:  ${n} of ${total.toLocaleString()} ${noun}`
  if (total != null || !hasFilters) return `Showing:  all ${n} ${noun}`
  return `Showing:  ${n} ${noun}`
}

/**
 * Renders "Filters applied" as a row of chips that wrap cleanly, instead of one
 * run-on muted line that used to blend into the meta block and wrap flush-left
 * with no indent. Each chip is "Label: value" — the label muted, the value in
 * bold ink so the selection is what the eye lands on. Returns the new y.
 */
function drawFilterChips(
  doc: any,
  filters: PdfExportFilter[],
  x0: number,
  yStart: number,
  contentW: number,
): number {
  const SIZE = 7.5
  const H = 6      // chip height (mm)
  const PAD = 2.6  // inner horizontal padding
  const GAP = 2.5
  const R = 1.2

  // Nothing filtered, nothing to draw. A heading over a chip reading "None —
  // all records included" spent two lines and a section title saying less than
  // the scope line above it ("Showing: all 412 stock movements") already does.
  if (filters.length === 0) return yStart

  doc.setFont("helvetica", "bold")
  doc.setFontSize(7)
  doc.setTextColor(...MUTED)
  doc.text("FILTERS APPLIED", x0, yStart)

  const items: PdfExportFilter[] = filters

  let cx = x0
  let cy = yStart + 3

  for (const f of items) {
    const label = f.label ? `${f.label}: ` : ""
    doc.setFontSize(SIZE)
    doc.setFont("helvetica", "normal")
    const lw = label ? doc.getTextWidth(label) : 0

    // A single very long value (e.g. a free-text search) must not run off the
    // page — clip it to what fits on one full-width chip.
    doc.setFont("helvetica", "bold")
    const room = contentW - PAD * 2 - lw
    let value = f.value
    if (doc.getTextWidth(value) > room) {
      value = (doc.splitTextToSize(value, room - doc.getTextWidth("…"))[0] ?? "").trimEnd() + "…"
    }
    const w = lw + doc.getTextWidth(value) + PAD * 2

    if (cx > x0 && cx + w > x0 + contentW) { cx = x0; cy += H + GAP }

    doc.setFillColor(...CHIP_BG)
    doc.setDrawColor(...RULE)
    doc.setLineWidth(0.15)
    doc.roundedRect(cx, cy, w, H, R, R, "FD")

    const ty = cy + H / 2 + 1.2
    if (label) {
      doc.setFont("helvetica", "normal")
      doc.setTextColor(...MUTED)
      doc.text(label, cx + PAD, ty)
    }
    doc.setFont("helvetica", "bold")
    doc.setTextColor(...INK)
    doc.text(value, cx + PAD + lw, ty)

    cx += w + GAP
  }

  doc.setFont("helvetica", "normal")
  doc.setTextColor(...MUTED)
  return cy + H + 3
}

function readFarmName(): string {
  if (typeof window === "undefined") return ""
  try {
    return localStorage.getItem("farmName") || ""
  } catch {
    return ""
  }
}

// Builds the jsPDF document (shared by exportTableToPdf and emailTableAsPdf)
// so PDF generation logic lives in exactly one place.
async function buildPdfDoc(opts: PdfExportOptions) {
  // Generic (587), Hotel and Restaurant (615): swap signs the PDF font cannot draw (₵, ₦, −) for
  // their ISO code. Other company types are left exactly as before.
  if (isRegionalCompanyActive()) opts = pdfSafeDeep(opts)
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ])

  const orientation = opts.orientation ?? (opts.columns.length > 7 ? "landscape" : "portrait")
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" })
  const farmName = opts.farmName ?? readFarmName()
  const brand = opts.brandColor ?? BRAND_EMERALD

  const pageW = doc.internal.pageSize.getWidth()
  const contentW = pageW - MARGIN * 2
  const generated = new Date().toLocaleString()

  // ---- Letterhead band (page 1) ----
  const BAND_H = 22
  doc.setFillColor(...(opts.brandColor ? brand : BAND_EMERALD))
  doc.rect(0, 0, pageW, BAND_H, "F")
  // 743: the company logo, on a white box; the name and title move right to make room.
  const logoW = placePdfLogo(doc, { x: MARGIN, y: 3, maxW: 44, maxH: 16, plate: true })
  const textX = MARGIN + (logoW ? logoW + 4 : 0)

  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(15)
  doc.text(farmName || "Report", textX, 10)

  doc.setFont("helvetica", "normal")
  doc.setFontSize(11)
  doc.text(opts.title, textX, 17, { maxWidth: contentW - 55 - (textX - MARGIN) })

  // Generated timestamp, right-aligned inside the band.
  doc.setFontSize(8)
  doc.text(generated, pageW - MARGIN, 10, { align: "right" })

  // ---- Meta block (below the band) ----
  let y = BAND_H + 8
  doc.setTextColor(...MUTED)
  doc.setFontSize(9)

  const meta: string[] = []
  if (opts.fromDate && opts.toDate) meta.push(`Period:  ${opts.fromDate}  to  ${opts.toDate}`)
  if (opts.currencyLabel) meta.push(`Currency:  ${opts.currencyLabel}`)
  meta.push(scopeLine(opts.rows.length, opts.totalBeforeFilters, opts.recordLabel, (opts.filtersUsed?.length ?? 0) > 0))
  if (opts.generatedBy) meta.push(`Generated by:  ${opts.generatedBy}`)

  for (const line of meta) {
    doc.text(line, MARGIN, y)
    y += 5
  }

  y = drawFilterChips(doc, opts.filtersUsed ?? [], MARGIN, y + 1, contentW)
  doc.setFontSize(9)

  // Legacy explicit subtitle (kept for callers that still pass one).
  if (opts.subtitle) {
    doc.setTextColor(...MUTED)
    doc.text(doc.splitTextToSize(opts.subtitle, contentW), MARGIN, y)
    y += 5
  }

  // ---- Summary cards (KPI tiles, mirroring the on-screen SumTile boxes) ----
  const cards = resolveSummaryCards(opts)
  if (cards.length > 0) {
    y += 2
    const perRow = Math.min(4, cards.length)
    const gap = 3
    const cardW = (contentW - gap * (perRow - 1)) / perRow
    // Taller only when something needs the third line, so every other report's
    // card grid keeps the height it already had.
    const cardH = cards.some((c) => c.note) ? 20 : 16
    const radius = 1.5

    cards.forEach((card, i) => {
      const col = i % perRow
      const row = Math.floor(i / perRow)
      const x = MARGIN + col * (cardW + gap)
      const cy = y + row * (cardH + gap)

      // Card surface: white fill, subtle slate border.
      doc.setFillColor(255, 255, 255)
      doc.setDrawColor(...RULE)
      doc.setLineWidth(0.2)
      doc.roundedRect(x, cy, cardW, cardH, radius, radius, "FD")

      // Accent bar down the left edge (inset to sit inside the rounded corners).
      const accent = accentColor(card.accent)
      doc.setFillColor(...accent)
      doc.rect(x + 0.3, cy + radius, 1.2, cardH - radius * 2, "F")

      // Label (small, uppercase, muted).
      doc.setTextColor(...MUTED)
      doc.setFont("helvetica", "normal")
      doc.setFontSize(7)
      doc.text(doc.splitTextToSize(card.label.toUpperCase(), cardW - 7)[0] ?? "", x + 4.5, cy + 6)

      // Value (bold, tinted by accent).
      doc.setTextColor(...(card.accent ? accent : INK))
      doc.setFont("helvetica", "bold")
      doc.setFontSize(11)
      doc.text(doc.splitTextToSize(card.value, cardW - 7)[0] ?? "", x + 4.5, cy + 12)

      // Note, wrapped to two short lines at most so a long caveat cannot spill
      // out of the card.
      if (card.note) {
        doc.setTextColor(...MUTED)
        doc.setFont("helvetica", "normal")
        doc.setFontSize(5.5)
        doc.splitTextToSize(card.note, cardW - 7).slice(0, 2)
          .forEach((line: string, li: number) => doc.text(line, x + 4.5, cy + 15.5 + li * 2.2))
      }
    })

    const rowCount = Math.ceil(cards.length / perRow)
    y += rowCount * cardH + (rowCount - 1) * gap + 3
    doc.setFont("helvetica", "normal")
  }

  y += 2

  // ---- Table ----
  const head = [opts.columns.map((c) => c.header)]
  // Support both positional arrays and keyed object rows.
  const body: string[][] = (opts.rows as any[]).map((r) =>
    Array.isArray(r)
      ? (r as (string | number | null | undefined)[]).map((c) => (c == null ? "" : String(c)))
      : opts.columns.map((col) => { const v = col.key != null ? r[col.key] : undefined; return v == null ? "" : String(v) })
  )
  if (opts.totalsRow) {
    body.push(opts.totalsRow.map((c) => (c == null ? "" : String(c))))
  }

  const columnStyles: Record<number, Record<string, unknown>> = {}
  opts.columns.forEach((c, i) => {
    const styles: Record<string, unknown> = {}
    if (c.align) styles.halign = c.align
    if (c.width) styles.cellWidth = c.width
    if (Object.keys(styles).length > 0) columnStyles[i] = styles
  })

  autoTable(doc, {
    startY: y,
    head,
    body,
    showHead: "everyPage", // repeat column headers on each page
    styles: { fontSize: 8, cellPadding: 2.2, overflow: "linebreak", textColor: INK, lineColor: RULE, lineWidth: 0.1 },
    headStyles: {
      fillColor: opts.headFillColor ?? brand,
      textColor: 255,
      fontStyle: "bold",
      fontSize: 8,
    },
    alternateRowStyles: { fillColor: ZEBRA },
    columnStyles,
    didParseCell: (data) => {
      if (opts.totalsRow && data.section === "body" && data.row.index === body.length - 1) {
        data.cell.styles.fontStyle = "bold"
        data.cell.styles.fillColor = TOTALS_BG
        data.cell.styles.textColor = INK
      }
    },
    // Reserve room top (pages 2+) and bottom (footer).
    margin: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 16 },
  })

  // ---- Footer on every page (page numbers + running title) ----
  const total = doc.getNumberOfPages()
  const pageH = doc.internal.pageSize.getHeight()
  for (let i = 1; i <= total; i++) {
    doc.setPage(i)
    doc.setDrawColor(...RULE)
    doc.setLineWidth(0.1)
    doc.line(MARGIN, pageH - 11, pageW - MARGIN, pageH - 11)
    doc.setFont("helvetica", "normal")
    doc.setFontSize(8)
    doc.setTextColor(...MUTED)
    const running = farmName ? `${farmName} — ${opts.title}` : opts.title
    doc.text(doc.splitTextToSize(running, contentW - 30)[0], MARGIN, pageH - 6)
    doc.text(`Page ${i} of ${total}`, pageW - MARGIN, pageH - 6, { align: "right" })
  }

  return { doc, farmName }
}

export function pdfDownloadFilename(filename: string): string {
  return `${filename}-${new Date().toISOString().slice(0, 10)}.pdf`
}

export async function exportTableToPdf(opts: PdfExportOptions): Promise<void> {
  const { doc } = await buildPdfDoc(opts)
  doc.save(pdfDownloadFilename(opts.filename || opts.title))
}

export async function generatePdfBlob(opts: PdfExportOptions): Promise<{ blob: Blob; filename: string; farmName: string }> {
  const { doc, farmName } = await buildPdfDoc(opts)
  const blob = doc.output("blob") as Blob
  return { blob, filename: pdfDownloadFilename(opts.filename || opts.title), farmName }
}

function readUserEmailFromStorage(): string {
  if (typeof window === "undefined") return ""
  try {
    return localStorage.getItem("username") || ""
  } catch {
    return ""
  }
}

export interface EmailReportResult {
  success: boolean
  message?: string
  recipient: string
}

// Generates the PDF from `opts` (same shape as exportTableToPdf) and emails it
// via POST /api/Email/Report. Recipient defaults to the logged-in user's
// username (the login email stored on sign-in).
export async function emailTableAsPdf(
  opts: PdfExportOptions,
  options?: { to?: string; subject?: string; body?: string }
): Promise<EmailReportResult> {
  const recipient = (options?.to ?? readUserEmailFromStorage()).trim()
  if (!recipient || !recipient.includes("@")) {
    return {
      success: false,
      recipient,
      message: "No recipient email found. Sign in with an email address or pass an explicit `to`.",
    }
  }

  const { blob, filename, farmName } = await generatePdfBlob(opts)
  // Lazy-import the API helper to avoid pulling fetch config into pages that
  // only ever download PDFs locally.
  const { sendReportEmail } = await import("@/lib/api/email")
  const res = await sendReportEmail({
    blob,
    filename,
    to: recipient,
    subject: options?.subject,
    body: options?.body,
    farmName: farmName || undefined,
    reportTitle: opts.title,
    // The signed-in user is the one sharing the report — ReportShell puts them on
    // `generatedBy`. Fall back to the stored login so the body can name the sender.
    senderName: opts.generatedBy || readUserEmailFromStorage() || undefined,
  })
  return { success: res.success, message: res.message, recipient }
}

// =============================================================================
// Multi-table export — one PDF (shared letterhead + KPI cards) containing
// several stacked tables. Used by the farm dashboards, where a single top
// toolbar exports every table on the view at once.
// =============================================================================

export interface PdfTableSection {
  heading?: string
  columns: PdfExportColumn[]
  rows: (string | number | null | undefined)[][] | Record<string, any>[]
}

export interface MultiTablePdfOptions {
  title: string
  filename: string
  farmName?: string
  fromDate?: string
  toDate?: string
  generatedBy?: string
  currencyLabel?: string
  filtersUsed?: PdfExportFilter[]
  /** See PdfExportOptions.recordLabel. */
  recordLabel?: string
  /** See PdfExportOptions.totalBeforeFilters. */
  totalBeforeFilters?: number
  summaryCards?: PdfExportSummaryCard[]
  tables: PdfTableSection[]
  orientation?: "portrait" | "landscape"
  brandColor?: [number, number, number]
}

async function buildMultiTablePdfDoc(opts: MultiTablePdfOptions) {
  // Generic (587), Hotel and Restaurant (615): swap signs the PDF font cannot draw (₵, ₦, −) for
  // their ISO code. Other company types are left exactly as before.
  if (isRegionalCompanyActive()) opts = pdfSafeDeep(opts)
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ])

  const maxCols = opts.tables.reduce((m, t) => Math.max(m, t.columns.length), 0)
  const orientation = opts.orientation ?? (maxCols > 7 ? "landscape" : "portrait")
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" })
  const farmName = opts.farmName ?? readFarmName()
  const brand = opts.brandColor ?? BRAND_EMERALD

  const pageW = doc.internal.pageSize.getWidth()
  const contentW = pageW - MARGIN * 2
  const generated = new Date().toLocaleString()
  const totalRecords = opts.tables.reduce((n, t) => n + t.rows.length, 0)

  // ---- Letterhead band ----
  const BAND_H = 22
  doc.setFillColor(...(opts.brandColor ? brand : BAND_EMERALD))
  doc.rect(0, 0, pageW, BAND_H, "F")
  // 743: the company logo, on a white box; the name and title move right to make room.
  const logoW = placePdfLogo(doc, { x: MARGIN, y: 3, maxW: 44, maxH: 16, plate: true })
  const textX = MARGIN + (logoW ? logoW + 4 : 0)
  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(15)
  doc.text(farmName || "Report", textX, 10)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(11)
  doc.text(opts.title, textX, 17, { maxWidth: contentW - 55 - (textX - MARGIN) })
  doc.setFontSize(8)
  doc.text(generated, pageW - MARGIN, 10, { align: "right" })

  // ---- Meta block ----
  let y = BAND_H + 8
  doc.setTextColor(...MUTED)
  doc.setFontSize(9)
  const meta: string[] = []
  if (opts.fromDate && opts.toDate) meta.push(`Period:  ${opts.fromDate}  to  ${opts.toDate}`)
  if (opts.currencyLabel) meta.push(`Currency:  ${opts.currencyLabel}`)
  meta.push(scopeLine(totalRecords, opts.totalBeforeFilters, opts.recordLabel, (opts.filtersUsed?.length ?? 0) > 0))
  if (opts.generatedBy) meta.push(`Generated by:  ${opts.generatedBy}`)
  for (const line of meta) { doc.text(line, MARGIN, y); y += 5 }

  y = drawFilterChips(doc, opts.filtersUsed ?? [], MARGIN, y + 1, contentW)
  doc.setFontSize(9)

  // ---- Summary cards ----
  const cards = opts.summaryCards ?? []
  if (cards.length > 0) {
    y += 2
    const perRow = Math.min(4, cards.length)
    const gap = 3
    const cardW = (contentW - gap * (perRow - 1)) / perRow
    // Taller only when something needs the third line, so every other report's
    // card grid keeps the height it already had.
    const cardH = cards.some((c) => c.note) ? 20 : 16
    const radius = 1.5
    cards.forEach((card, i) => {
      const col = i % perRow
      const row = Math.floor(i / perRow)
      const x = MARGIN + col * (cardW + gap)
      const cy = y + row * (cardH + gap)
      doc.setFillColor(255, 255, 255)
      doc.setDrawColor(...RULE)
      doc.setLineWidth(0.2)
      doc.roundedRect(x, cy, cardW, cardH, radius, radius, "FD")
      const accent = accentColor(card.accent)
      doc.setFillColor(...accent)
      doc.rect(x + 0.3, cy + radius, 1.2, cardH - radius * 2, "F")
      doc.setTextColor(...MUTED)
      doc.setFont("helvetica", "normal")
      doc.setFontSize(7)
      doc.text(doc.splitTextToSize(card.label.toUpperCase(), cardW - 7)[0] ?? "", x + 4.5, cy + 6)
      doc.setTextColor(...(card.accent ? accent : INK))
      doc.setFont("helvetica", "bold")
      doc.setFontSize(11)
      doc.text(doc.splitTextToSize(card.value, cardW - 7)[0] ?? "", x + 4.5, cy + 12)

      // Note, wrapped to two short lines at most so a long caveat cannot spill
      // out of the card.
      if (card.note) {
        doc.setTextColor(...MUTED)
        doc.setFont("helvetica", "normal")
        doc.setFontSize(5.5)
        doc.splitTextToSize(card.note, cardW - 7).slice(0, 2)
          .forEach((line: string, li: number) => doc.text(line, x + 4.5, cy + 15.5 + li * 2.2))
      }
    })
    const rowCount = Math.ceil(cards.length / perRow)
    y += rowCount * cardH + (rowCount - 1) * gap + 3
    doc.setFont("helvetica", "normal")
  }

  y += 2

  // ---- Tables (stacked) ----
  opts.tables.forEach((t) => {
    if (t.heading) {
      doc.setTextColor(...INK)
      doc.setFont("helvetica", "bold")
      doc.setFontSize(10)
      doc.text(t.heading, MARGIN, y)
      y += 5
      doc.setFont("helvetica", "normal")
    }

    const head = [t.columns.map((c) => c.header)]
    const body: string[][] = (t.rows as any[]).map((r) =>
      Array.isArray(r)
        ? (r as (string | number | null | undefined)[]).map((c) => (c == null ? "" : String(c)))
        : t.columns.map((col) => { const v = col.key != null ? r[col.key] : undefined; return v == null ? "" : String(v) })
    )
    const columnStyles: Record<number, Record<string, unknown>> = {}
    t.columns.forEach((c, i) => {
      const styles: Record<string, unknown> = {}
      if (c.align) styles.halign = c.align
      if (c.width) styles.cellWidth = c.width
      if (Object.keys(styles).length > 0) columnStyles[i] = styles
    })

    autoTable(doc, {
      startY: y,
      head,
      body,
      showHead: "everyPage",
      styles: { fontSize: 8, cellPadding: 2.2, overflow: "linebreak", textColor: INK, lineColor: RULE, lineWidth: 0.1 },
      headStyles: { fillColor: opts.brandColor ?? brand, textColor: 255, fontStyle: "bold", fontSize: 8 },
      alternateRowStyles: { fillColor: ZEBRA },
      columnStyles,
      margin: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 16 },
    })

    y = ((doc as any).lastAutoTable?.finalY ?? y) + 9
  })

  // ---- Footer on every page ----
  const total = doc.getNumberOfPages()
  const pageH = doc.internal.pageSize.getHeight()
  for (let i = 1; i <= total; i++) {
    doc.setPage(i)
    doc.setDrawColor(...RULE)
    doc.setLineWidth(0.1)
    doc.line(MARGIN, pageH - 11, pageW - MARGIN, pageH - 11)
    doc.setFont("helvetica", "normal")
    doc.setFontSize(8)
    doc.setTextColor(...MUTED)
    const running = farmName ? `${farmName} — ${opts.title}` : opts.title
    doc.text(doc.splitTextToSize(running, contentW - 30)[0], MARGIN, pageH - 6)
    doc.text(`Page ${i} of ${total}`, pageW - MARGIN, pageH - 6, { align: "right" })
  }

  return { doc, farmName }
}

export async function exportMultiTablePdf(opts: MultiTablePdfOptions): Promise<void> {
  const { doc } = await buildMultiTablePdfDoc(opts)
  doc.save(pdfDownloadFilename(opts.filename))
}

export async function emailMultiTableAsPdf(
  opts: MultiTablePdfOptions,
  options?: { to?: string; subject?: string; body?: string }
): Promise<EmailReportResult> {
  const recipient = (options?.to ?? readUserEmailFromStorage()).trim()
  if (!recipient || !recipient.includes("@")) {
    return { success: false, recipient, message: "No recipient email found. Sign in with an email address or pass an explicit `to`." }
  }
  const { doc, farmName } = await buildMultiTablePdfDoc(opts)
  const blob = doc.output("blob") as Blob
  const filename = pdfDownloadFilename(opts.filename)
  const { sendReportEmail } = await import("@/lib/api/email")
  const res = await sendReportEmail({
    blob,
    filename,
    to: recipient,
    subject: options?.subject,
    body: options?.body,
    farmName: farmName || undefined,
    reportTitle: opts.title,
    senderName: opts.generatedBy || readUserEmailFromStorage() || undefined,
  })
  return { success: res.success, message: res.message, recipient }
}
