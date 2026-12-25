// The change request form and the release notes (migration 737), in the shared paper design.

import type { ChangeRequestDetail, ReleaseDetail } from "@/lib/api/generic-software-work"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { esc, noteBlock, paperHeader, paperPage, parties, totalsBox } from "./paper"
import { CHANGE_STAGES, RELEASE_STAGES } from "./software-work"

const day = (d?: string | null) => (d ? fmtBusinessDate(d, { day: "numeric", month: "long", year: "numeric" }) : "")
const TAGLINE = "Software company"

export function changeRequestHtml(c: ChangeRequestDetail, business: string, fmt: (n: number) => string): string {
  const approved = !!c.approvedOn
  const parts = c.parts.map((p) => `<tr><td>${esc(p.title)}</td><td class="r">${p.hours != null ? esc(p.hours) : ""}</td></tr>`).join("")
  const paid = c.stage === "Billed" ? c.total - (c.balance ?? 0) : c.deposits
  const body = `${paperHeader({
    business, tagline: TAGLINE, title: "Change request",
    facts: [["No.", c.number], ["Date", day(c.createdAt)], ["Days needed", c.daysNeeded != null ? String(c.daysNeeded) : ""]],
    status: { text: CHANGE_STAGES[c.stage].label, tone: c.stage === "Billed" && !c.balance ? "paid" : c.stage === "Declined" ? "due" : "info" },
  })}
    ${parties([{ label: "Customer", html: [`<b>${esc(c.customerName ?? "")}</b>`, esc(c.customerPhone ?? ""), esc(c.customerEmail ?? "")].filter(Boolean).join("<br>") }, { label: "For", html: [c.productName && `<b>${esc(c.productName)}</b>`, c.projectName && esc(c.projectName)].filter(Boolean).join("<br>") || "Extra work" }])}
    <p class="big">${esc(c.title)}</p>
    ${c.wants ? `<h2>What is wanted</h2>${noteBlock(c.wants)}` : ""}${c.why ? `<h2>Why</h2>${noteBlock(c.why)}` : ""}
    ${parts ? `<h2>The work</h2><table class="grid items"><tr><th>Part</th><th class="r">Hours</th></tr>${parts}</table>` : ""}
    ${c.price == null ? "<p>The price is not worked out yet.</p>" : totalsBox([
      [c.hours != null && c.rate != null ? `Price (${c.hours} hours at ${fmt(c.rate)})` : "Price", fmt(c.price)], ...(c.tax > 0 ? [[`Tax (${c.taxPercent}%)`, fmt(c.tax)] as [string, string]] : []), ["Total", fmt(c.total), "grand"],
      ...(paid > 0 ? [["Paid", fmt(paid)] as [string, string], ["Left to pay", fmt(Math.max(c.total - paid, 0)), "due"] as [string, string, "due"]] : []),
    ])}
    <p style="margin-top:22px">By signing, the customer agrees to this work and this price. Anything not written here is a new request.</p>
    <div class="sign"><div>For ${esc(c.customerName ?? "the customer")}${approved ? `: <b>${esc(c.approvedBy ?? "")}</b>, ${esc(day(c.approvedOn))}` : " (name, signature, date)"}</div><div>For ${esc(business)} (name, signature, date)</div></div>`
  return paperPage(`Change request ${c.number}`, body, { accent: "software", footer: "Keep this copy" })
}

export function releaseNotesHtml(r: ReleaseDetail, business: string): string {
  const part = (title: string, text: string | null) => (text ? `<h2>${title}</h2><div style="white-space:pre-wrap;line-height:1.6">${esc(text)}</div>` : "")
  const body = `${paperHeader({
    business, tagline: TAGLINE, title: "Release notes", facts: [["Product", r.productName], ["Version", r.version], [r.releaseDate ? "Released" : "Planned for", day(r.releaseDate ?? r.plannedDate)]],
    status: { text: RELEASE_STAGES[r.stage].label, tone: r.stage === "Released" ? "paid" : r.stage === "Withdrawn" ? "due" : "info" },
  })}${part("New", r.notesNew)}${part("Improved", r.notesImproved)}${part("Fixed", r.notesFixed)}${!r.notesNew && !r.notesImproved && !r.notesFixed ? "<p>No notes written yet.</p>" : ""}`
  return paperPage(`${r.productName} ${r.version}`, body, { accent: "software", footer: `${r.productName} ${r.version}` })
}
