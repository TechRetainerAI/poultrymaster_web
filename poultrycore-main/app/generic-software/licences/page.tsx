"use client"

// Licences (migration 736): who may use which product, until when, and on how many devices.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import { useRouter } from "next/navigation"
import { PlusCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, Loading, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed, LicenceRows, Views } from "@/components/generic/software/lifecycle-bits"
import { LicenceDialog } from "@/components/generic/software/licence-dialog"
import { getLicences, type Licence } from "@/lib/api/generic-software-lifecycle"
import { LICENCE_STAGE, type LicenceStage } from "@/lib/generic/software-lifecycle"

const ORDER: LicenceStage[] = ["EndingSoon", "Active", "Trial", "Blocked", "Ended", "NotStarted"]

export default function LicencesPage() {
  const router = useRouter()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [list, setList] = useState<Licence[] | null>(null)
  const [failed, setFailed] = useState("")
  const [view, setView] = useState<LicenceStage | "all">("all")
  const [search, setSearch] = useState("")
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)
  const load = useCallback(() => { getLicences().then((x) => { setList(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the licences")) }, [])
  useEffect(() => { load() }, [load])
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (list ?? []).filter((l) => (view === "all" || l.stage === view) && (!q || [l.number, l.key, l.customerName, l.productName, l.planName].some((x) => x?.toLowerCase().includes(q))))
  }, [list, view, search])
  const views = [{ key: "all" as const, label: "All", count: list?.length }, ...ORDER.map((s) => ({ key: s, label: LICENCE_STAGE[s].label, count: list?.filter((l) => l.stage === s).length })).filter((x) => x.count || x.key === view)]

  return (
    <SoftwareShell title="Licences" subtitle="Who may use your software, until when, and on how many devices."
      actions={rights.addClients && <Button id="lc-new" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> Make a licence</Button>}>
      {failed ? <Failed message={failed} onRetry={load} /> : !list ? <Loading /> : <>
        <div className="flex flex-wrap items-center gap-2"><Views value={view} onChange={setView} views={views} /><Input aria-label="Search" className="w-full bg-white sm:w-64" placeholder="Customer, product or key" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Card>{shown.length === 0 ? <p className="text-sm text-slate-500">{list.length === 0 ? "No licence yet. Make one for each customer and product." : "Nothing matches."}</p> : <LicenceRows list={shown} />}</Card>
      </>}
      <LicenceDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} onSaved={(id) => { setAdding(false); router.push(`/generic-software/licences/${id}`) }} />
    </SoftwareShell>
  )
}
