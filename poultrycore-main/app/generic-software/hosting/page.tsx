"use client"

// Hosting and domains (migration 739): servers, domains, certificates and tools, when they renew, what
// they cost a month and whether the backups were checked.

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Banknote, PlusCircle, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, Loading, NativeSelect, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed, Views } from "@/components/generic/software/lifecycle-bits"
import { HostingDialog } from "@/components/generic/software/hosting-dialog"
import { PayHostingDialog } from "@/components/generic/software/pay-hosting-dialog"
import { HostingRows } from "@/components/generic/software/running-bits"
import { getHostingList, type Hosting } from "@/lib/api/generic-software-running"
import { HOSTING_KINDS } from "@/lib/generic/software-running"
import { fmtMoney } from "@/lib/currency"

type View = "now" | "renew" | "backup" | "ended"
const inView: Record<View, (h: Hosting) => boolean> = {
  now: (h) => !h.endedOn, renew: (h) => h.state === "Late" || h.state === "Soon", backup: (h) => ["Late", "Failed", "Never"].includes(h.backupState), ended: (h) => !!h.endedOn,
}

export default function HostingPage() {
  const router = useRouter()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [list, setList] = useState<Hosting[] | null>(null)
  const [failed, setFailed] = useState("")
  const [view, setView] = useState<View>("now")
  const [kind, setKind] = useState("")
  const [find, setFind] = useState("")
  const [adding, setAdding] = useState(false)
  const [paying, setPaying] = useState<number | null>(null)
  const load = useCallback(() => getHostingList().then((x) => { setList(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the list")), [])
  useEffect(() => { load() }, [load])
  const words = find.trim().toLowerCase()
  const shown = (list ?? []).filter((h) => inView[view](h) && (!kind || h.kind === kind) && (!words || [h.name, h.provider, h.productName, h.customerName].some((x) => x?.toLowerCase().includes(words))))
  // Prices in other money cannot be added up, so they are named instead.
  const live = (list ?? []).filter(inView.now), monthly = live.filter((h) => !h.currency).reduce((s, h) => s + (h.perMonth ?? 0), 0)
  const other = Object.entries(live.reduce<Record<string, number>>((m, h) => { if (h.currency && h.perMonth) m[h.currency] = (m[h.currency] ?? 0) + h.perMonth; return m }, {}))
  return (
    <SoftwareShell title="Hosting and domains" subtitle="What keeps your software running, and when each one renews."
      actions={rights.spend && <Button id="new-hosting" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> Add a service</Button>}>
      {failed ? <Failed message={failed} onRetry={load} /> : !list ? <Loading /> : list.length === 0 ? <Card title="Nothing here yet"><p className="text-sm text-slate-600">Add your servers, domains, certificates and tools. You are warned before each one renews, and every payment you record becomes an expense.</p></Card> : <>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-slate-700"><span>About <b className="tabular-nums">{fmtMoney(monthly)}</b> a month{other.length > 0 && `, and ${other.map(([c, n]) => `${c} ${n.toFixed(2)}`).join(", ")}`}</span></div>
        <Views value={view} onChange={setView} views={[{ key: "now", label: "In use", count: list.filter(inView.now).length }, { key: "renew", label: "To renew", count: list.filter(inView.renew).length }, { key: "backup", label: "Backups to check", count: list.filter(inView.backup).length }, { key: "ended", label: "Not used any more", count: list.filter(inView.ended).length }]} />
        <Card>
          <div className="grid gap-2 sm:grid-cols-[1fr_220px]"><div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input aria-label="Find" className="pl-8" placeholder="Find by name, provider, product or customer" value={find} onChange={(e) => setFind(e.target.value)} /></div>
            <NativeSelect id="ho-filter" value={kind} onChange={setKind}><option value="">Every kind</option>{HOSTING_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></div>
          <HostingRows list={shown} empty="Nothing matches." end={(h) => rights.spend && !h.endedOn && <Button size="sm" variant="outline" title={`Record a payment for ${h.name}`} onClick={() => setPaying(h.hostingId)}><Banknote className="h-4 w-4" /> Pay</Button>} />
        </Card>
      </>}
      <HostingDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} onSaved={(id) => { setAdding(false); router.push(`/generic-software/hosting/${id}`) }} />
      <PayHostingDialog hostingId={paying} onClose={() => setPaying(null)} onPaid={() => { setPaying(null); load() }} />
    </SoftwareShell>
  )
}
