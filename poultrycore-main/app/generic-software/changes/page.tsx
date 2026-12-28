"use client"

// Change requests: extra work a client pays for, from the first idea to the bill, and the hours that
// were worked for a client but not charged yet (migration 737).

import { useCallback, useEffect, useMemo, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import { useRouter } from "next/navigation"
import { PlusCircle, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Card, Loading, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed, Views } from "@/components/generic/software/lifecycle-bits"
import { ChangeDialog, type ChangeStart } from "@/components/generic/software/change-dialog"
import { ChangeRows, useWorkLookups } from "@/components/generic/software/work-bits"
import { getChanges, getUnbilledHours, type ChangeRequest, type TimeEntry, type UnbilledHours } from "@/lib/api/generic-software-work"
import { hoursText, type ChangeStage } from "@/lib/generic/software-work"
import { fmtBusinessDate } from "@/lib/regional/business-time"

type View = "open" | "bill" | "done" | "hours"
const IN: Record<Exclude<View, "hours">, ChangeStage[]> = { open: ["New", "Estimated", "Sent", "Approved", "InProgress"], bill: ["Delivered"], done: ["Billed", "Declined"] }

export default function ChangesPage() {
  const router = useRouter()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const { work } = useWorkLookups()
  const [list, setList] = useState<ChangeRequest[] | null>(null)
  const [un, setUn] = useState<UnbilledHours | null>(null)
  const [failed, setFailed] = useState("")
  const [view, setView] = useState<View>("open")
  const [find, setFind] = useState("")
  const [form, setForm] = useState<ChangeStart | null>(null)
  useKeptState("page:form", form, setForm)
  const [off, setOff] = useState<number[]>([])
  const load = useCallback(() => { Promise.all([getChanges(), getUnbilledHours()]).then(([a, b]) => { setList(a); setUn(b); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the change requests")) }, [])
  useEffect(() => { load() }, [load])
  const q = find.trim().toLowerCase()
  const found = (list ?? []).filter((c) => !q || [c.number, c.title, c.customerName, c.productName].some((x) => (x ?? "").toLowerCase().includes(q)))
  const inView = (v: Exclude<View, "hours">) => found.filter((c) => IN[v].includes(c.stage))
  const clients = useMemo(() => {
    const m = new Map<number, { id: number; name: string; hours: TimeEntry[] }>()
    for (const h of un?.hours ?? []) if (h.customerId != null) { const g = m.get(h.customerId) ?? { id: h.customerId, name: h.customerName ?? "", hours: [] }; g.hours.push(h); m.set(h.customerId, g) }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [un])
  return (
    <SoftwareShell title="Change requests" subtitle="Extra work a customer asked for: the price, their yes, the work and the bill."
      actions={rights.addClients && <Button id="new-change" className={PRIMARY} onClick={() => setForm({ rate: un?.usualRate })}><PlusCircle className="h-4 w-4" /> New change request</Button>}>
      <div className="flex flex-wrap items-center gap-2">
        <Views value={view} onChange={setView} views={[{ key: "open", label: "Open", count: inView("open").length }, { key: "bill", label: "To bill", count: inView("bill").length }, { key: "done", label: "Billed or declined", count: inView("done").length }, { key: "hours", label: "Hours not charged", count: clients.length }]} />
        {view !== "hours" && <div className="relative min-w-[200px] flex-1"><Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" /><Input className="bg-white pl-8" placeholder="Find a request or customer" value={find} onChange={(e) => setFind(e.target.value)} /></div>}
      </div>
      {failed ? <Failed message={failed} onRetry={load} /> : !list || !un ? <Loading /> : view === "hours" ? (
        clients.length === 0 ? <Card><p className="text-sm text-slate-600">Every hour a customer should pay for is already on a change request.</p></Card> : clients.map((g) => {
          const on = g.hours.filter((h) => !off.includes(h.timeId)), minutes = on.reduce((a, h) => a + h.minutes, 0)
          return <Card key={g.id} title={`${g.name}: ${hoursText(g.hours.reduce((a, h) => a + h.minutes, 0))}`} actions={rights.addClients && <Button size="sm" className={PRIMARY} disabled={on.length === 0} onClick={() => setForm({ customerId: g.id, title: "Hours worked", timeIds: on.map((h) => h.timeId), minutes, rate: un.usualRate, wants: on.map((h) => `${fmtBusinessDate(h.date)}: ${h.note || h.ticketNumber || h.itemNumber || h.projectName || "work"} (${hoursText(h.minutes)})`).join("\n") })}>Charge {hoursText(minutes)}</Button>}>
            <ul className="divide-y text-sm">{g.hours.map((h) => <li key={h.timeId}><label className="flex items-start gap-2 py-1.5"><Checkbox className="mt-0.5" checked={!off.includes(h.timeId)} onCheckedChange={(v) => setOff(v ? off.filter((x) => x !== h.timeId) : [...off, h.timeId])} /><span className="min-w-0 flex-1 text-slate-800">{h.note || h.ticketNumber || h.itemNumber || h.projectName || "Work"}<span className="block text-xs text-slate-500">{fmtBusinessDate(h.date)}, {h.staffName}{h.approved ? "" : ", week not approved yet"}</span></span><span className="tabular-nums">{hoursText(h.minutes)}</span></label></li>)}</ul></Card>
        })
      ) : list.length === 0 ? <Card title="No change requests yet"><p className="text-sm text-slate-600">When a customer asks for something that is not part of their plan, write it here with a price. Nothing is billed until they say yes and it is delivered.</p></Card>
        : <Card><ChangeRows list={inView(view)} empty={q ? "Nothing matches." : "Nothing here."} /></Card>}
      <ChangeDialog open={!!form} onClose={() => setForm(null)} start={form ?? undefined} lookups={lookups} work={work} onSaved={(id) => { setForm(null); router.push(`/generic-software/changes/${id}`) }} />
    </SoftwareShell>
  )
}
