// The quote (migration 738), in the shared paper design. What is paid once and what is paid every
// month or year are shown apart, each with its own total.

import type { QuoteDetail } from "@/lib/api/generic-software-sales"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { esc, noteBlock, paperHeader, paperPage, parties, totalsBox } from "./paper"
import { lineNet, QUOTE_PER, QUOTE_PERS, QUOTE_STAGES } from "./software-sales"

const day = (d?: string | null) => (d ? fmtBusinessDate(d, { day: "numeric", month: "long", year: "numeric" }) : "")

export function quoteHtml(q: QuoteDetail, business: string, fmt: (n: number) => string): string {
  const parts = QUOTE_PERS.filter((p) => q.totals[p]).map((p) => {
    const t = q.totals[p]!, lines = q.lines.filter((l) => l.per === p), off = lines.some((l) => l.discount > 0)
    const rows = lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="r">${esc(l.quantity)}</td><td class="r">${esc(fmt(l.price))}</td>${off ? `<td class="r">${l.discount > 0 ? esc(fmt(l.discount)) : ""}</td>` : ""}<td class="r">${esc(fmt(lineNet(l)))}</td></tr>`).join("")
    return `<h2>${esc(QUOTE_PER[p].title)}</h2><table class="grid items"><tr><th>What</th><th class="r">Qty</th><th class="r">Price</th>${off ? `<th class="r">Discount</th>` : ""}<th class="r">Amount</th></tr>${rows}</table>
      ${totalsBox([...(t.tax > 0 ? [["Before tax", fmt(t.net)], [`Tax (${q.taxPercent}%)`, fmt(t.tax)]] as [string, string][] : []), [p === "OneTime" ? "To pay once" : `To pay ${QUOTE_PER[p].pay}`, fmt(t.total), "grand"]])}`
  }).join("")
  const body = `${paperHeader({
    business, tagline: "Software company", title: "Quote",
    facts: [["No.", q.version > 1 ? `${q.number}, version ${q.version}` : q.number], ["Date", day(q.sentOn ?? q.createdAt)], ["Valid until", day(q.validUntil)]],
    status: { text: QUOTE_STAGES[q.stage].label, tone: q.stage === "Accepted" ? "paid" : q.stage === "Declined" || q.stage === "Expired" ? "due" : "info" },
  })}
    ${parties([{ label: "For", html: [`<b>${esc(q.for)}</b>`, esc(q.contactName ?? ""), esc(q.phone ?? ""), esc(q.email ?? "")].filter(Boolean).join("<br>") }, { label: "Software", html: q.productName ? `<b>${esc(q.productName)}</b>` : "" }])}
    <p class="big">${esc(q.title)}</p>
    ${parts || "<p>No lines yet.</p>"}
    ${q.notes ? `<h2>Notes</h2>${noteBlock(q.notes)}` : ""}${q.terms ? `<h2>Terms</h2>${noteBlock(q.terms)}` : ""}
    <div class="sign"><div>For ${esc(q.for)}${q.acceptedOn ? `: <b>${esc(q.acceptedBy ?? "")}</b>, ${esc(day(q.acceptedOn))}` : " (name, signature, date)"}</div><div>For ${esc(business)} (name, signature, date)</div></div>`
  return paperPage(`Quote ${q.number}`, body, { accent: "software", footer: q.validUntil ? `Valid until ${day(q.validUntil)}` : "Thank you for your interest." })
}
