// Report 64 (22 Dec): one look for every printed paper of our Generic industries (car dealership,
// garage, cleaning, fashion studio, clothing and pharmacy tills). Each paper is still plain HTML,
// built by its module's print file; this file gives them the shared page, header, totals box and
// signature lines, coloured by the module's accent. The paper is shown in the print preview
// (lib/generic/print-preview.tsx) and printed only when the user presses Print there.

import { logoHtml } from "@/lib/company/logo"

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!))

/** The accent of each module, matching the colour its pages already use. */
export const PAPER_ACCENTS = {
  car: "#4338ca",      // indigo, the car dealership buttons
  garage: "#0f766e",   // teal, the garage shell
  cleaning: "#0e7490", // cyan-teal, the cleaning shell
  fashion: "#6d28d9",  // violet, the fashion studio shell
  clothing: "#4f46e5", // indigo, the clothing till
  pharmacy: "#047857", // emerald, the pharmacy till
  software: "#7c3aed", // violet, the software company shell
} as const
export type PaperAccent = keyof typeof PAPER_ACCENTS

/** "a4" = full page invoice; "receipt" = narrow till roll (80 mm). */
export type PaperSize = "a4" | "receipt"

const STYLE = (accent: string) => `
  :root{--accent:${accent};--ink:#0f172a;--muted:#64748b;--line:#e2e8f0;--soft:color-mix(in srgb, var(--accent) 7%, #fff)}
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;background:#fff}
  body{font-family:"Segoe UI",Inter,system-ui,-apple-system,Arial,sans-serif;color:var(--ink);font-size:12.5px;line-height:1.45;
    -webkit-print-color-adjust:exact;print-color-adjust:exact}
  .sheet{padding:0 0 28px;position:relative;min-height:100%}
  .band{height:8px;background:linear-gradient(90deg,var(--accent),color-mix(in srgb, var(--accent) 55%, #fff))}
  .inner{padding:26px 38px 0}
  h1{font-size:19px;margin:0;letter-spacing:.2px}
  h2{font-size:11px;text-transform:uppercase;letter-spacing:1.2px;color:var(--accent);margin:20px 0 8px;padding:0;border:0;font-weight:700}
  p{margin:6px 0}
  table{width:100%;border-collapse:collapse}
  td,th{padding:6px 9px;text-align:left;vertical-align:top}
  .r{text-align:right}td.r,th.r{white-space:nowrap}
  .pillrow{text-align:right}.muted{color:var(--muted)}.big{font-size:14px;font-weight:700}
  .doc-head{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;margin-bottom:18px}
  .brand{display:flex;gap:12px;align-items:center}
  .mono{width:46px;height:46px;border-radius:12px;background:var(--accent);color:#fff;display:flex;align-items:center;justify-content:center;
    font-weight:700;font-size:17px;letter-spacing:.5px;flex:none}
  .tagline{color:var(--muted);font-size:11.5px;margin-top:2px}
  .doc-title{font-size:20px;font-weight:800;color:var(--accent);letter-spacing:1.5px;text-align:right;text-transform:uppercase}
  .meta{margin-top:6px;border:1px solid var(--line);border-radius:10px;overflow:hidden;min-width:220px}
  .meta td{padding:4px 10px;font-size:11.5px}.meta td:first-child{color:var(--muted)}.meta td:last-child{text-align:right;font-weight:600}
  .meta tr+tr td{border-top:1px solid var(--line)}
  .badge{display:inline-block;margin-top:8px;padding:3px 10px;border-radius:999px;font-size:10.5px;font-weight:700;letter-spacing:.8px;text-transform:uppercase}
  .badge.paid{background:#dcfce7;color:#166534}.badge.due{background:#fef3c7;color:#92400e}.badge.info{background:var(--soft);color:var(--accent)}
  .parties{display:flex;gap:16px;margin:4px 0 6px}
  .party{flex:1;background:var(--soft);border-radius:10px;padding:10px 14px}
  .party .label{font-size:10px;text-transform:uppercase;letter-spacing:1px;color:var(--accent);font-weight:700;margin-bottom:3px}
  .grid{border:1px solid var(--line);border-radius:10px;overflow:hidden;border-collapse:separate;border-spacing:0}
  .grid td,.grid th{border:0;border-top:1px solid var(--line)}
  .grid tr:first-child td,.grid tr:first-child th{border-top:0}
  .grid th{background:var(--soft);color:var(--accent);font-size:10.5px;text-transform:uppercase;letter-spacing:.8px;font-weight:700}
  .grid td:first-child{color:#334155}
  .kv td:first-child{width:34%;color:var(--muted)}
  .kv2 td:nth-child(odd){width:17%;color:var(--muted)}.kv2 td:nth-child(even){width:33%}
  .kv2 td:nth-child(3){border-left:1px solid var(--line)}
  html.receipt .kv2 td{display:block;width:auto;border-left:0}
  .items tbody tr:nth-child(even) td{background:#f8fafc}
  .totals{width:52%;margin:14px 0 0 auto;border-collapse:separate;border-spacing:0}
  .totals td{padding:5px 12px}
  .totals tr.b td{font-weight:700}
  .totals tr.grand td{background:var(--accent);color:#fff;font-size:14px;font-weight:700}
  .totals tr.grand td:first-child{border-radius:8px 0 0 8px}.totals tr.grand td:last-child{border-radius:0 8px 8px 0}
  .totals tr.due td{border-top:2px solid var(--ink);font-weight:800;font-size:13.5px}
  .note{margin-top:16px;background:#f8fafc;border-left:3px solid var(--accent);border-radius:0 8px 8px 0;padding:9px 13px;color:#334155}
  .sign{display:flex;gap:36px;margin-top:52px}
  .sign div{flex:1;border-top:1.5px solid #334155;padding-top:6px;font-size:11px;color:var(--muted)}
  .box{display:inline-block;width:13px;height:13px;border:1.5px solid var(--accent);border-radius:3px;margin-right:6px;vertical-align:-2px;
    text-align:center;line-height:11px;font-size:11px;color:var(--accent);font-weight:700}
  .foot{margin:26px 38px 0;padding-top:10px;border-top:1px solid var(--line);display:flex;justify-content:space-between;font-size:10.5px;color:var(--muted)}
  img{max-width:100%}
  @page{size:A4;margin:10mm}
  @media print{
    .sheet{min-height:0;padding-bottom:0}
    html.a4 .inner{padding:16px 6px 0}html.a4 .foot{margin:16px 6px 0}
    html.a4 .doc-head{margin-bottom:12px}html.a4 h2{margin:14px 0 6px}
    html.a4 td,html.a4 th{padding:4px 9px}html.a4 .totals td{padding:4px 12px}
    html.a4 .sign{margin-top:38px}
    h2{break-after:avoid}.totals,.sign,.note,.party,tr{break-inside:avoid}
  }

  /* Till roll (80 mm): one column, smaller type, no boxes that waste paper. */
  html.receipt body{font-size:11.5px}
  html.receipt .inner{padding:14px 14px 0}
  html.receipt .band{height:5px}
  html.receipt .doc-head{flex-direction:column;align-items:center;text-align:center;gap:8px;margin-bottom:10px}
  html.receipt .brand{flex-direction:column;gap:6px}
  html.receipt .mono{width:38px;height:38px;font-size:14px}
  html.receipt .doc-title{text-align:center;font-size:15px}
  html.receipt .meta{min-width:0;width:100%}
  html.receipt .doc-head>div{width:100%}
  html.receipt .pillrow{text-align:center}
  .rollonly{display:none}
  html.receipt .rollonly{display:block;font-size:10.5px}
  /* On the roll the Price column moves under the item name ("2 × 12.00"). */
  html.receipt .items.priced td:nth-child(3),html.receipt .items.priced th:nth-child(3){display:none}
  html.receipt .parties{flex-direction:column;gap:6px}
  html.receipt .totals{width:100%}
  html.receipt .sign{gap:14px;margin-top:34px}
  html.receipt .foot{margin:16px 14px 0;flex-direction:column;align-items:center;gap:2px;text-align:center}
  html.receipt td,html.receipt th{padding:4px 6px}
`

