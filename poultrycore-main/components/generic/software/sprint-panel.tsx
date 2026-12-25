"use client"

// Sprints: a few weeks of planned work with a goal, and what came out of each (migration 737).

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { CalendarDays, Loader2, Pencil, Play, PlusCircle, Save, Square, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, F, Loading, NativeSelect, Pill, PRIMARY, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed, ProgressBar } from "@/components/generic/software/lifecycle-bits"
import { closeSprint, deleteSprint, getSprints, saveSprint, startSprint, type Sprint } from "@/lib/api/generic-software-work"
import { addDaysIso, companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const LOOK = { Planned: ["Planned", "bg-slate-100 text-slate-700"], Running: ["Running", "bg-violet-100 text-violet-800"], Closed: ["Closed", "bg-emerald-100 text-emerald-800"] } as const

export function SprintPanel({ onChanged, onOpen }: { onChanged: () => void; onOpen: (id: number) => void }) {
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const [list, setList] = useState<Sprint[] | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<null | { id: number | null; name: string; goal: string; startDate: string; endDate: string }>(null)
  const [closing, setClosing] = useState<Sprint | null>(null)
  const [next, setNext] = useState("")
  const [remove, setRemove] = useState<Sprint | null>(null)
  const load = useCallback(() => getSprints().then((s) => { setList(s); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the sprints")), [])
  useEffect(() => { load() }, [load])
  const run = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await go(); toast({ title: done }); await load(); onChanged(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  if (failed) return <Failed message={failed} onRetry={load} />
  if (!list) return <Loading />
  const add = () => { const from = companyToday(); setForm({ id: null, name: `Sprint ${list.length + 1}`, goal: "", startDate: from, endDate: addDaysIso(from, 13) }) }
  return (
    <div className="space-y-3">
      {rights.addWork && <Button id="new-sprint" className={PRIMARY} onClick={add}><PlusCircle className="h-4 w-4" /> New sprint</Button>}
      {list.length === 0 && <Card title="No sprints yet"><p className="text-sm text-slate-600">A sprint is one or two weeks of planned work with a goal. Make one, put items in it, then start it.</p></Card>}
      {list.map((s) => (
        <Card key={s.sprintId} title={<span className="flex flex-wrap items-center gap-2">{s.name}<Pill tone={LOOK[s.stage][1]}>{LOOK[s.stage][0]}</Pill></span>} actions={<>
          <Button size="sm" variant="outline" onClick={() => onOpen(s.sprintId)}>See its items</Button>
          {rights.editWork && s.stage === "Planned" && <Button size="sm" className={PRIMARY} disabled={busy} onClick={() => run(() => startSprint(s.sprintId), "Sprint started")}><Play className="h-4 w-4" /> Start</Button>}
          {rights.editWork && s.stage === "Running" && <Button size="sm" className={PRIMARY} disabled={busy} onClick={() => { setNext(""); setClosing(s) }}><Square className="h-4 w-4" /> Close</Button>}
          {rights.editWork && s.stage !== "Closed" && <Button size="icon" variant="ghost" aria-label={`Change ${s.name}`} onClick={() => setForm({ id: s.sprintId, name: s.name, goal: s.goal ?? "", startDate: s.startDate.slice(0, 10), endDate: s.endDate.slice(0, 10) })}><Pencil className="h-4 w-4" /></Button>}
          {rights.deleteWork && s.stage === "Planned" && <Button size="icon" variant="ghost" aria-label={`Delete ${s.name}`} onClick={() => setRemove(s)}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
        </>}>
          {s.goal && <p className="text-sm text-slate-800">{s.goal}</p>}
          <p className="text-sm text-slate-500">{fmtBusinessDate(s.startDate)} to {fmtBusinessDate(s.endDate)}{s.stage === "Running" ? s.daysLeft < 0 ? `, ${-s.daysLeft} day${s.daysLeft === -1 ? "" : "s"} over` : s.daysLeft === 0 ? ", ends today" : `, ${s.daysLeft} day${s.daysLeft === 1 ? "" : "s"} left` : ""}</p>
          {s.result ? (
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              {([["Finished", s.result.finished], [s.result.carriedTo ? `Moved to ${s.result.carriedTo}` : "Not finished, back without a sprint", s.result.carried]] as const).map(([t, l]) => (
                <div key={t}><p className="text-xs font-medium text-slate-600">{t} ({l.length})</p><ul>{l.map((i) => <li key={i.itemId}><Link className="text-violet-700 hover:underline" href={`/generic-software/board/${i.itemId}`}>{i.number}</Link> {i.title}</li>)}</ul></div>))}
            </div>
          ) : s.items > 0 ? <div className="max-w-md"><ProgressBar o={{ stepsDone: s.done, stepsTotal: s.items }} /></div> : <p className="text-sm text-slate-500">No items in it yet.</p>}
        </Card>))}

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={CalendarDays} color="purple">{form?.id ? "Change the sprint" : "New sprint"}</FormDialogTitle><DialogDescription>One or two weeks works best.</DialogDescription></DialogHeader>
          {form && <div className="grid grid-cols-2 gap-3">
            <F label="Name" className="col-span-2"><Input id="sp-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></F>
            <F label="Goal" className="col-span-2"><Input id="sp-goal" placeholder="e.g. Fees module ready for testing" value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} /></F>
            <F label="From"><Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></F>
            <F label="To"><Input type="date" min={form.startDate} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></F>
          </div>}
          <FormDialogFooter onCancel={() => setForm(null)} cancelDisabled={busy}><Button id="sp-save" className={PRIMARY} disabled={busy || !form?.name.trim()} onClick={async () => { if (form && await run(() => saveSprint(form.id, form), "Sprint saved")) setForm(null) }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!closing} onOpenChange={(o) => !o && setClosing(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={Square} color="purple">Close {closing?.name}</FormDialogTitle><DialogDescription>{closing ? `${closing.done} of ${closing.items} items are done.` : ""} What is not done can move to another sprint.</DialogDescription></DialogHeader>
          <F label="Move what is not done to"><NativeSelect id="sp-next" value={next} onChange={setNext}><option value="">No sprint</option>{list.filter((s) => s.stage !== "Closed" && s.sprintId !== closing?.sprintId).map((s) => <option key={s.sprintId} value={s.sprintId}>{s.name}</option>)}</NativeSelect></F>
          <FormDialogFooter onCancel={() => setClosing(null)} cancelDisabled={busy}><Button id="sp-close" className={PRIMARY} disabled={busy} onClick={async () => { if (closing && await run(() => closeSprint(closing.sprintId, next ? Number(next) : null), "Sprint closed")) setClosing(null) }}>Close the sprint</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDeleteDialog open={!!remove} onOpenChange={(o) => !o && setRemove(null)} itemLabel={remove?.name} onConfirm={async () => { if (remove) { await deleteSprint(remove.sprintId); await load(); onChanged() } }} />
    </div>
  )
}
