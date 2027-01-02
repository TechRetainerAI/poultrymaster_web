"use client"

// The fixed shape of every report (760, 761): who, code, database, app settings. Yes opens a wide box to write in; the same
// pieces show it afterwards. Used by the task report and by the final report of the day.

import { useEffect, type ReactNode } from "react"
import { Code2, Database, NotebookPen, SlidersHorizontal, type LucideIcon } from "lucide-react"
import { Markdown, MarkdownEditor } from "@/components/generic/work/markdown"
import { APPEAR, Chip, Choice, Face } from "@/components/generic/work/work-ui"
import { getUserContext } from "@/lib/api/config"
import { REPORT_PARTS, type ReportAnswers, type ReportDraft } from "@/lib/generic/task-report"
import { cn } from "@/lib/utils"

export const PART_LOOK: Record<(typeof REPORT_PARTS)[number]["on"], { icon: LucideIcon; tone: "sky" | "violet" | "amber"; box: string; tile: string }> = {
  codeChanged: { icon: Code2, tone: "sky", box: "border-sky-200 bg-sky-50/40", tile: "bg-sky-100 text-sky-700" },
  dbChanged: { icon: Database, tone: "violet", box: "border-violet-200 bg-violet-50/40", tile: "bg-violet-100 text-violet-700" },
  settingsChanged: { icon: SlidersHorizontal, tone: "amber", box: "border-amber-200 bg-amber-50/40", tile: "bg-amber-100 text-amber-800" },
}

/** The report starts with the name. */
export const Developer = ({ name, children }: { name: string | null; children?: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-white px-4 py-3">
    <Face name={name ?? "?"} className="h-11 w-11" /><div className="min-w-0 flex-1"><p className="text-xs font-medium text-emerald-800">Developer</p><p className="truncate text-base font-semibold text-slate-900">{name}</p></div>{children}
  </div>
)

export function ReportForm({ d, onChange, busy, noteId }: { d: ReportDraft; onChange: (d: ReportDraft) => void; busy: boolean; noteId: string }) {
  const none = REPORT_PARTS.every((p) => d[p.on] === false)
  return (
    <div className="space-y-3">
      {REPORT_PARTS.map((p, n) => {
        const { icon: Icon, box, tile } = PART_LOOK[p.on], on = d[p.on]
        return (
          <section key={p.on} aria-label={p.title} className={cn("rounded-2xl border p-4 transition", on ? box : "border-slate-200 bg-white")}>
            <div className="flex flex-wrap items-center gap-3">
              <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", on ? tile : "bg-slate-100 text-slate-500")}><Icon className="h-5 w-5" aria-hidden /></span>
              <div className="min-w-0 flex-1 basis-44"><p className="font-semibold text-slate-900">{n + 1}. {p.title}</p><p className="text-sm text-slate-500">{p.ask}</p></div>
              <Choice<"" | "yes" | "no"> label={p.title} value={on === null ? "" : on ? "yes" : "no"} disabled={busy} idFor={(k) => `${p.on}-${k}`} onChange={(k) => onChange({ ...d, [p.on]: k === "yes" })} options={[["yes", "Yes"], ["no", "No"]]} />
            </div>
            {on && <div className={cn("mt-3 space-y-1.5", APPEAR)}><p className="text-sm text-slate-600">{p.tell}</p><MarkdownEditor id={p.text} label={p.title} rows={8} disabled={busy} placeholder={p.example} value={d[p.text]} onChange={(v) => onChange({ ...d, [p.text]: v })} /></div>}
          </section>)
      })}
      <NoteBox id={noteId} busy={busy} value={d.note} onChange={(note) => onChange({ ...d, note })} title={none ? "What did you do?" : "Anything else? (optional)"} example={none ? "e.g. Called the school and agreed the new fees" : "e.g. Tested with two schools"} />
    </div>
  )
}

export const NoteBox = ({ id, value, onChange, busy, title, example }: { id: string; value: string; onChange: (v: string) => void; busy: boolean; title: string; example: string }) => (
  <section aria-label={title} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
    <div className="flex items-center gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-500"><NotebookPen className="h-5 w-5" aria-hidden /></span><p className="font-semibold text-slate-900">{title}</p></div>
    <MarkdownEditor id={id} label={title} rows={4} disabled={busy} placeholder={example} value={value} onChange={onChange} />
  </section>
)

/** The answers, to read. Nothing is drawn for a report that was sent before the questions existed. */
export const Answers = ({ r }: { r: ReportAnswers }) => (
  <div className="divide-y divide-slate-100">
    {r.codeChanged !== null && REPORT_PARTS.map((p, n) => {
      const { icon: Icon, tone, tile } = PART_LOOK[p.on], yes = r[p.on]
      return (
        <section key={p.on} aria-label={p.title} className="flex items-start gap-3 px-4 py-3.5">
          <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", yes ? tile : "bg-slate-100 text-slate-400")}><Icon className="h-4 w-4" aria-hidden /></span>
          <div className="min-w-0 flex-1"><p className="flex min-h-9 flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">{n + 1}. {p.title} <Chip tone={yes ? tone : "slate"}>{yes ? "Yes" : "No"}</Chip></p>{yes && r[p.text] && <Markdown text={r[p.text]!} />}</div>
        </section>)
    })}
    {r.note && <section aria-label="Note" className="flex items-start gap-3 px-4 py-3.5"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-500"><NotebookPen className="h-4 w-4" aria-hidden /></span><div className="min-w-0 flex-1"><p className="flex min-h-9 items-center text-sm font-semibold text-slate-900">Note</p><Markdown text={r.note} /></div></section>}
  </div>
)

// A long report must survive a closed window or a reload of the page: kept in this browser tab until it is sent.
const keyOf = (what: string) => { const u = getUserContext(); return `report-draft:${u.farmId}:${u.userId}:${what}` }
export const keptDraft = (what: string): ReportDraft | null => { try { return JSON.parse(sessionStorage.getItem(keyOf(what)) ?? "null") } catch { return null } }
export const dropDraft = (what: string) => { try { sessionStorage.removeItem(keyOf(what)) } catch { /* nothing was kept */ } }
/** Keeps what is written while `on`. */
export function useKeepDraft(what: string, d: ReportDraft, on: boolean) {
  useEffect(() => { if (on) try { sessionStorage.setItem(keyOf(what), JSON.stringify(d)) } catch { /* full: only the safety net is gone */ } }, [what, d, on])
}
