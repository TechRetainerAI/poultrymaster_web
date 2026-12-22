// Fashion studio (693): the order's two printed papers, in the shared Generic paper design
// (paper.ts), opened in the print preview first. Report 64 (22 Dec); they replace the plain pop-ups
// the order page used to print straight away.
//   Job ticket - the workshop copy: client, tailor, dates, style, fabric, picture, measurements.
//   Receipt    - the invoice / receipt: every line, tax, discount, payments, balance, studio note.

import type { FashionOrder } from "@/lib/api/generic-fashion"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { esc, kvTable, noteBlock, paperHeader, paperPage, parties, totalsBox } from "./paper"
import { KINDS, LINE_LABEL, qty, stageOf } from "./fashion"

const kindLabel = (o: FashionOrder) => KINDS.find((k) => k.value === o.kind)?.label ?? o.kind
const day = (d?: string | null) => (d ? fmtBusinessDate(d) : "")
const lineQty = (l: FashionOrder["lines"][number]) =>
  l.lineType === "Fabric" ? `${qty(l.quantity)} ${(l.unit ?? "yard").toLowerCase()}` : qty(l.quantity)
const client = (o: FashionOrder) => [`<b>${esc(o.customerName ?? "Walk-in")}</b>`, esc(o.customerPhone ?? "")].filter(Boolean).join("<br>")

export function fashionTicketHtml(o: FashionOrder, business: string): string {
  const m = o.measurement
  const meas = m && Object.keys(m.measures).length
    ? `<table class="grid items"><tr><th>Measure</th><th class="r">Size</th></tr>${Object.entries(m.measures).map(([k, v]) =>
        `<tr><td>${esc(k)}</td><td class="r">${esc(v)} ${esc(m.unit)}</td></tr>`).join("")}</table>`
    : `<p class="muted">No measurements on the order.</p>`
  const items = o.lines.map((l) => `<tr><td>${esc(LINE_LABEL[l.lineType] ?? l.lineType)}</td><td>${esc(l.description)}${l.isExtra ? ` <span class="muted">(extra)</span>` : ""}</td><td class="r">${esc(lineQty(l))}</td></tr>`).join("")

  const body = `${paperHeader({
    business, tagline: "Fashion studio", title: "Job ticket",
    facts: [["Order no.", o.orderNumber], ["Order date", day(o.orderDate)], ["Fitting", day(o.fittingDate) || "—"], ["Pickup", day(o.pickupDate) || "—"]],
    status: { text: stageOf(o.stage).label, tone: "info" },
  })}
    ${parties([{ label: "Client", html: client(o) }, { label: "Tailor", html: `<b>${esc(o.staffName ?? "Not assigned")}</b><br>${esc(kindLabel(o))}` }])}
    <h2>Design</h2>
    ${kvTable([["Style", o.styleName ?? "—"], ["Client's own cloth", o.ownFabric]])}
    ${o.styleNotes ? noteBlock(o.styleNotes) : ""}
    ${o.photoUrl ? `<div style="margin-top:12px;text-align:center"><img src="${esc(o.photoUrl)}" alt="Style picture" style="max-height:260px;border-radius:10px;border:1px solid var(--line)"></div>` : ""}
    ${items ? `<h2>Fabric, trims and work</h2><table class="grid items"><tr><th>Type</th><th>Item</th><th class="r">Qty</th></tr>${items}</table>` : ""}
    <h2>Measurements${m?.takenOn ? ` <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:400">taken ${esc(day(m.takenOn))}${m.takenBy ? ` by ${esc(m.takenBy)}` : ""}</span>` : ""}</h2>
    ${meas}
    ${m?.notes ? noteBlock(m.notes) : ""}
    <div class="sign"><div>Cut by</div><div>Sewn by</div><div>Checked at fitting</div></div>`
  return paperPage(`Job ticket ${o.orderNumber}`, body, { accent: "fashion", footer: "Workshop copy" })
}

export function fashionReceiptHtml(o: FashionOrder, business: string, fmt: (n: number) => string, note?: string | null): string {
  const t = o.totals
  const paid = t.balance <= 0
  const lines = o.lines.map((l) => `<tr><td>${esc(l.description)}${l.isExtra ? ` <span class="muted">(extra)</span>` : ""}</td>
      <td class="r">${esc(lineQty(l))}</td><td class="r">${esc(fmt(l.unitPrice))}</td><td class="r">${esc(fmt(l.amount))}</td></tr>`).join("")
  const rows: [string, string, ("grand" | "due" | "b")?][] = []
  if (t.discount > 0) rows.push(["Discount", `−${fmt(t.discount)}`])
  if (t.tax > 0) rows.push(["Tax", fmt(t.tax)])
  rows.push(["Total", fmt(t.total), "grand"])
  for (const p of o.payments) rows.push([`${p.kind} ${day(p.date)}${p.method ? ` (${p.method})` : ""}`, `−${fmt(p.amount)}`])
  rows.push(["Balance", fmt(t.balance), "due"])

  const body = `${paperHeader({
    business, tagline: "Fashion studio", title: paid ? "Invoice / receipt" : "Invoice",
    facts: [["Order no.", o.orderNumber], ["Receipt no.", o.bills.map((b) => b.receiptNumber).filter(Boolean).join(", ")], ["Date", day(o.orderDate)], ["Pickup", day(o.pickupDate)]],
    status: paid ? { text: "Paid in full", tone: "paid" } : { text: `Balance due ${fmt(t.balance)}`, tone: "due" },
  })}
    ${parties([{ label: "Billed to", html: client(o) }, { label: "Order", html: `<b>${esc(o.styleName ?? kindLabel(o))}</b><br>${esc(kindLabel(o))}` }])}
    <h2>Items</h2>
    <table class="grid items"><tr><th>Description</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Amount</th></tr>${lines}</table>
    ${totalsBox(rows)}
    ${noteBlock(note)}
    <div class="sign"><div>Received by (client)</div><div>For ${esc(business)}</div></div>`
  return paperPage(`Receipt ${o.orderNumber}`, body, { accent: "fashion" })
}