/** The two letters on the coloured square at the top left. */
function monogram(business: string) {
  const words = business.trim().split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)
  return letters.toUpperCase()
}

export interface PaperHead {
  business: string
  tagline: string
  title: string
  /** Number, date and other short facts, shown in the box under the title. */
  facts: [string, unknown][]
  /** Optional coloured pill under the facts, e.g. PAID or BALANCE DUE. */
  status?: { text: string; tone: "paid" | "due" | "info" }
}

export function paperHeader(h: PaperHead): string {
  const facts = h.facts.filter(([, v]) => v !== null && v !== undefined && v !== "")
  return `<div class="doc-head">
    <div class="brand">${logoHtml("header") || `<div class="mono">${esc(monogram(h.business))}</div>`}
      <div><h1>${esc(h.business)}</h1><div class="tagline">${esc(h.tagline)}</div></div></div>
    <div><div class="doc-title">${esc(h.title)}</div>
      ${facts.length ? `<table class="meta">${facts.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>` : ""}
      ${h.status ? `<div class="pillrow"><span class="badge ${h.status.tone}">${esc(h.status.text)}</span></div>` : ""}
    </div></div>`
}

/** Side-by-side shaded boxes: "Billed to", "Vehicle", ... (html is already escaped). */
export function parties(boxes: { label: string; html: string }[]): string {
  const shown = boxes.filter((b) => b.html.trim())
  return shown.length ? `<div class="parties">${shown.map((b) => `<div class="party"><div class="label">${esc(b.label)}</div>${b.html}</div>`).join("")}</div>` : ""
}

/** A label / value table (two columns, shaded labels). */
export function kvTable(rows: [string, unknown][], opts: { pairs?: boolean } = {}): string {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== "")
  if (!opts.pairs || shown.length < 4) return `<table class="grid kv">${shown.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>`
  // two label / value pairs per row: half the height for long detail lists (vehicle details)
  const out: string[] = []
  for (let i = 0; i < shown.length; i += 2) {
    const [a, b] = [shown[i], shown[i + 1]]
    out.push(`<tr><td>${esc(a[0])}</td><td>${esc(a[1])}</td>${b ? `<td>${esc(b[0])}</td><td>${esc(b[1])}</td>` : `<td></td><td></td>`}</tr>`)
  }
  return `<table class="grid kv2">${out.join("")}</table>`
}

