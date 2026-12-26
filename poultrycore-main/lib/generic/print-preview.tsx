"use client"

// Report 64 (22 Dec): the print preview for our Generic papers. Pressing a print button used to
// open a pop-up that started printing at once; now the paper opens here first, on the same tab,
// so the user can read it, zoom, switch A4 / till roll where allowed, open it in a new tab, and
// print only when they press Print (that prints the paper alone, never the page behind it).
//
// It mounts its own small React root on <body>, so any print helper (plain functions, not
// components) can call showPrintPreview() without each page adding a component.

import { useCallback, useEffect, useRef, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { ExternalLink, FileText, Minus, Plus, Printer, ReceiptText, X } from "lucide-react"
import type { PaperSize } from "./paper"

export interface PrintPreviewOptions {
  /** Shown in the bar at the top, e.g. "Sales invoice / receipt · INV-0012". */
  title: string
  html: string
  /** The size it opens at. Default a4. */
  size?: PaperSize
  /** Offer the A4 / till roll switch. */
  allowSizes?: boolean
}

const WIDTH: Record<PaperSize, number> = { a4: 794, receipt: 320 } // CSS px (A4 = 210 mm, roll = 80 mm)

let current: { root: Root; host: HTMLDivElement } | null = null

function closePreview() {
  if (!current) return
  const { root, host } = current
  current = null
  root.unmount()
  host.remove()
  document.body.style.overflow = ""
}

/** Opens the preview over the current page. Replaces one already open. */
export function showPrintPreview(opts: PrintPreviewOptions) {
  if (typeof document === "undefined") return
  closePreview()
  const host = document.createElement("div")
  host.setAttribute("data-print-preview", "")
  document.body.appendChild(host)
  document.body.style.overflow = "hidden"
  const root = createRoot(host)
  current = { root, host }
  // Without a size, open at the size the paper was built for (tills build a till roll).
  const size: PaperSize = opts.size ?? (/<html[^>]*class="receipt"/.test(opts.html) ? "receipt" : "a4")
  root.render(<PrintPreview {...opts} size={size} onClose={closePreview} />)
}

/** Puts the size class on the paper's <html> tag. */
function withSize(html: string, size: PaperSize) {
  return html.replace(/<html([^>]*)class="(a4|receipt)"/, `<html$1class="${size}"`)
}

function PrintPreview({ title, html, size: startSize = "a4", allowSizes, onClose }: PrintPreviewOptions & { onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const desk = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<PaperSize>(startSize)
  const [fit, setFit] = useState(1)       // scale that fits the paper to the screen width
  const [zoom, setZoom] = useState<number | null>(null) // null = fit
  const [height, setHeight] = useState(1123) // A4 height in px until the paper is measured
  const doc = withSize(html, size)
  const paperWidth = WIDTH[size]
  const scale = zoom ?? fit

  // Fit the paper to the space available (phones get a smaller paper, never a sideways scroll).
  useEffect(() => {
    const el = desk.current
    if (!el) return
    const measure = () => setFit(Math.min(1, (el.clientWidth - 32) / paperWidth))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [paperWidth])

  const onLoad = () => {
    const d = frame.current?.contentDocument
    if (!d) return
    const measure = () => setHeight(Math.max(size === "a4" ? 1123 : 300, d.documentElement.scrollHeight))
    measure()
    // pictures (fashion photo) can arrive after the load event
    d.querySelectorAll("img").forEach((img) => img.addEventListener("load", measure))
  }

  const print = useCallback(() => {
    const w = frame.current?.contentWindow
    if (!w) return
    w.focus()
    w.print()
  }, [])

  const openTab = () => {
    const url = URL.createObjectURL(new Blob([doc], { type: "text/html" }))
    window.open(url, "_blank", "noopener")
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") { e.preventDefault(); print() }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose, print])

  const step = (d: number) => setZoom((z) => Math.min(2, Math.max(0.3, Math.round(((z ?? fit) + d) * 10) / 10)))
  const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 h-9 text-sm font-medium transition-colors"

  return (
    <div className="fixed inset-0 z-[1000] flex flex-col bg-slate-900/85 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={`Print preview: ${title}`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-slate-950/70 px-3 py-2 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-white/10 text-white"><FileText className="h-4 w-4" /></div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-white">{title}</div>
            <div className="text-xs text-slate-400">Preview. Check it, then press Print. Nothing prints until you do.</div>
          </div>
        </div>

        {allowSizes && (
          <div className="flex rounded-lg bg-white/10 p-0.5" aria-label="Paper size">
            {(["a4", "receipt"] as PaperSize[]).map((s) => (
              <button key={s} type="button" onClick={() => { setSize(s); setZoom(null) }}
                className={`${btn} h-8 ${size === s ? "bg-white text-slate-900" : "text-slate-200 hover:bg-white/10"}`}>
                {s === "a4" ? <FileText className="h-3.5 w-3.5" /> : <ReceiptText className="h-3.5 w-3.5" />}{s === "a4" ? "A4" : "Till roll"}
              </button>
            ))}
          </div>
        )}

        <div className="hidden items-center rounded-lg bg-white/10 p-0.5 sm:flex" aria-label="Zoom">
          <button type="button" className={`${btn} h-8 px-2 text-slate-200 hover:bg-white/10`} onClick={() => step(-0.1)} aria-label="Zoom out"><Minus className="h-4 w-4" /></button>
          <button type="button" className={`${btn} h-8 w-16 justify-center px-0 text-slate-200 hover:bg-white/10`} onClick={() => setZoom(null)} title="Fit to screen">{Math.round(scale * 100)}%</button>
          <button type="button" className={`${btn} h-8 px-2 text-slate-200 hover:bg-white/10`} onClick={() => step(0.1)} aria-label="Zoom in"><Plus className="h-4 w-4" /></button>
        </div>

        <button type="button" onClick={openTab} className={`${btn} text-slate-200 hover:bg-white/10`} title="Open the paper in a new browser tab">
          <ExternalLink className="h-4 w-4" /><span className="hidden md:inline">New tab</span>
        </button>
        <button type="button" onClick={print} className={`${btn} bg-emerald-600 text-white shadow hover:bg-emerald-500`} data-testid="print-preview-print">
          <Printer className="h-4 w-4" />Print
        </button>
        <button type="button" onClick={onClose} aria-label="Close" className={`${btn} border border-white/20 text-slate-100 hover:bg-white/10`} data-testid="print-preview-close">
          <X className="h-4 w-4" /><span className="hidden sm:inline">Close</span>
        </button>
      </div>

      <div ref={desk} className="flex-1 overflow-auto px-4 py-6 sm:py-8" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
        <div className="mx-auto" style={{ width: paperWidth * scale, height: height * scale }}>
          <div className="origin-top-left overflow-hidden rounded-sm bg-white shadow-2xl ring-1 ring-black/10"
            style={{ width: paperWidth, height, transform: `scale(${scale})` }}>
            <iframe ref={frame} title={title} srcDoc={doc} onLoad={onLoad} className="block border-0 bg-white"
              style={{ width: paperWidth, height }} />
          </div>
        </div>
        <p className="mt-4 text-center text-xs text-slate-400">Tip: in the print window choose "Save as PDF" to keep or send a copy.</p>
      </div>
    </div>
  )
}
