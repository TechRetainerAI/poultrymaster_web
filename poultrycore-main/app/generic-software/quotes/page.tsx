"use client"

// Quotes (migration 738): what you offered, to whom, and what became of it.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import { useRouter } from "next/navigation"
import { PlusCircle, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, Loading, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed, Views } from "@/components/generic/software/lifecycle-bits"
import { QuoteRows, useSalesLookups } from "@/components/generic/software/sales-bits"
import { QuoteDialog } from "@/components/generic/software/quote-dialog"
import { getQuotes, type Quote } from "@/lib/api/generic-software-sales"
import { QUOTE_STAGES, type QuoteStage } from "@/lib/generic/software-sales"

const SHOWN: QuoteStage[] = ["Draft", "Sent", "Expired", "Accepted", "Declined"]

export default function QuotesPage() {
  const router = useRouter()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const { sales } = useSalesLookups()
  const [quotes, setQuotes] = useState<Quote[] | null>(null)
  const [failed, setFailed] = useState("")
  const [show, setShow] = useState<QuoteStage | "all">("all")
  const [find, setFind] = useState("")
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)
  const load = useCallback(() => { getQuotes().then((x) => { setQuotes(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the quotes")) }, [])
  useEffect(() => { load() }, [load])
  const t = find.trim().toLowerCase()
  const found = (quotes ?? []).filter((q) => !t || [q.number, q.title, q.for, q.productName].some((x) => x?.toLowerCase().includes(t)))
  return (
    <SoftwareShell title="Quotes" subtitle="What you offered, and what they said."
      actions={rights.addClients && <Button id="new-quote" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> New quote</Button>}>
      <Views value={show} onChange={setShow} views={[{ key: "all", label: "All", count: found.length }, ...SHOWN.map((s) => ({ key: s, label: QUOTE_STAGES[s].label, count: found.filter((q) => q.stage === s).length }))]} />
      <div className="relative max-w-md"><Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" /><Input aria-label="Find a quote" className="bg-white pl-8" placeholder="Find a quote" value={find} onChange={(e) => setFind(e.target.value)} /></div>
      {failed ? <Failed message={failed} onRetry={load} /> : quotes === null ? <Loading /> : quotes.length === 0
        ? <Card title="No quotes yet"><p className="text-sm text-slate-600">Write a quote for a lead or a customer: the plan, the set-up fee, training and anything else, then print it.</p></Card>
        : <Card><QuoteRows list={found.filter((q) => show === "all" || q.stage === show)} empty="Nothing here." /></Card>}
      <QuoteDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} sales={sales} onSaved={(id) => { setAdding(false); router.push(`/generic-software/quotes/${id}`) }} />
    </SoftwareShell>
  )
}