/** Totals box on the right. kind "grand" = the coloured total bar, "due" = the line under it, "b" = bold. */
export function totalsBox(rows: [string, string, ("grand" | "due" | "b")?][]): string {
  return `<table class="totals">${rows.map(([k, v, kind]) => `<tr class="${kind ?? ""}"><td>${esc(k)}</td><td class="r">${esc(v)}</td></tr>`).join("")}</table>`
}

export const noteBlock = (text?: string | null) => (text && text.trim() ? `<div class="note" style="white-space:pre-wrap">${esc(text)}</div>` : "")

/** The whole document. size = the size it opens at; the preview can switch when both are allowed. */
export function paperPage(title: string, body: string, opts: { accent: PaperAccent; size?: PaperSize; footer?: string }): string {
  const accent = PAPER_ACCENTS[opts.accent]
  const foot = `<div class="foot"><span>${esc(opts.footer ?? "Thank you for your business.")}</span><span>${esc(title)}</span></div>`
  return `<!DOCTYPE html><html class="${opts.size === "receipt" ? "receipt" : "a4"}"><head><meta charset="utf-8"><title>${esc(title)}</title>`
    + `<style>${STYLE(accent)}</style></head><body><div class="sheet"><div class="band"></div><div class="inner">${body}</div>${foot}</div></body></html>`
}
