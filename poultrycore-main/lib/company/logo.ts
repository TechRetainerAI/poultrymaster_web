// The active company's logo, for every receipt and invoice (migration 743).
//
// Print helpers are plain functions, so the logo is cached here per company (warmed
// by query-provider when the company changes, like the time zone and currency).
// Keyed by company: switching company can never print the previous one's logo.
// With no logo every helper returns nothing, and the paper looks as it always did.

import type { jsPDF } from "jspdf"

const cache = new Map<string, string | null>()
const listeners = new Set<() => void>()

/** The API only stores these; checked again because the value goes straight into HTML. */
const SAFE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/

export function cacheCompanyLogo(farmId: string, imageUrl: string | null) {
  cache.set(farmId, imageUrl && SAFE.test(imageUrl) ? imageUrl : null)
  listeners.forEach((l) => l())
}

export function subscribeCompanyLogo(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const stored = (key: string) => (typeof window === "undefined" ? "" : window.localStorage.getItem(key) ?? "")

/** The active company's logo (a data URL), or null. */
export const currentCompanyLogo = (): string | null => cache.get(stored("farmId")) ?? null

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!))

/**
 * Sizes for the logo. Inline styles, because several receipts copy their HTML into a
 * print window that has none of the app's stylesheet.
 *   header = beside or above the company name on a full page
 *   plate  = the same on a coloured header: a white box keeps dark logos readable
 *   roll   = centred on a narrow till receipt
 */
export type LogoKind = "header" | "plate" | "roll"
export const LOGO_STYLES: Record<LogoKind, Record<string, string>> = {
  header: { display: "block", maxHeight: "60px", maxWidth: "180px", width: "auto", height: "auto", objectFit: "contain" },
  plate: { display: "block", maxHeight: "68px", maxWidth: "190px", width: "auto", height: "auto", objectFit: "contain",
    background: "#fff", padding: "6px", borderRadius: "8px", marginBottom: "10px" },
  roll: { display: "block", maxHeight: "56px", maxWidth: "160px", width: "auto", height: "auto", objectFit: "contain", margin: "0 auto 6px" },
}

const css = (style: Record<string, string>) =>
  Object.entries(style).map(([k, v]) => `${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${v}`).join(";")

/** The logo as an <img> for papers built from HTML strings; "" when there is none. */
export function logoHtml(kind: LogoKind): string {
  const logo = currentCompanyLogo()
  return logo ? `<img src="${logo}" alt="" style="${css(LOGO_STYLES[kind])}">` : ""
}

/** Logo with the company name under it, for papers that show no company name of their own. */
export function logoAndNameHtml(): string {
  const logo = logoHtml("roll")
  return logo ? `<div style="text-align:center;margin-bottom:10px">${logo}<div style="font-weight:700;font-size:15px">${esc(stored("farmName"))}</div></div>` : ""
}

/** Draws the logo centred at y on a PDF receipt and returns the y to carry on from. */
export function drawPdfLogo(doc: jsPDF, y: number, maxW = 40, maxH = 16): number {
  const logo = currentCompanyLogo()
  if (!logo) return y
  try {
    const p = doc.getImageProperties(logo)
    const k = Math.min(maxW / p.width, maxH / p.height)
    const [w, h] = [p.width * k, p.height * k]
    doc.addImage(logo, p.fileType, (doc.internal.pageSize.getWidth() - w) / 2, y - 7, w, h, undefined, "FAST") // compressed: raw pixels made a 1 MB PDF
    return y + h
  } catch {
    return y // a receipt without its logo beats no receipt
  }
}

/**
 * Puts the logo in a box on a report PDF and returns the width it took (mm), 0 without one.
 * "left" starts at x, "right" ends at x. plate = a white box behind it, for coloured bands.
 */
export function placePdfLogo(doc: jsPDF, box: { x: number; y: number; maxW: number; maxH: number; align?: "left" | "right"; plate?: boolean }): number {
  const logo = currentCompanyLogo()
  if (!logo) return 0
  try {
    const p = doc.getImageProperties(logo)
    const pad = box.plate ? 1.5 : 0
    const k = Math.min((box.maxW - 2 * pad) / p.width, (box.maxH - 2 * pad) / p.height)
    const [w, h] = [p.width * k + 2 * pad, p.height * k + 2 * pad]
    const x = box.align === "right" ? box.x - w : box.x
    const y = box.y + (box.maxH - h) / 2
    if (box.plate) {
      doc.saveGraphicsState()
      doc.setFillColor(255, 255, 255)
      doc.roundedRect(x, y, w, h, 1.5, 1.5, "F")
      doc.restoreGraphicsState()
    }
    doc.addImage(logo, p.fileType, x + pad, y + pad, w - 2 * pad, h - 2 * pad, undefined, "FAST")
    return w
  } catch {
    return 0 // a report without its logo beats no report
  }
}

/** Prints a pop-up once its pictures are drawn, so the logo is never missing from the paper. */
export async function printWhenReady(win: Window, opts: { close?: boolean } = {}) {
  const pictures = Promise.all(Array.from(win.document.images).map((i) => i.decode().catch(() => {})))
  await Promise.race([pictures, new Promise((r) => setTimeout(r, 2000))])
  if (win.closed) return
  win.focus()
  win.print()
  if (opts.close) win.close()
}

// ----- Preparing an upload -----

const MAX_W = 600
const MAX_H = 300
/** A little under the API's limit (700,000 characters). */
const MAX_CHARS = 680_000

/** Shrinks a chosen picture to logo size. PNG keeps a see-through background; a heavy one becomes JPEG. */
export async function prepareLogo(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Choose a JPG, PNG or WebP picture.")
  if (file.size > 15 * 1024 * 1024) throw new Error("That picture is larger than 15 MB. Please use a smaller one.")

  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode().catch(() => { throw new Error("That file could not be opened as a picture.") })

    const k = Math.min(1, MAX_W / img.naturalWidth, MAX_H / img.naturalHeight)
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k))
    const ctx = canvas.getContext("2d")!
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const png = canvas.toDataURL("image/png")
    if (png.length <= MAX_CHARS) return png

    // JPEG has no see-through pixels; put white behind them instead of black.
    ctx.globalCompositeOperation = "destination-over"
    ctx.fillStyle = "#fff"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL("image/jpeg", 0.88)
  } finally {
    URL.revokeObjectURL(url)
  }
}
