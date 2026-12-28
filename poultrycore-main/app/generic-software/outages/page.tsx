"use client"

// The outage log (migration 739): what is down now, and everything of the last year.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { PlusCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, Loading, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed } from "@/components/generic/software/lifecycle-bits"
import { OutageDialog } from "@/components/generic/software/outage-dialog"
import { OutageRows } from "@/components/generic/software/running-bits"
import { getOutages, type Outage } from "@/lib/api/generic-software-running"

export default function OutagesPage() {
  const router = useRouter()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [list, setList] = useState<Outage[] | null>(null)
  const [failed, setFailed] = useState("")
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)
  const load = useCallback(() => getOutages().then((x) => { setList(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the outages")), [])
  useEffect(() => { load() }, [load])
  const now = list?.filter((o) => o.stage !== "Solved") ?? [], past = list?.filter((o) => o.stage === "Solved") ?? []
  return (
    <SoftwareShell title="Outages" subtitle="When something your customers use was down, why, and how it was fixed."
      actions={<><Button variant="outline" asChild><Link href="/generic-software/reports?show=uptime">Uptime</Link></Button>{rights.addClients && <Button id="new-outage" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> Write down an outage</Button>}</>}>
      {failed ? <Failed message={failed} onRetry={load} /> : !list ? <Loading /> : <>
        <Card title={now.length ? `Now (${now.length})` : "Now"}><OutageRows list={now} empty="Everything is working." /></Card>
        <Card title="Solved in the last year"><OutageRows list={past} empty="No outages in the last year." /></Card>
      </>}
      <OutageDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} onSaved={(id) => { setAdding(false); router.push(`/generic-software/outages/${id}`) }} />
    </SoftwareShell>
  )
}
