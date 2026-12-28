"use client"

// Car dealership -> Importation & preparation (Phase 4, Parts 5 and 14).
// Owning a car and having it in the yard are separate: a car bought abroad is ours (stock value, supplier
// owed) from the purchase, while it sits on a ship, at the port or with the clearing agent.
//   Pipeline     owned cars not yet in the yard, by stage; move one or several on, or receive them.
//   Shipments    group cars on a vessel / container (SHP-); the shipment's stage moves its cars.
//   Preparation  cars in the yard being inspected, repaired and cleaned before sale.
// Moving a stage never changes ownership or cost; duty, freight and clearing bills are vehicle costs.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Loader2, PackageCheck, Plus, Ship } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { CarShell, F, StatusBadge } from "@/components/generic/cars/car-shell"
import { useCarSettings } from "@/components/generic/cars/use-car-settings"
import { STAGE_STEPS } from "@/components/generic/cars/car-dealer-panels"
import { getCars, type CarVehicle } from "@/lib/api/generic-cars"
import { getCarShipments, receiveCars, saveCarShipment, setCarStage, setShipmentStage, type CarShipment } from "@/lib/api/generic-car-dealer"
import { STATUSES, carTitle, nextStage } from "@/lib/generic/cars"
import { companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const INCOMING = ["Ordered", "AwaitingShipment", "InTransit", "AtPort", "Clearing"] as const
const label = (s: string) => STATUSES.find((x) => x.value === s)?.label ?? s
type Tab = "pipeline" | "shipments" | "prep"

export default function ImportationPage() {
  const { toast } = useToast()
  const settings = useCarSettings()
  const [tab, setTab] = useState<Tab>("pipeline")
  const [cars, setCars] = useState<CarVehicle[]>([])
  const [shipments, setShipments] = useState<CarShipment[]>([])
  const [loading, setLoading] = useState(true)
  const [picked, setPicked] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [shipOpen, setShipOpen] = useState(false)

  const load = useCallback(async () => {
    try {
      const [c, s] = await Promise.all([getCars(), getCarShipments()])
      setCars(c.filter((x) => x.linked && x.ownership !== "Consignment")); setShipments(s)
    } catch (e: any) {
      toast({ title: "Could not load", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  const run = async (what: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    try { await fn(); toast({ title: ok }); setPicked([]); await load() }
    catch (e: any) { toast({ title: what, description: e?.message, variant: "destructive" }); await load() }
    finally { setBusy(false) }
  }

  const incoming = useMemo(() => cars.filter((c) => (INCOMING as readonly string[]).includes(c.status)), [cars])
  const prep = useMemo(() => cars.filter((c) => ["Received", "InPrep"].includes(c.status)), [cars])
  const delayDays = settings?.transitDelayDays ?? 14
  const today = companyToday()
  const pickAll = (ids: number[], on: boolean) => setPicked((p) => (on ? [...new Set([...p, ...ids])] : p.filter((x) => !ids.includes(x))))
  // one step on for each car, whatever stage it is at; a car that is already there is not moved
  const moveNext = (list: CarVehicle[], to: string) => run("Could not move the cars", async () => {
    for (const c of list) if (c.status !== to) await setCarStage(c.genericCarVehicleId, to)
  }, `${list.length} moved to ${label(to)}`)
  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  return (
    <CarShell title="Importation & preparation" subtitle="Cars we own that are on the way, at the port, clearing, or being prepared for sale"
      actions={<Button onClick={() => setShipOpen(true)}><Ship className="h-4 w-4 mr-1" /> New shipment</Button>}>
      <div className="flex gap-1 border-b">
        {([["pipeline", `Arrival pipeline (${incoming.length})`], ["shipments", `Shipments (${shipments.length})`], ["prep", `Preparation (${prep.length})`]] as const).map(([k, l]) => (
          <button key={k} onClick={() => { setTab(k); setPicked([]) }}
            className={cn("px-3 py-2 text-sm border-b-2 -mb-px", tab === k ? "border-indigo-600 text-indigo-700 font-medium" : "border-transparent text-slate-500")}>{l}</button>
        ))}
      </div>

      {loading ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div> : tab === "pipeline" ? (
        <div className="space-y-3">
          {picked.length > 0 && <BulkBar cars={incoming.filter((c) => picked.includes(c.genericCarVehicleId))} busy={busy} run={run} />}
          <div className="grid gap-3 lg:grid-cols-5">
            {INCOMING.map((st) => {
              const list = incoming.filter((c) => c.status === st)
              return (
                <div key={st} className="rounded-lg border bg-white">
                  <div className="flex items-center gap-2 border-b px-3 py-2 text-sm font-medium">
                    {list.length > 0 && <Checkbox aria-label={`Select every car at ${label(st)}`} checked={list.every((c) => picked.includes(c.genericCarVehicleId))} onCheckedChange={(x) => pickAll(list.map((c) => c.genericCarVehicleId), x === true)} />}
                    <span className="flex-1">{label(st)}</span> <span className="text-slate-400">{list.length}</span>
                  </div>
                  {list.length > 0 && nextStage(st) !== "Received" && (
                    <button type="button" disabled={busy} onClick={() => moveNext(list, nextStage(st))}
                      className="w-full border-b px-3 py-1 text-left text-xs text-indigo-700 hover:bg-indigo-50 disabled:opacity-50">Move all {list.length} to {label(nextStage(st))} →</button>
                  )}
                  <div className="space-y-2 p-2">
                    {list.length === 0 && <p className="px-1 py-3 text-center text-xs text-slate-400">None</p>}
                    {list.map((c) => {
                      const late = !!c.eta && c.eta < today && ["InTransit", "AwaitingShipment"].includes(c.status)
                      const stale = !c.eta && c.acquiredDate && st === "InTransit" && daysBetween(c.acquiredDate, today) > delayDays
                      return (
                        <label key={c.genericCarVehicleId} className={cn("flex gap-2 rounded-md border p-2 text-sm", picked.includes(c.genericCarVehicleId) && "border-indigo-400 bg-indigo-50")}>
                          <Checkbox checked={picked.includes(c.genericCarVehicleId)} onCheckedChange={() => toggle(c.genericCarVehicleId)} />
                          <div className="min-w-0">
                            <Link href={`/generic-cars/${c.genericCarVehicleId}`} className="block truncate font-medium text-indigo-700 hover:underline">{carTitle(c)}</Link>
                            <div className="truncate font-mono text-[11px] text-slate-500">{c.vin}</div>
                            <div className="text-[11px] text-slate-500">{c.shipmentRef ?? c.vesselName ?? "No shipment"}{c.eta ? ` · ETA ${c.eta}` : ""}</div>
                            {(late || stale) && <div className="text-[11px] font-medium text-rose-600">{late ? "Past its ETA" : `Over ${delayDays} days in transit`}</div>}
                          </div>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : tab === "shipments" ? (
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>
              <th className="px-3 py-2">Shipment</th><th className="px-3 py-2">Vessel / BL / container</th><th className="px-3 py-2">Route</th>
              <th className="px-3 py-2">Shipped</th><th className="px-3 py-2">ETA</th><th className="px-3 py-2">Cars</th><th className="px-3 py-2">Move all cars to</th>
            </tr></thead>
            <tbody>
              {shipments.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-400">No shipments yet.</td></tr>}
              {shipments.map((s) => (
                <tr key={s.shipmentId} className="border-t align-top">
                  <td className="px-3 py-2 font-medium">{s.reference}{s.late && <div className="text-xs text-rose-600">Late</div>}</td>
                  <td className="px-3 py-2 text-xs">{[s.vesselName, s.blNumber, s.containerNo].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-3 py-2 text-xs">{[s.originPort ?? s.originCountry, s.destinationPort].filter(Boolean).join(" → ") || "—"}</td>
                  <td className="px-3 py-2">{s.shippedDate ?? "—"}</td>
                  <td className="px-3 py-2">{s.eta ?? "—"}</td>
                  <td className="px-3 py-2 text-xs">{(s.vehicles ?? []).map((v) => (
                    <div key={v.vehicleId}><Link className="text-indigo-700 hover:underline" href={`/generic-cars/${v.vehicleId}`}>{v.label ?? v.stockNumber}</Link> <span className="text-slate-400">{label(v.status)}</span></div>
                  ))}</td>
                  <td className="px-3 py-2 w-44">
                    {(() => {
                      // only the stages at least one of its cars has still to reach; "Received" brings them into the yard
                      const at = (s.vehicles ?? []).filter((v) => (INCOMING as readonly string[]).includes(v.status))
                      const first = Math.min(...at.map((v) => (INCOMING as readonly string[]).indexOf(v.status)))
                      const steps = at.length ? [...INCOMING.slice(first + 1).filter((x) => x !== "AwaitingShipment"), "Received"] : []
                      if (!steps.length) return <span className="text-xs text-slate-500">All its cars have arrived</span>
                      return (
                        <Select value="" disabled={busy} onValueChange={(st) => run("Could not move the shipment", () => st === "Received"
                          ? receiveCars({ vehicleIds: at.map((v) => v.vehicleId), date: companyToday(), stage: "Received" })
                          : setShipmentStage(s.shipmentId, st), `Shipment moved to ${label(st)}`)}>
                          <SelectTrigger className="h-8"><SelectValue placeholder="Choose…" /></SelectTrigger>
                          <SelectContent>{steps.map((x) => <SelectItem key={x} value={x}>{label(x)}</SelectItem>)}</SelectContent>
                        </Select>
                      )
                    })()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-3">
          {picked.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-indigo-50 px-3 py-2 text-sm">
              {picked.length} selected
              <Button size="sm" disabled={busy} onClick={() => run("Could not move", async () => { for (const id of picked) await setCarStage(id, "Available") }, "Ready for sale")}>Mark ready for sale</Button>
            </div>
          )}
          <div className="overflow-x-auto rounded-lg border bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>
                <th className="px-3 py-2 w-8">{prep.length > 0 && <Checkbox aria-label="Select every car" checked={prep.every((c) => picked.includes(c.genericCarVehicleId))} onCheckedChange={(x) => pickAll(prep.map((c) => c.genericCarVehicleId), x === true)} />}</th><th className="px-3 py-2">Car</th><th className="px-3 py-2">Stage</th><th className="px-3 py-2">Inspected</th>
                <th className="px-3 py-2">Open tasks</th><th className="px-3 py-2">Missing documents</th><th className="px-3 py-2">Location</th>
              </tr></thead>
              <tbody>
                {prep.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-400">No car is being prepared.</td></tr>}
                {prep.map((c) => (
                  <tr key={c.genericCarVehicleId} className="border-t">
                    <td className="px-3 py-2"><Checkbox checked={picked.includes(c.genericCarVehicleId)} onCheckedChange={() => toggle(c.genericCarVehicleId)} /></td>
                    <td className="px-3 py-2"><Link href={`/generic-cars/${c.genericCarVehicleId}?tab=prep`} className="font-medium text-indigo-700 hover:underline">{carTitle(c)}</Link><div className="font-mono text-xs text-slate-500">{c.vin}</div></td>
                    <td className="px-3 py-2"><StatusBadge status={c.status} availability={c.availability} /></td>
                    <td className="px-3 py-2">{c.inspected ? "Yes" : <span className="text-amber-700">Not yet</span>}</td>
                    <td className="px-3 py-2">{c.openPrepTasks ?? 0}</td>
                    <td className="px-3 py-2 text-xs">{(c.missingDocs ?? []).join(", ") || "—"}</td>
                    <td className="px-3 py-2">{c.location ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {shipOpen && <ShipmentDialog cars={incoming} onClose={() => setShipOpen(false)} run={run} />}
    </CarShell>
  )
}

function daysBetween(a: string, b: string) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000) }

function BulkBar({ cars, busy, run }: { cars: CarVehicle[]; busy: boolean; run: (w: string, f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const ids = cars.map((c) => c.genericCarVehicleId)
  // starts at the step after the picked cars' own stage
  const [chosen, setStage] = useState<string | null>(null)
  const stage = chosen ?? nextStage(cars[0]?.status ?? "InTransit")
  const toMove = cars.filter((c) => c.status !== stage)
  const settings = useCarSettings()
  const [location, setLocation] = useState(settings?.locations?.[0] ?? "")
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-indigo-50 px-3 py-2 text-sm">
      <span className="pb-2">{ids.length} selected</span>
      <F label="Move to">
        <Select value={stage} onValueChange={setStage}>
          <SelectTrigger className="h-8 w-44 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>{STAGE_STEPS.filter((s) => s !== "Withdrawn").map((s) => <SelectItem key={s} value={s}>{label(s)}</SelectItem>)}</SelectContent>
        </Select>
      </F>
      <Button size="sm" disabled={busy || toMove.length === 0} onClick={() => run("Could not move the cars", async () => { for (const c of toMove) await setCarStage(c.genericCarVehicleId, stage) }, `${toMove.length} moved to ${label(stage)}`)}>
        {toMove.length === 0 ? "Already at this stage" : `Move ${toMove.length}`}
      </Button>
      <span className="mx-2 h-6 border-l" />
      <F label="Receive into"><Input className="h-8 w-44 bg-white" value={location} onChange={(e) => setLocation(e.target.value)} /></F>
      <Button size="sm" variant="outline" className="bg-white" disabled={busy}
        onClick={() => run("Could not receive the cars", () => receiveCars({ vehicleIds: ids, date: companyToday(), location: location || null, stage: "InPrep" }), "Cars received into the yard")}>
        <PackageCheck className="h-4 w-4 mr-1" /> Receive into the yard
      </Button>
    </div>
  )
}

function ShipmentDialog({ cars, onClose, run }: { cars: CarVehicle[]; onClose: () => void; run: (w: string, f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [s, setS] = useState({ vesselName: "", blNumber: "", containerNo: "", shippingCompany: "", originCountry: "", originPort: "", destinationPort: "Tema", shippedDate: "", eta: "", clearingAgent: "", notes: "" })
  const [ids, setIds] = useState<number[]>([])
  const set = (p: Partial<typeof s>) => setS((x) => ({ ...x, ...p }))
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New shipment</DialogTitle></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-3">
          <F label="Vessel"><Input value={s.vesselName} onChange={(e) => set({ vesselName: e.target.value })} /></F>
          <F label="Bill of lading"><Input value={s.blNumber} onChange={(e) => set({ blNumber: e.target.value })} /></F>
          <F label="Container no."><Input value={s.containerNo} onChange={(e) => set({ containerNo: e.target.value })} /></F>
          <F label="Shipping line"><Input value={s.shippingCompany} onChange={(e) => set({ shippingCompany: e.target.value })} /></F>
          <F label="From (country)"><Input value={s.originCountry} onChange={(e) => set({ originCountry: e.target.value })} /></F>
          <F label="From (port)"><Input value={s.originPort} onChange={(e) => set({ originPort: e.target.value })} /></F>
          <F label="To (port)"><Input value={s.destinationPort} onChange={(e) => set({ destinationPort: e.target.value })} /></F>
          <F label="Shipped on"><Input type="date" value={s.shippedDate} onChange={(e) => set({ shippedDate: e.target.value })} /></F>
          <F label="ETA"><Input type="date" value={s.eta} onChange={(e) => set({ eta: e.target.value })} /></F>
          <F label="Clearing agent" className="sm:col-span-3"><Input value={s.clearingAgent} onChange={(e) => set({ clearingAgent: e.target.value })} /></F>
        </div>
        <div className="space-y-1">
          <div className="text-xs font-medium text-slate-600">Cars on this shipment</div>
          {cars.length === 0 ? <p className="text-sm text-slate-500">No owned car is waiting to arrive.</p> : (
            <div className="grid gap-1 sm:grid-cols-2">
              {cars.map((c) => (
                <label key={c.genericCarVehicleId} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={ids.includes(c.genericCarVehicleId)} onCheckedChange={(x) => setIds((p) => x === true ? [...p, c.genericCarVehicleId] : p.filter((y) => y !== c.genericCarVehicleId))} />
                  {carTitle(c)} <span className="font-mono text-xs text-slate-500">{c.vin}</span>
                </label>
              ))}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => run("Could not save the shipment", async () => {
            await saveCarShipment({ ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v || null])), vehicleIds: ids }); onClose()
          }, "Shipment saved")}><Plus className="h-4 w-4 mr-1" /> Save shipment</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
