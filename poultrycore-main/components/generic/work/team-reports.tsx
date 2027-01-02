"use client"

// The final reports of the chosen day (759, 761), one by one or all together under the three headings. Only what people sent, and only
// what this login may read.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ChevronDown, FileText, Hourglass, Layers, Loader2, NotebookPen, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Markdown } from "@/components/generic/work/markdown"
import { Answers, PART_LOOK } from "@/components/generic/work/report-form"
import { ReportCarryList, ReportFacts } from "@/components/generic/work/report-facts"
import { CopyReport, ReportChips } from "@/components/generic/work/task-report"
import { Bones, Chip, Empty, Face, Panel } from "@/components/generic/work/work-ui"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { getTeamReports, type TeamReports as Data } from "@/lib/api/generic-work"
import { countText } from "@/lib/generic/report"
import { answersText, overviewOf, overviewText } from "@/lib/generic/task-report"
import { clockText, durationText, minutesOf } from "@/lib/generic/work"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

/** A name that leads to the board with that person's tasks. */
export function PersonLink({ id, name, className }: { id: number; name: string; className?: string }) {
  const { workTasks } = useGenericModules()
  return workTasks ? <Link data-person={id} href={`/generic-task-board?person=${id}`} title={`See the tasks of ${name}`} className={cn("rounded font-semibold text-slate-900 underline decoration-slate-300 underline-offset-4 outline-none transition hover:text-emerald-700 hover:decoration-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-500", className)}>{name}</Link>
    : <span className={cn("font-semibold text-slate-900", className)}>{name}</span>
}

export function TeamReports({ day, overview }: { day: string; overview: boolean }) {
  const { workOn } = useGenericModules()
  const [data, setData] = useState<Data | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState("")
  const [now, setNow] = useState(() => Date.now())
  const load = useCallback(async () => {
    if (!day) return
    setBusy(true)
    try { setData(await getTeamReports(day)); setProblem(""); setNow(Date.now()) } catch (e: any) { setData(null); setProblem(e?.message ?? "Could not load the reports.") } finally { setBusy(false) }
  }, [day])
  useEffect(() => { if (workOn) void load() }, [workOn, load])
  if (!workOn) return null
  if (!data && !problem) return <Panel icon={FileText} title="Final reports"><Bones /></Panel>
  // Switched off: reports that were sent before can still be read.
  if (data?.mode === "Off" && data.reports.length === 0) return <Panel icon={FileText} tone="slate" title="The final report is switched off" hint="The owner or an admin can switch it on in Setup, Business features." />

  const date = fmtBusinessDate(day, { weekday: "long", day: "numeric", month: "long" }), ready = data !== null && data.day === day, answered = (data?.reports ?? []).filter((r) => r.codeChanged !== null)
  return (
    <div id="team-reports">
      <Panel icon={overview ? Layers : FileText} title={overview ? "Overview of the day" : data?.team === false ? "My final report" : "Final reports"} hint={ready ? `${date}, ${data.reports.length === 1 ? "1 report" : `${data.reports.length} reports`}` : undefined}
        actions={<>{overview && ready && answered.length > 0 && <CopyReport text={() => overviewText(`Final reports of ${date}`, answered)} />}<Button variant="outline" className="rounded-xl" aria-label="Refresh the reports" onClick={load} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}<span className="sr-only sm:not-sr-only">Refresh</span></Button></>}>
        {problem && <p role="alert" className="text-sm text-rose-700">{problem}</p>}
        {ready && (
          <>
            {data.waiting.length > 0 && <p id="report-waiting" className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900"><Hourglass className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span>Worked that day, no report yet: {data.waiting.join(", ")}.</span></p>}
            {data.reports.length === 0 ? <Empty icon={FileText} title={data.team ? `No reports for ${date} yet` : `You sent no final report for ${date}`}>{data.team ? "A final report appears here as soon as somebody sends it." : "You write it on My day, with the button Final report."}</Empty>
              : overview ? <Overview reports={data.reports} /> : (
              <div className="space-y-3">
                {data.reports.map((r) => (
                  <details key={`${data.day}-${r.staffId}`} data-final-report={r.staffId} className="group overflow-hidden rounded-2xl border border-slate-200 bg-white transition hover:border-emerald-300" open={data.reports.length <= 3}>
                    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 p-3.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 group-open:bg-slate-50 [&::-webkit-details-marker]:hidden">
                      <Face name={r.name} className="h-11 w-11" />
                      <span className="min-w-0 flex-1 basis-40"><PersonLink id={r.staffId} name={r.name} className="text-base" />
                        <span className="block text-xs text-slate-500">{[r.facts.sessions.length > 0 && durationText(r.facts.sessions.reduce((n, s) => n + minutesOf(s, now), 0)), countText(r.facts.tasks), `sent ${clockText(r.sentAt, data.day)}${r.changedAt ? `, changed ${clockText(r.changedAt, data.day)}` : ""}`].filter(Boolean).join(", ")}</span></span>
                      <span className="flex flex-wrap items-center gap-1.5">{r.codeChanged !== null && <ReportChips report={r} />}</span>
                      <ChevronDown className="h-4 w-4 text-slate-500 transition group-open:rotate-180" aria-hidden />
                    </summary>
                    <div className="grid gap-0 border-t border-slate-100 lg:grid-cols-[minmax(0,1fr)_360px]">
                      <div className="min-w-0">{r.codeChanged === null && !r.note ? <p className="p-4 text-sm text-slate-500">Nothing was written. The day is on the right.</p> : <Answers r={r} />}{r.codeChanged !== null && <div className="border-t border-slate-100 px-4 py-2"><CopyReport text={() => answersText(r, `Final report, ${date}`, r.name)} /></div>}</div>
                      <aside aria-label="The day" className="min-w-0 space-y-4 border-t border-slate-100 bg-slate-50/70 p-4 lg:border-l lg:border-t-0"><p className="text-sm font-semibold text-slate-900">The day</p><ReportFacts facts={r.facts} now={now} partly={data.partly && data.team && r.facts.sessions.length === 0} /><ReportCarryList carry={r.carry} /></aside>
                    </div>
                  </details>
                ))}
              </div>
            )}
          </>
        )}
      </Panel>
    </div>
  )
}

