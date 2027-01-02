// The report that hands a task in (migration 760). Always the same shape: who, code changes, database changes, app
// settings changes. No fetching here; the database checks everything again.

import { worksOnTask, type TaskApproval, type TaskPerson, type TaskRights } from "@/lib/generic/tasks"

export interface TaskReport {
  reportId: number
  by: string | null
  at: string
  codeChanged: boolean; codeText: string | null
  dbChanged: boolean; dbText: string | null
  settingsChanged: boolean; settingsText: string | null
  note: string | null
}
/** One line of the Team reports page. */
export interface TeamTaskReport extends TaskReport {
  itemId: number; number: string; title: string; stage: string; approval: TaskApproval; productId: number | null; productName: string | null; staffId: number; people: TaskPerson[]
  /** False: a newer report was sent after a manager asked for changes. */
  latest: boolean
}

export const REPORT_PARTS = [
  { on: "codeChanged", text: "codeText", title: "Code changes", short: "Code", ask: "Did you change code?", tell: "Write everything you changed. Headings, lists and pictures are welcome.", example: "## Fees page\n- The total now counts every child\n- New button: Print" },
  { on: "dbChanged", text: "dbText", title: "Database changes", short: "Database", ask: "Did you change the database?", tell: "List every change: new tables, new columns, changed functions, migrations.", example: "- New table: `fee_reminders`\n- New column: `students.sibling_id`" },
  { on: "settingsChanged", text: "settingsText", title: "App settings changes", short: "App settings", ask: "Did you change app settings?", tell: "List every setting that is new or changed. Never write a password or a key here.", example: "- `SMS__SenderName` = SchoolPro" },
] as const

export interface ReportDraft {
  codeChanged: boolean | null; codeText: string; dbChanged: boolean | null; dbText: string
  settingsChanged: boolean | null; settingsText: string; note: string
}
/** The answers of any report: of one task, or of a whole day (761). Null = not asked. */
export interface ReportAnswers { codeChanged: boolean | null; codeText: string | null; dbChanged: boolean | null; dbText: string | null; settingsChanged: boolean | null; settingsText: string | null; note: string | null }
export const draftOf = (r: ReportAnswers | null | undefined): ReportDraft => ({
  codeChanged: r?.codeChanged ?? null, codeText: r?.codeText ?? "", dbChanged: r?.dbChanged ?? null, dbText: r?.dbText ?? "",
  settingsChanged: r?.settingsChanged ?? null, settingsText: r?.settingsText ?? "", note: r?.note ?? "",
})

/** What is still missing, in words; null = it can be sent. */
export function reportMissing(d: ReportDraft): string | null {
  if (REPORT_PARTS.some((p) => d[p.on] === null)) return "Answer all three questions with yes or no."
  const empty = REPORT_PARTS.find((p) => d[p.on] && !d[p.text].trim())
  if (empty) return `Write down the ${empty.title.charAt(0).toLowerCase()}${empty.title.slice(1)}.`
  if (!REPORT_PARTS.some((p) => d[p.on]) && !d.note.trim()) return "Say in a few words what you did."
  return null
}

/** Must this task be handed in with a report? Same rule as spgenericsoftware_task_move. */
export const needsReport = (r: TaskRights | null, t: { staffId: number | null; people?: TaskPerson[]; report: TaskReport | null; sentBackNote: string | null }) =>
  !!r?.report && worksOnTask(t, r.staffId) && (!t.report || !!t.sentBackNote)

/** The report as plain text, to paste into a message or a file. */
export const reportText = (r: TaskReport, task: { number: string; title: string }): string => answersText(r, `${task.number}: ${task.title}`, r.by)
export function answersText(r: ReportAnswers, title: string, by: string | null): string {
  const lines = [title, "", `Developer: ${by ?? ""}`.trim()]
  REPORT_PARTS.forEach((p, n) => { lines.push(`${n + 1}. ${p.title}: ${r[p.on] ? "yes" : "no"}`); if (r[p.on] && r[p.text]) lines.push(r[p.text]!) })
  if (r.note) lines.push("", `Note: ${r.note}`)
  return lines.join("\n")
}

/** The final report starts with what was already written in the task reports of that day, so nobody types it twice. */
export function draftOfDay(handedIn: (ReportAnswers & { number: string; title: string })[]): ReportDraft {
  const d = draftOf(null)
  if (handedIn.length === 0) return d
  for (const p of REPORT_PARTS) {
    const on = handedIn.filter((r) => r[p.on] && r[p.text]?.trim())
    d[p.on] = on.length > 0
    d[p.text] = on.map((r) => `## ${r.number}: ${r.title}\n${r[p.text]!.trim()}`).join("\n\n")
  }
  d.note = handedIn.filter((r) => r.note?.trim()).map((r) => `**${r.number}:** ${r.note!.trim()}`).join("\n\n")
  return d
}

/** Which tasks are ticked as finished to begin with: what was being worked on or handed in. Something urgent is often done without ever
 * moving its card, so a single task that is still under To do counts too. What is stuck is never ticked. */
export function finishedAtFirst(open: { itemId: number; stage: string; blocked: boolean }[]): number[] {
  const free = open.filter((t) => !t.blocked), begun = free.filter((t) => t.stage !== "ToDo" && t.stage !== "Backlog")
  return (begun.length ? begun : free.length === 1 ? free : []).map((t) => t.itemId)
}

/** Everybody's final reports of one day under the three headings: the overview for the owner. */
export function overviewOf<T extends ReportAnswers & { name: string }>(reports: T[]) {
  return REPORT_PARTS.map((p) => ({ ...p, from: reports.filter((r) => r[p.on] && r[p.text]), none: reports.filter((r) => r[p.on] === false).map((r) => r.name) }))
}
export function overviewText(title: string, reports: (ReportAnswers & { name: string })[]): string {
  const lines = [`# ${title}`]
  overviewOf(reports).forEach((p, n) => { lines.push("", `## ${n + 1}. ${p.title}`); if (p.from.length === 0) lines.push("None."); p.from.forEach((r) => lines.push("", `### ${r.name}`, r[p.text]!)) })
  const notes = reports.filter((r) => r.note)
  if (notes.length) { lines.push("", "## Notes"); notes.forEach((r) => lines.push("", `### ${r.name}`, r.note!)) }
  return lines.join("\n")
}
