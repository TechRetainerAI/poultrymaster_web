"use client"

// Car dealership -> Connect older cars (Phase 4, Part 22). Cars recorded before Phase 4 have their own
// one-car product and cost ledger. Connecting one makes it a serial unit (VIN) of its model product,
// keeping its existing purchase, cost layer and history: nothing is merged, re-posted or re-priced, and
// cash, balances and Profit & Loss do not change. The owner (or an admin) connects each car, after a
// preview of exactly what will change. A car that cannot be matched safely says why; fix that first.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CheckCircle2, Link2, Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { CarShell, StatusBadge } from "@/components/generic/cars/car-shell"
import { connectLegacyCar, getLegacyCars, reconcileCars, type CarReconcile, type LegacyCar } from "@/lib/api/generic-car-dealer"
import type { CarStatus } from "@/lib/api/generic-cars"

export default function ConnectOldCarsPage() {
  const { toast } = useToast()
  const [list, setList] = useState<LegacyCar[]>([])
  const [rec, setRec] = useState<CarReconcile | null>(null)
  const [loading, setLoading] = useState(true)
  const [preview, setPreview] = useState<{ car: LegacyCar; result: Record<string, any> } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try { const [l, r] = await Promise.all([getLegacyCars(), reconcileCars().catch(() => null)]); setList(l); setRec(r) }
    catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  async function showPreview(car: LegacyCar) {
    setBusy(true)
    try { setPreview({ car, result: await connectLegacyCar(car.vehicleId, true) as Record<string, any> }) }
    catch (e: any) { toast({ title: "Cannot connect this car", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  async function connect() {
    if (!preview) return
    setBusy(true)
    try { await connectLegacyCar(preview.car.vehicleId, false); toast({ title: `${preview.car.stockNumber} connected` }); setPreview(null); await load() }
    catch (e: any) { toast({ title: "Could not connect", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <CarShell title="Connect older cars" subtitle="Cars recorded before the dealership moved onto Generic stock">
      <p className="max-w-3xl text-sm text-slate-600">
        Connecting a car keeps its purchase, cost and history exactly as they are; it only links the car to its model as a
        tracked VIN, so it shows in stock reports, sells from the Car Sales Counter and takes vehicle costs. Nothing is re-posted.
      </p>

      {rec && (
        <div className={`rounded-lg border px-4 py-3 text-sm ${rec.issues.length ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
          {rec.issues.length === 0 ? <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4" /> Dealership records reconcile with Generic stock: no issues.</span> : (<>
            <b>{rec.issues.length} thing{rec.issues.length > 1 ? "s" : ""} to check</b>
            <ul className="mt-1 list-disc pl-5">{rec.issues.map((i, k) => <li key={k}>{i.vehicleId ? <Link className="underline" href={`/generic-cars/${i.vehicleId}`}>{i.code}</Link> : i.code}: {i.detail}</li>)}</ul>
          </>)}
        </div>
      )}

      {loading ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div> : list.length === 0 ? (
        <div className="rounded-lg border bg-white p-8 text-center text-sm text-slate-500">Every car is connected. Nothing to do.</div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>
              <th className="px-3 py-2">Car</th><th className="px-3 py-2">Stage</th><th className="px-3 py-2">Its product today</th>
              <th className="px-3 py-2">Older cost lines</th><th className="px-3 py-2">Proposal</th><th />
            </tr></thead>
            <tbody>{list.map((c) => (
              <tr key={c.vehicleId} className="border-t align-top">
                <td className="px-3 py-2"><Link className="font-medium text-indigo-700 hover:underline" href={`/generic-cars/${c.vehicleId}`}>{c.label}</Link><div className="font-mono text-xs text-slate-500">{c.stockNumber} · {c.vin}</div></td>
                <td className="px-3 py-2"><StatusBadge status={c.status as CarStatus} /></td>
                <td className="px-3 py-2 text-xs">{c.productName ?? "No product"}<div className="text-slate-500">{c.inStock ?? 0} in stock · {c.trackingMethod ?? "—"}{c.otherCarsOnProduct ? ` · shared with ${c.otherCarsOnProduct} other car(s)` : ""}</div></td>
                <td className="px-3 py-2">{c.oldCarCosts}</td>
                <td className="px-3 py-2 text-xs">{c.proposal === "Connect" ? <span className="text-emerald-700">Ready to connect{c.matchingModel ? ` to ${c.matchingModel}` : ""}</span> : <span className="text-amber-700">{c.reason ?? "Check first"}</span>}</td>
                <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" disabled={busy} onClick={() => showPreview(c)}><Link2 className="h-4 w-4 mr-1" /> Preview</Button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      {preview && (
        <Dialog open onOpenChange={(o) => { if (!o) setPreview(null) }}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader><DialogTitle>Connect {preview.car.stockNumber}?</DialogTitle>
              <DialogDescription>This is what will change. Money, balances and Profit &amp; Loss stay the same.</DialogDescription></DialogHeader>
            <dl className="grid grid-cols-[160px_1fr] gap-x-3 gap-y-1 text-sm">
              {Object.entries(preview.result).filter(([, v]) => v !== null && typeof v !== "object").map(([k, v]) => (
                <div key={k} className="contents"><dt className="text-slate-500">{k.replace(/([A-Z])/g, " $1").toLowerCase()}</dt><dd>{String(v)}</dd></div>
              ))}
            </dl>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPreview(null)}>Cancel</Button>
              <Button disabled={busy} onClick={connect}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Connect this car</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </CarShell>
  )
}
