"use client"

// Software settings (migration 735): ticket numbers, working hours, how fast tickets are answered,
// the lists used in the forms, and when a client is marked Watch or At risk. Saved by the owner / an admin.

import { useCallback, useEffect, useState } from "react"
import { Loader2, Plus, Save, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, F, Loading, PRIMARY, SoftwareShell } from "@/components/generic/software/software-shell"
import { TargetsEditor } from "@/components/generic/software/targets-editor"
import { getSoftwareSettings, saveSoftwareSettings, type SoftwareSettings } from "@/lib/api/generic-software"
import { getSoftwareNumbers, saveSoftwareNumbers, type SoftwareNumbers } from "@/lib/api/generic-software-lifecycle"
import { WEEKDAYS } from "@/lib/generic/software"
import { cn } from "@/lib/utils"

export default function SoftwareSettingsPage() {
  const { toast } = useToast()
  const [s, setS] = useState<SoftwareSettings | null>(null)
  const [numbers, setNumbers] = useState<SoftwareNumbers | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { Promise.all([getSoftwareSettings(), getSoftwareNumbers()]).then(([x, n]) => { setS(x); setNumbers(n); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the settings")) }, [])
  useEffect(() => { load() }, [load])

  if (failed) return <SoftwareShell title="Software settings"><Card><p className="text-sm text-rose-700">{failed}</p><Button variant="outline" onClick={load}>Try again</Button></Card></SoftwareShell>
  if (!s) return <SoftwareShell title="Software settings"><Loading /></SoftwareShell>

  const days = (k: "warnDays" | "overdueWatchDays" | "overdueRiskDays" | "noContactDays") => ({
    type: "number", min: "0", value: s[k], onChange: (e: { target: { value: string } }) => setS({ ...s, [k]: Math.max(0, Math.round(Number(e.target.value)) || 0) }),
  })
  const save = async () => {
    setBusy(true)
    try {
      const { saved: _saved, ...rest } = s
      await saveSoftwareSettings(rest)
      if (numbers) await saveSoftwareNumbers(numbers)
      toast({ title: "Settings saved" })
      load()
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <SoftwareShell title="Software settings" settings={s} subtitle="How your support desk works."
      actions={<Button id="ss-save" className={PRIMARY} disabled={busy} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>}>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Working hours">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Working days">
            {WEEKDAYS.map(([n, l]) => {
              const on = s.workDays.includes(n)
              return <button key={n} aria-pressed={on} onClick={() => setS({ ...s, workDays: on ? s.workDays.filter((x) => x !== n) : [...s.workDays, n].sort() })}
                className={cn("rounded-md border px-3 py-1.5 text-sm", on ? "border-violet-600 bg-violet-600 text-white" : "bg-white text-slate-600")}>{l}</button>
            })}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <F label="Open"><Input type="time" value={s.workStart} onChange={(e) => setS({ ...s, workStart: e.target.value })} /></F>
            <F label="Close"><Input type="time" value={s.workEnd} onChange={(e) => setS({ ...s, workEnd: e.target.value })} /></F>
          </div>
          <F label="Ticket numbers start with" hint={`${s.ticketPrefix || "TK"} gives ${s.ticketPrefix || "TK"}-0001, ${s.ticketPrefix || "TK"}-0002`}><Input maxLength={8} value={s.ticketPrefix} onChange={(e) => setS({ ...s, ticketPrefix: e.target.value.toUpperCase() })} /></F>
        </Card>

        {numbers && <Card title="Numbers start with">
          <p className="text-sm text-slate-600">New ones use the new letters. Old numbers do not change.</p>
          <div className="grid grid-cols-3 gap-3">
            {([["agreement", "Agreements"], ["onboarding", "Onboarding"], ["licence", "Licences"]] as const).map(([k, l]) => <F key={k} label={l}><Input id={`nm-${k}`} maxLength={8} value={numbers[k]} onChange={(e) => setNumbers({ ...numbers, [k]: e.target.value.toUpperCase() })} /></F>)}
          </div>
        </Card>}

        <Card title="How fast you answer">
          <p className="text-sm text-slate-600">Counted in working hours, and stopped while you wait for the customer. Write 0 for no target. A plan can have its own times: set them on the product’s page. New times count for new tickets.</p>
          <TargetsEditor value={s.targets} onChange={(targets) => setS({ ...s, targets })} />
        </Card>

        <Card title="When a customer needs attention">
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Watch: bill late by (days)"><Input {...days("overdueWatchDays")} /></F>
            <F label="At risk: bill late by (days)"><Input {...days("overdueRiskDays")} /></F>
            <F label="Watch: no contact for (days)" hint="0 = do not check"><Input {...days("noContactDays")} /></F>
            <F label="Watch: subscription, licence or agreement ends within (days)"><Input {...days("warnDays")} /></F>
          </div>
          <p className="text-xs text-slate-500">Urgent tickets, late tickets and low ratings also turn the mark to Watch. Two late tickets, or no subscription any more, turn it to At risk.</p>
        </Card>

        <div className="space-y-4">
          <WordList title="Ticket types" value={s.ticketTypes} onChange={(ticketTypes) => setS({ ...s, ticketTypes })} />
          <WordList title="Industries" value={s.industries} onChange={(industries) => setS({ ...s, industries })} />
          <WordList title="How customers find you" value={s.leadSources} onChange={(leadSources) => setS({ ...s, leadSources })} />
        </div>
      </div>
    </SoftwareShell>
  )
}

function WordList({ title, value, onChange }: { title: string; value: string[]; onChange: (v: string[]) => void }) {
  const [word, setWord] = useState("")
  const add = () => {
    const w = word.trim()
    if (w && !value.some((x) => x.toLowerCase() === w.toLowerCase())) onChange([...value, w])
    setWord("")
  }
  return (
    <Card title={title}>
      <ul className="flex flex-wrap gap-1.5">
        {value.map((x) => <li key={x} className="inline-flex items-center gap-1 rounded-md border bg-slate-50 py-1 pl-2 pr-1 text-sm">{x}<button title={`Remove ${x}`} aria-label={`Remove ${x}`} className="rounded p-1 text-slate-500 hover:bg-slate-200" onClick={() => onChange(value.filter((y) => y !== x))}><X className="h-3.5 w-3.5" /></button></li>)}
      </ul>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add() }}><Input aria-label={`Add to ${title}`} maxLength={60} value={word} placeholder="Add one" onChange={(e) => setWord(e.target.value)} /><Button type="submit" variant="outline" disabled={!word.trim()}><Plus className="h-4 w-4" /> Add</Button></form>
    </Card>
  )
}
