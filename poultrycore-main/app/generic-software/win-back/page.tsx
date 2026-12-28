"use client"

// Win-back list (migration 738): clients who left, why, and when to call them again.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Pencil, Phone, Target, Undo2, UserMinus, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import { Card, Loading, Pill, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed, Views } from "@/components/generic/software/lifecycle-bits"
import { useSalesLookups } from "@/components/generic/software/sales-bits"
import { LeadDialog } from "@/components/generic/software/lead-dialog"
import { LeaverDialog } from "@/components/generic/software/leaver-dialog"
import { getLeavers, saveLeaver, type Leaver } from "@/lib/api/generic-software-sales"
import { wordFor } from "@/lib/generic/software"
import { LEFT_REASONS } from "@/lib/generic/software-sales"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"

export default function WinBackPage() {
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const { sales } = useSalesLookups()
  const [list, setList] = useState<Leaver[] | null>(null)
  const [failed, setFailed] = useState("")
  const [show, setShow] = useState<Leaver["outcome"]>("Left")
  const [edit, setEdit] = useState<null | { l: Leaver | null }>(null)
  const [lead, setLead] = useState<Leaver | null>(null)
  useKeptState("page:lead", lead, setLead)
  const load = useCallback(() => { getLeavers().then((x) => { setList(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the list")) }, [])
  useEffect(() => { load() }, [load])
  const today = companyToday()
  const mark = async (l: Leaver, outcome: Leaver["outcome"], done: string) => {
    try { await saveLeaver(l.leaverId, { ...l, outcome }); toast({ title: done }) } catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }) }
    load()
  }
  const shown = (list ?? []).filter((l) => l.outcome === show), count = (o: Leaver["outcome"]) => (list ?? []).filter((l) => l.outcome === o).length
  return (
    <SoftwareShell title="Win-back" subtitle="Customers who left, why, and when to call them again."
      actions={rights.addClients && <Button id="new-leaver" className={PRIMARY} onClick={() => setEdit({ l: null })}><UserMinus className="h-4 w-4" /> A customer left</Button>}>
      <Views value={show} onChange={setShow} views={[{ key: "Left", label: "To win back", count: count("Left") }, { key: "CameBack", label: "Came back", count: count("CameBack") }, { key: "Closed", label: "Given up", count: count("Closed") }]} />
      {failed ? <Failed message={failed} onRetry={load} /> : list === null ? <Loading /> : <Card>
        {shown.length === 0 ? <p className="text-sm text-slate-600">{show === "Left" ? "Nobody on the list. When a customer leaves, add them here with the reason and a day to call again." : "Nobody here."}</p> : <ul className="divide-y text-sm">
          {shown.map((l) => (
            <li key={l.leaverId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <div className="min-w-[200px] flex-1"><Link className="font-medium text-violet-700 hover:underline" href={`/generic-software/clients/${l.customerId}`}>{l.name}</Link>
                <p className="break-words text-xs text-slate-600">Left {fmtBusinessDate(l.leftOn)}: {wordFor(LEFT_REASONS, l.reason)}{l.note ? `. ${l.note}` : ""}</p>
                {l.phone && <a className="inline-flex items-center gap-1 text-xs text-violet-700" href={`tel:${l.phone}`}><Phone className="h-3 w-3" /> {l.phone}</a>}</div>
              {l.outcome === "Left" && <Pill tone={l.callOn && l.callOn < today ? "bg-rose-100 text-rose-800" : l.callOn === today ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"}>{!l.callOn ? "No day to call" : l.callOn === today ? "Call today" : l.callOn < today ? `Call was due ${fmtBusinessDate(l.callOn)}` : `Call ${fmtBusinessDate(l.callOn)}`}</Pill>}
              {l.outcome === "Left" && (l.openLeadId ? <Link className="text-violet-700 hover:underline" href={`/generic-software/leads/${l.openLeadId}`}>Open the lead</Link>
                : rights.addClients && <Button size="sm" variant="outline" onClick={() => setLead(l)}><Target className="h-4 w-4" /> Make it a lead</Button>)}
              {rights.editClients && (l.outcome === "Left" ? <>
                <Button size="sm" variant="ghost" onClick={() => setEdit({ l })}><Pencil className="h-4 w-4" /> Change</Button>
                <Button size="sm" variant="ghost" onClick={() => mark(l, "Closed", "Taken off the list")}><XCircle className="h-4 w-4 text-rose-600" /> Give up</Button>
              </> : l.outcome === "Closed" && <Button size="sm" variant="ghost" onClick={() => mark(l, "Left", "Back on the list")}><Undo2 className="h-4 w-4" /> Put back on the list</Button>)}
            </li>))}</ul>}
      </Card>}
      <LeaverDialog open={!!edit} leaver={edit?.l} lookups={lookups} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />
      <LeadDialog open={!!lead} start={lead && { customerId: lead.customerId, company: lead.name, phone: lead.phone }} lookups={lookups} sales={sales} onClose={() => setLead(null)} onSaved={(id) => { setLead(null); router.push(`/generic-software/leads/${id}`) }} />
    </SoftwareShell>
  )
}
