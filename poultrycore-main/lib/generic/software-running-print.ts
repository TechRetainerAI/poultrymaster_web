// A report of a SaaS / software company (migration 739) on paper, in the shared paper design.

import { cellText, type ReportView } from "./software-reports"
import { esc, kvTable, paperHeader, paperPage } from "./paper"

export function reportHtml(title: string, period: string, view: ReportView, business: string, printed: string): string {
  const tables = view.tables.filter((t) => t.rows.length > 0).map((t) => {
    const right = (i: number) => (i > 0 && !t.words?.includes(i) ? ' class="r"' : "")
    return `<h2>${esc(t.title)}</h2>${t.note ? `<p>${esc(t.note)}</p>` : ""}<table class="grid items"><tr>${t.head.map((h, i) => `<th${right(i)}>${esc(h)}</th>`).join("")}</tr>${t.rows.map((r) => `<tr>${r.map((c, i) => `<td${right(i)}>${esc(cellText(c))}</td>`).join("")}</tr>`).join("")}</table>`
  }).join("")
  const body = `${paperHeader({ business, tagline: "Software company", title, facts: [["Days", period], ["Printed", printed]] })}${kvTable(view.facts, { pairs: true })}${tables || "<p>Nothing on these days.</p>"}`
  return paperPage(title, body, { accent: "software", footer: `${title}, ${period}` })
}
