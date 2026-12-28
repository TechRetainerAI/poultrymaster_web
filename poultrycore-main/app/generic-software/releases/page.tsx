"use client"

// Releases: the versions of each product, planned, being tested and out (migration 737).

import { Suspense, useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { PlusCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, Loading, NativeSelect, Pill, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed, ProgressBar } from "@/components/generic/software/lifecycle-bits"
import { ReleaseDialog } from "@/components/generic/software/release-dialog"
import { getReleases, type Release } from "@/lib/api/generic-software-work"
import { RELEASE_STAGES } from "@/lib/generic/software-work"
import { fmtBusinessDate } from "@/lib/regional/business-time"

export default function ReleasesPage() { return <Suspense fallback={null}><Releases /></Suspense> }

function Releases() {
  const router = useRouter()
  const params = useSearchParams()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [list, setList] = useState<Release[] | null>(null)
  const [failed, setFailed] = useState("")
  const [product, setProduct] = useState(params.get("product") ?? "")
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)
  const load = useCallback(() => { getReleases().then((x) => { setList(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the releases")) }, [])
  useEffect(() => { load() }, [load])
  const shown = (list ?? []).filter((r) => !product || String(r.productId) === product)
  const groups = [["Coming", shown.filter((r) => r.stage === "Planned" || r.stage === "Testing")], ["Out", shown.filter((r) => r.stage === "Released" || r.stage === "Withdrawn")]] as const
  return (
    <SoftwareShell title="Releases" subtitle="Each version you give to customers: what is in it, and who has it."
      actions={rights.addWork && <Button id="new-release" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> Plan a release</Button>}>
      <NativeSelect className="w-auto" value={product} onChange={setProduct}><option value="">All products</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</NativeSelect>
      {failed ? <Failed message={failed} onRetry={load} /> : !list ? <Loading /> : shown.length === 0 ? <Card title="No releases yet"><p className="text-sm text-slate-600">Plan the next version of a product, put finished work in it, then release it. Support sees at once what was fixed.</p></Card>
        : groups.map(([title, rows]) => rows.length > 0 && (
          <Card key={title} title={title}><ul className="divide-y">{rows.map((r) => (
            <li key={r.releaseId}><Link href={`/generic-software/releases/${r.releaseId}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm hover:bg-slate-50">
              <span className="min-w-[180px] flex-1"><span className="font-medium text-violet-700">{r.productName} {r.version}</span><span className={r.late ? "block text-xs font-medium text-rose-700" : "block text-xs text-slate-500"}>{r.releaseDate ? `Out since ${fmtBusinessDate(r.releaseDate)}` : r.plannedDate ? `${r.late ? "Late, planned" : "Planned"} for ${fmtBusinessDate(r.plannedDate)}` : "No date yet"}</span></span>
              {r.items > 0 && !r.releaseDate && <span className="w-40"><ProgressBar o={{ stepsDone: r.done, stepsTotal: r.items }} /></span>}
              {r.stage === "Released" && r.clients > 0 && <span className="text-xs text-slate-600">{r.clientsOn} of {r.clients} customers have it</span>}
              {r.isCurrent && <Pill tone="bg-violet-100 text-violet-800">Current</Pill>}<Pill tone={RELEASE_STAGES[r.stage].tone}>{RELEASE_STAGES[r.stage].label}</Pill>
            </Link></li>))}</ul></Card>))}
      <ReleaseDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} productId={product} onSaved={(id) => { setAdding(false); router.push(`/generic-software/releases/${id}`) }} />
    </SoftwareShell>
  )
}
