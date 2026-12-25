// Pharmacy till (515) and Clothing till (528): the sale receipt, in the shared Generic paper design
// (paper.ts). Report 64 (22 Dec): the tills' Print button used to print the whole screen behind the
// receipt dialog; now this receipt opens in the print preview, on a till roll (A4 can be chosen).

import { fmtBusinessDate } from "@/lib/regional/business-time"
import { esc, paperHeader, paperPage, parties, totalsBox, type PaperAccent } from "./paper"

export interface TillReceipt {
  receiptNumber: string
  date: string
  customer: string
  paymentMethod: string
  lines: { name: string; qty: number; unit?: string; price: number; total: number; directions?: string }[]
  discount?: number
  discountLabel?: string
  total: number
  received: number
  change: number
  /** Extra small lines under the totals, e.g. "Prescription #12 recorded." */
  notes?: string[]
}

export function tillReceiptHtml(r: TillReceipt, business: string, fmt: (n: number) => string,
  opts: { accent: PaperAccent; tagline: string; footer?: string }): string {
  const credit = r.paymentMethod === "Credit"
  const lines = r.lines.map((l) => `<tr><td><b>${esc(l.name)}</b><div class="rollonly muted">${esc(l.qty)} × ${esc(fmt(l.price))}</div>${l.directions ? `<div class="muted" style="font-size:10.5px">${esc(l.directions)}</div>` : ""}</td>
      <td class="r">${esc(l.qty)}${l.unit ? ` ${esc(l.unit)}` : ""}</td><td class="r">${esc(fmt(l.price))}</td><td class="r">${esc(fmt(l.total))}</td></tr>`).join("")
  const rows: [string, string, ("grand" | "due" | "b")?][] = []
  if (r.discount && r.discount > 0) rows.push([r.discountLabel ?? "Discount", `−${fmt(r.discount)}`])
  rows.push(["Total", fmt(r.total), "grand"])
  rows.push([credit ? "On account" : `Paid (${r.paymentMethod})`, fmt(r.received)])
  if (r.change > 0) rows.push(["Change", fmt(r.change), "b"])

  const body = `${paperHeader({
    business, tagline: opts.tagline, title: credit ? "Invoice" : "Receipt",
    facts: [["Receipt no.", r.receiptNumber], ["Date", r.date ? fmtBusinessDate(r.date) : ""]],
    status: credit ? { text: "On account", tone: "due" } : { text: "Paid", tone: "paid" },
  })}
    ${parties([{ label: "Customer", html: `<b>${esc(r.customer || "Walk-in")}</b>` }])}
    <table class="grid items priced" style="margin-top:10px"><tr><th>Item</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Amount</th></tr>${lines}</table>
    ${totalsBox(rows)}
    ${(r.notes ?? []).filter(Boolean).map((n) => `<p class="muted" style="font-size:10.5px">${esc(n)}</p>`).join("")}`
  return paperPage(`Receipt ${r.receiptNumber}`, body, { accent: opts.accent, size: "receipt", footer: opts.footer ?? "Thank you for shopping with us." })
}
