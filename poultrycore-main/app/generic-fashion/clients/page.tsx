"use client"

// Fashion -> Clients & measurements (migration 693): every client with their latest measurements,
// orders in progress and balance. Open one to see every set ever taken (nothing is overwritten),
// take a new set, or start an order for them.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Loader2, PlusCircle, Ruler, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, DEFAULT_FASHION_SETTINGS, FashionShell, useFashionSettings } from "@/components/generic/fashion/fashion-shell"
import { MeasureDialog } from "@/components/generic/fashion/measure-dialog"
import { getFashionClients, getMeasurements, type FashionClient, type Measurement } from "@/lib/api/generic-fashion"
import { fmtMoney } from "@/lib/currency"
import { cn } from "@/lib/utils"

export default function FashionClientsPage() {
  const { toast } = useToast()
  const settings = useFashionSettings() ?? DEFAULT_FASHION_SETTINGS
  const [clients, setClients] = useState<FashionClient[] | null>(null)
  const [find, setFind] = useState("")
  const [sel, setSel] = useState<FashionClient | null>(null)
  const [history, setHistory] = useState<Measurement[]>([])
  const [measure, setMeasure] = useState(false)

  const load = useCallback(() => {
    getFashionClients().then((c) => { setClients(c); setSel((s) => (s ? c.find((x) => x.customerId === s.customerId) ?? null : s)) })
      .catch((e) => { setClients([]); toast({ title: "Could not load the clients", description: e?.message, variant: "destructive" }) })
  }, [toast])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    setHistory([])
    if (sel) getMeasurements(sel.customerId).then(setHistory).catch(() => undefined)
  }, [sel])

  const shown = useMemo(() => {
    const t = find.trim().toLowerCase()
    return (clients ?? []).filter((c) => !t || [c.name, c.phone].some((x) => (x ?? "").toLowerCase().includes(t)))
  }, [clients, find])

  // Every measurement name used in the history, in the order of the settings list.
  const fields = useMemo(() => {
    const all = new Set<string>()
    history.forEach((m) => Object.keys(m.measures).forEach((k) => all.add(k)))
    return [...settings.measureFields.filter((f) => all.has(f)), ...[...all].filter((k) => !settings.measureFields.includes(k))]
  }, [history, settings.measureFields])

  return (
    <FashionShell title="Clients & measurements" subtitle="Measurements are kept with their date: a re-measure never wipes the old ones.">
      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <Card>
          <div className="relative">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
            <Input className="pl-8" placeholder="Find a client…" value={find} onChange={(e) => setFind(e.target.value)} />
          </div>
          {clients === null ? <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div> : (
            <ul className="max-h-[65vh] overflow-y-auto divide-y">
              {shown.map((c) => (
                <li key={c.customerId}>
                  <button onClick={() => setSel(c)} className={cn("w-full px-2 py-2 text-left text-sm hover:bg-slate-50", sel?.customerId === c.customerId && "bg-violet-50")}>
                    <div className="flex items-center gap-2">
                      <span className="flex-1 font-medium text-slate-900 truncate">{c.name}</span>
                      {c.openOrders > 0 && <span className="rounded-full bg-violet-100 px-1.5 text-[11px] text-violet-800">{c.openOrders} in work</span>}
                    </div>
                    <div className="flex gap-2 text-xs text-slate-500">
                      <span>{c.phone ?? ""}</span>
                      <span className="ml-auto">{c.latest ? `Measured ${c.latest.takenOn}` : "Not measured"}</span>
                    </div>
                  </button>
                </li>
              ))}
              {shown.length === 0 && <li className="py-3 text-sm text-slate-400">No clients. They are added on a new order or on the Customers page.</li>}
            </ul>
          )}
        </Card>

        {sel ? (
          <Card title={sel.name} actions={<>
            <Button size="sm" variant="outline" onClick={() => setMeasure(true)}><Ruler className="h-4 w-4" /> {history.length ? "Re-measure" : "Take measurements"}</Button>
            <Link href={`/generic-fashion/new?customer=${sel.customerId}`}><Button size="sm" className="bg-violet-600 hover:bg-violet-700"><PlusCircle className="h-4 w-4" /> New order</Button></Link>
          </>}>
            <div className="flex flex-wrap gap-4 text-sm text-slate-600">
              {sel.phone && <a className="text-violet-700" href={`tel:${sel.phone}`}>{sel.phone}</a>}
              <span>{sel.balance > 0 ? `Owes ${fmtMoney(sel.balance)}` : sel.balance < 0 ? `Credit ${fmtMoney(-sel.balance)}` : "Nothing owed"}</span>
            </div>
            {history.length === 0 ? <p className="text-sm text-slate-500">No measurements yet.</p> : (
              <div className="overflow-x-auto">
                <table className="text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500">
                      <th className="py-1 pr-4">Measurement</th>
                      {history.map((m, i) => <th key={m.measurementId} className="pr-4 text-right whitespace-nowrap">{m.takenOn}{i === 0 ? " (latest)" : ""}{m.title ? <div className="font-normal">{m.title}</div> : null}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {fields.map((f) => (
                      <tr key={f} className="border-t">
                        <td className="py-1 pr-4 text-slate-600">{f}</td>
                        {history.map((m, i) => {
                          const v = m.measures[f]
                          const prev = history[i + 1]?.measures[f]
                          return <td key={m.measurementId} className={cn("pr-4 text-right tabular-nums", prev != null && v != null && prev !== v && "font-semibold text-violet-700")}>{v ?? "—"}</td>
                        })}
                      </tr>
                    ))}
                    <tr className="border-t text-xs text-slate-400"><td className="py-1">Unit · by</td>{history.map((m) => <td key={m.measurementId} className="pr-4 text-right">{m.unit} · {m.takenBy ?? ""}</td>)}</tr>
                  </tbody>
                </table>
                <p className="mt-1 text-xs text-slate-400">Figures in purple changed since the set before.</p>
              </div>
            )}
          </Card>
        ) : <Card><p className="text-sm text-slate-500">Choose a client to see their measurements.</p></Card>}
      </div>

      <MeasureDialog open={measure} customerId={sel?.customerId ?? null} customerName={sel?.name} latest={history[0] ?? null}
        settings={settings} onClose={() => setMeasure(false)}
        onSaved={() => { setMeasure(false); load(); if (sel) getMeasurements(sel.customerId).then(setHistory).catch(() => undefined) }} />
    </FashionShell>
  )
}
