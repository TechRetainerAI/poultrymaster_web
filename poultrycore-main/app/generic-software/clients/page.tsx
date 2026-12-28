"use client"

// Client accounts (migration 735): the normal Generic customers, seen as a software company sees
// them: health, account manager, products used and open tickets.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { PlusCircle, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, HealthBadge, Loading, NativeSelect, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { IncompleteMark } from "@/components/generic/software/quick-add"
import { customerGaps } from "@/lib/generic/software-quick-add"
import { ClientDialog } from "@/components/generic/software/client-dialog"
import { getSoftwareClients, type SoftwareClient } from "@/lib/api/generic-software"
import { HEALTH, type HealthMark } from "@/lib/generic/software"
import { cn } from "@/lib/utils"

const MARKS: HealthMark[] = ["AtRisk", "Watch", "Good"]

export default function SoftwareClientsPage() {
  const router = useRouter()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [clients, setClients] = useState<SoftwareClient[] | null>(null)
  const [failed, setFailed] = useState("")
  const [find, setFind] = useState("")
  const [mark, setMark] = useState<HealthMark | "">("")
  const [manager, setManager] = useState("")
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)

  const load = useCallback(() => { getSoftwareClients().then((c) => { setClients(c); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the customers")) }, [])
  useEffect(() => { load() }, [load])

  const shown = useMemo(() => {
    const q = find.trim().toLowerCase()
    return (clients ?? []).filter((c) => (!mark || c.health.mark === mark) && (!manager || String(c.managerStaffId ?? "none") === manager)
      && (!q || [c.name, c.phone, c.industry, c.managerName, ...c.tags, ...c.productNames].some((x) => (x ?? "").toLowerCase().includes(q))))
      .sort((a, b) => MARKS.indexOf(a.health.mark) - MARKS.indexOf(b.health.mark) || a.name.localeCompare(b.name))
  }, [clients, find, mark, manager])

  return (
    <SoftwareShell title="Customer accounts" subtitle="Everything about each customer in one place. The ones that need attention come first."
      actions={rights.addClients && <Button id="new-client" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> Add a customer</Button>}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg border bg-white p-1" role="group" aria-label="Health">
          {(["", ...MARKS] as const).map((m) => (
            <button key={m || "all"} onClick={() => setMark(m)} aria-pressed={mark === m} className={cn("rounded-md px-3 py-1.5 text-sm", mark === m ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100")}>
              {m ? HEALTH[m].label : "All"} <span className="tabular-nums opacity-70">{(clients ?? []).filter((c) => !m || c.health.mark === m).length}</span>
            </button>
          ))}
        </div>
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="bg-white pl-8" placeholder="Find a customer, product or tag" value={find} onChange={(e) => setFind(e.target.value)} />
        </div>
        <NativeSelect className="w-auto max-w-[200px]" value={manager} onChange={setManager}>
          <option value="">Any account manager</option><option value="none">No account manager</option>
          {lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}
        </NativeSelect>
      </div>

      {failed ? <Card><p className="text-sm text-rose-700">{failed}</p><Button variant="outline" onClick={load}>Try again</Button></Card>
        : clients === null ? <Loading />
        : clients.length === 0 ? <Card title="No customers yet"><p className="text-sm text-slate-600">Add your first customer here or on the Customers page. It is the same list.</p></Card>
        : shown.length === 0 ? <p className="text-sm text-slate-500">No customer matches.</p>
        : (
          <ul className="divide-y rounded-lg border bg-white">
            {shown.map((c) => (
              <li key={c.customerId}>
                <Link href={`/generic-software/clients/${c.customerId}`} className="grid gap-x-4 gap-y-1 px-4 py-3 text-sm hover:bg-slate-50 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)_110px] md:items-center">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><span className="break-words font-medium text-slate-900">{c.name}</span><HealthBadge mark={c.health.mark} />{c.isActive && <IncompleteMark gaps={customerGaps(c)} />}{!c.isActive && <span className="text-xs text-slate-500">Not active</span>}</div>
                    <div className="text-xs text-slate-500">{[c.industry, c.companySize, ...c.tags].filter(Boolean).join(", ")}</div>
                  </div>
                  <div className="text-slate-600">{c.health.byHand ? c.health.note : c.health.reasons[0] ?? (c.productNames.length ? c.productNames.join(", ") : "No product yet")}{!c.health.byHand && c.health.reasons.length > 1 ? `, and ${c.health.reasons.length - 1} more` : ""}</div>
                  <div className="text-slate-600">{c.managerName ?? "No account manager"}</div>
                  <div className={cn("tabular-nums", c.openTickets ? "text-slate-900" : "text-slate-500")}>{c.openTickets} open ticket{c.openTickets === 1 ? "" : "s"}</div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      <ClientDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} onSaved={(id) => { setAdding(false); router.push(`/generic-software/clients/${id}`) }} />
    </SoftwareShell>
  )
}
