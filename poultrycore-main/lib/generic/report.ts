// The daily report (migration 759): the words the employee's page and the manager's page share. No fetching here.

export type ReportMode = "Off" | "Optional" | "Required"
export const REPORT_MODES: [ReportMode, string, string][] = [
  ["Off", "Off", "Nobody is asked for a report."],
  ["Optional", "Optional", "Who wants to, sends one."],
  ["Required", "Required", "People are reminded. It never stops them from ending a session."],
]

/** One task in the report of one day. The server reads it from the history; nobody types it. */
export interface ReportTask {
  itemId: number; number: string; title: string; productName: string | null
  /** False: somebody else's task, which this person checked or moved. */
  mine: boolean
  who: string | null
  own: boolean; added: boolean; from: string | null; to: string | null
  approved: boolean; sentBack: boolean; rejected: boolean; blocked: string | null
  links: string[]; proof: string[]
}

/** "To do to Review, approved" in a few words. */
export function didText(t: ReportTask): string {
  const p: string[] = []
  if (t.added) p.push(t.mine && t.own ? "started by themselves" : "new task")
  if (t.to) p.push(t.from && t.from !== t.to ? `${t.from} → ${t.to}` : t.to)
  const of = !t.mine && t.who ? ` for ${t.who}` : ""
  if (t.sentBack) p.push(t.mine ? "sent back by a manager" : `sent back${t.who ? ` to ${t.who}` : ""}`)
  if (t.approved) p.push(`approved${of}`)
  if (t.rejected) p.push(`rejected${of}`)
  if (t.blocked) p.push(`blocked: ${t.blocked}`)
  const text = p.join(", ") || "worked on"
  return text[0].toUpperCase() + text.slice(1)
}

/** "2 tasks, 1 picture" */
export function countText(tasks: ReportTask[]): string {
  const n = (x: number, one: string) => (x === 0 ? "" : `${x} ${one}${x === 1 ? "" : "s"}`)
  const sum = (k: "links" | "proof") => tasks.reduce((s, t) => s + t[k].length, 0)
  return [n(tasks.length, "task"), n(sum("links"), "link"), n(sum("proof"), "picture")].filter(Boolean).join(", ")
}