/** Everybody's answers under the headings of the report: all code changes, all database changes, all settings. */
function Overview({ reports }: { reports: Data["reports"] }) {
  const notes = reports.filter((r) => r.note)
  const who = (r: Data["reports"][number], text: string) => <article key={r.staffId} className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4"><Face name={r.name} className="h-9 w-9 text-xs" /><div className="min-w-0 flex-1"><p className="flex min-h-9 items-center text-sm"><PersonLink id={r.staffId} name={r.name} /></p><Markdown text={text} /></div></article>
  return (
    <div id="report-overview" className="space-y-5">
      {overviewOf(reports).map((p, n) => {
        const { icon: Icon, tone, box, tile } = PART_LOOK[p.on]
        return (
          <section key={p.on} aria-label={p.title} className={cn("space-y-3 rounded-2xl border p-4", p.from.length ? box : "border-slate-200 bg-slate-50/60")}>
            <div className="flex flex-wrap items-center gap-3"><span className={cn("grid h-10 w-10 place-items-center rounded-xl", p.from.length ? tile : "bg-slate-100 text-slate-400")}><Icon className="h-5 w-5" aria-hidden /></span><h3 className="flex-1 text-base font-semibold text-slate-900">{n + 1}. {p.title}</h3><Chip tone={p.from.length ? tone : "slate"}>{p.from.length === 0 ? "None" : p.from.length === 1 ? "1 person" : `${p.from.length} people`}</Chip></div>
            {p.from.length > 0 && <div className={cn("grid gap-3", p.from.length > 1 && "xl:grid-cols-2")}>{p.from.map((r) => who(r, r[p.text]!))}</div>}
            {p.none.length > 0 && <p className="text-xs text-slate-600">No changes: {p.none.join(", ")}</p>}
          </section>)
      })}
      {notes.length > 0 && <section aria-label="Notes" className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4"><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-white text-slate-500"><NotebookPen className="h-5 w-5" aria-hidden /></span><h3 className="text-base font-semibold text-slate-900">Notes</h3></div><div className={cn("grid gap-3", notes.length > 1 && "xl:grid-cols-2")}>{notes.map((r) => who(r, r.note!))}</div></section>}
    </div>
  )
}
