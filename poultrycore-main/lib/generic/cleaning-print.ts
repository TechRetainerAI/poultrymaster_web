// Cleaning service (678): the job's printed paper (invoice / receipt), in the shared Generic paper
// design (paper.ts), opened in the print preview first. Report 64 (22 Dec); it replaces the plain
// pop-up the job page used to print straight away.

import type { CleanJob } from "@/lib/api/generic-cleaning"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { esc, kvTable, noteBlock, paperHeader, paperPage, parties, totalsBox } from "./paper"
import { statusOf } from "./cleaning"

export function cleaningJobHtml(job: CleanJob, business: string, fmt: (n: number) => string, note?: string | null): string {
  const t = job.totals
  const billed = job.billed
  const paid = billed && t.balance <= 0
  const title = billed ? (paid ? "Invoice / receipt" : "Invoice") : "Job sheet"
  const time = [job.startTime, job.endTime].filter(Boolean).join(" – ")

  const lines = job.lines.map((l) => `<tr><td>${esc(l.description)}${l.isExtra ? ` <span class="muted">(extra on site)</span>` : ""}</td>
      <td class="r">${esc(l.quantity)}</td><td class="r">${esc(fmt(l.unitPrice))}</td>
      <td class="r">${l.covered ? `<span class="muted">${job.recleanOfJobId ? "free re-clean" : "by contract"}</span>` : esc(fmt(l.amount))}</td></tr>`).join("")

  // Same figures as the job page: "covered" is shown for information only (not charged), and
  // subtotal is already the charged services.
  const rows: [string, string, ("grand" | "due" | "b")?][] = []
  if (t.covered > 0) rows.push([`${job.recleanOfJobId ? "Free re-clean" : "Paid by the contract"} (not charged)`, fmt(t.covered)])
  rows.push(["Charged services", fmt(t.subtotal)])
  if (t.discount > 0) rows.push(["Discount", `−${fmt(t.discount)}`])
  if (t.tax > 0) rows.push([`Tax${t.taxPct ? ` (${t.taxPct}%)` : ""}`, fmt(t.tax)])
  rows.push(["Total", fmt(t.total), "grand"])
  for (const p of job.payments) rows.push([`${p.kind === "Deposit" ? "Deposit" : "Paid"} ${fmtBusinessDate(p.date)}${p.method ? ` (${p.method})` : ""}`, `−${fmt(p.amount)}`])
  if (!job.payments.length && t.paid > 0) rows.push(["Paid", `−${fmt(t.paid)}`])
  rows.push(["Balance", fmt(t.balance), "due"])

  const site = job.site
  const where = [esc(job.siteName ?? site?.siteName ?? ""), esc(job.address ?? site?.address ?? ""), job.landmark ? `Near ${esc(job.landmark)}` : ""].filter(Boolean).join("<br>")
  const who = [`<b>${esc(job.customerName ?? "Customer")}</b>`, esc(job.customerPhone ?? "")].filter(Boolean).join("<br>")

  const body = `${paperHeader({
    business, tagline: "Cleaning services", title,
    facts: [["Job no.", job.jobNumber], ["Receipt no.", job.receiptNumber], ["Visit date", fmtBusinessDate(job.scheduledDate)], ["Time", time]],
    status: billed ? (paid ? { text: "Paid in full", tone: "paid" } : { text: `Balance due ${fmt(t.balance)}`, tone: "due" }) : { text: statusOf(job.status).label, tone: "info" },
  })}
    ${parties([{ label: "Billed to", html: who }, { label: "Service address", html: where }])}
    ${job.crew.length || job.subscriptionNumber ? `<h2>Visit</h2>${kvTable([
      ["Crew", job.crew.map((c) => c.name + (c.isLead ? " (lead)" : "")).join(", ")],
      ["Contract", job.subscriptionNumber],
      ["Re-clean of", job.recleanOfJobNumber],
    ])}` : ""}
    <h2>Services</h2>
    <table class="grid items"><tr><th>Description</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Amount</th></tr>${lines || `<tr><td colspan="4" class="muted">No services on this job.</td></tr>`}</table>
    ${totalsBox(rows)}
    ${job.completionNote ? `<h2>Completion note</h2>${noteBlock(job.completionNote)}` : ""}
    ${noteBlock(note)}
    <div class="sign"><div>Customer: work received</div><div>For ${esc(business)}</div></div>`

  return paperPage(`${title} ${job.jobNumber}`, body, { accent: "cleaning" })
}
