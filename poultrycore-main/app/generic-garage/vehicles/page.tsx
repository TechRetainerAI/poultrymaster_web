"use client"

// Garage -> Vehicles (migration 616): the vehicle register. One owner may have many cars and
// motorbikes (fleets, taxi owners). Open a vehicle to see its service history: every visit with
// the date, mileage, complaint, what was done and the total, newest first. Edit the details,
// check the vehicle in, or remove a vehicle that never had a job (one with jobs is kept).

import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Bike, Car, ClipboardPlus, Loader2, Pencil, Search, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useGarageConfirm } from "@/components/generic/garage/garage-confirm"
import { Card, F, GarageShell, NativeSelect, StageBadge } from "@/components/generic/garage/garage-shell"
import {
  deleteGarageVehicle, getGarageVehicle, getGarageVehicles, saveGarageVehicle,
  type GarageVehicle, type VehicleHistoryItem, type VehicleType,
} from "@/lib/api/generic-garage"
import { getCustomers, type GenericCustomer } from "@/lib/api/generic"
import { FUEL_TYPES, num, vehicleTitle } from "@/lib/generic/garage"
import { fmtMoney } from "@/lib/currency"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

type Edit = { vehicleId: number; vehicleType: VehicleType; plateNumber: string; make: string; model: string; year: string
  colour: string; vin: string; fuelType: string; notes: string; customerId: string; lastMileage: string }

function Vehicles() {
  const { toast } = useToast()
  const [ask, confirmCard] = useGarageConfirm()
  const params = useSearchParams()
  const [list, setList] = useState<GarageVehicle[] | null>(null)
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [q, setQ] = useState("")
  const [type, setType] = useState<"" | VehicleType>("")
  const [openId, setOpenId] = useState<number | null>(null)
  const [history, setHistory] = useState<VehicleHistoryItem[] | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)

  const load = () => getGarageVehicles().then(setList).catch((e) => { setList([]); toast({ title: "Could not load vehicles", description: e?.message, variant: "destructive" }) })
  useEffect(() => { load(); getCustomers().then(setCustomers).catch(() => undefined) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const id = Number(params.get("open")); if (id) setOpenId(id) }, [params])
  useEffect(() => {
    setHistory(null)
    if (openId) getGarageVehicle(openId).then((d) => setHistory(d.history ?? [])).catch(() => setHistory([]))
  }, [openId])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/[\s-]/g, "")
    return (list ?? []).filter((v) => (!type || v.vehicleType === type) && (!s || [v.plateNumber, v.make, v.model, v.customerName, v.customerPhone, v.vin]
      .some((x) => (x ?? "").toLowerCase().replace(/[\s-]/g, "").includes(s))))
  }, [list, q, type])
  const open = (list ?? []).find((v) => v.vehicleId === openId) ?? null

  const startEdit = (v: GarageVehicle) => setEdit({
    vehicleId: v.vehicleId, vehicleType: v.vehicleType, plateNumber: v.plateNumber, make: v.make ?? "", model: v.model ?? "",
    year: v.year ? String(v.year) : "", colour: v.colour ?? "", vin: v.vin ?? "", fuelType: v.fuelType ?? "", notes: v.notes ?? "",
    customerId: v.customerId ? String(v.customerId) : "", lastMileage: v.lastMileage != null ? String(v.lastMileage) : "",
  })
  const saveEdit = async () => {
    if (!edit) return
    try {
      await saveGarageVehicle({ ...edit, year: num(edit.year), lastMileage: num(edit.lastMileage), customerId: edit.customerId ? Number(edit.customerId) : null,
        make: edit.make || null, model: edit.model || null, colour: edit.colour || null, vin: edit.vin || null, fuelType: edit.fuelType || null, notes: edit.notes || null })
      toast({ title: "Vehicle saved" }); setEdit(null); load()
    } catch (e: any) { toast({ title: "Could not save", description: e?.message, variant: "destructive" }) }
  }
  const remove = async (v: GarageVehicle) => {
    if (!(await ask({ tone: "danger", title: `Remove ${v.plateNumber}?`, confirmLabel: "Remove vehicle", cancelLabel: "Keep it",
      message: "The vehicle comes off the register. A vehicle with job cards cannot be removed; its history stays." }))) return
    try { await deleteGarageVehicle(v.vehicleId); if (openId === v.vehicleId) setOpenId(null); load() }
    catch (e: any) { toast({ title: "Could not remove", description: e?.message, variant: "destructive" }) }
  }

  return (
    <GarageShell title="Vehicles" subtitle="Every car and motorbike that has been to the garage, with its service history">
      {confirmCard}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input id="veh-search" className="pl-8" placeholder="Plate, make, owner, phone or VIN" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <NativeSelect className="w-40" value={type} onChange={(v) => setType(v as "" | VehicleType)}>
          <option value="">Cars & motorbikes</option><option value="Car">Cars</option><option value="Motorbike">Motorbikes</option>
        </NativeSelect>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
        <div className="overflow-x-auto rounded-lg border bg-white">
          {list === null ? <div className="flex items-center gap-2 p-4 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div> : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr><th className="p-2">Plate</th><th className="p-2">Vehicle</th><th className="p-2">Owner</th><th className="p-2 text-right">Visits</th><th className="p-2">Last visit</th><th className="p-2" /></tr>
              </thead>
              <tbody>
                {shown.map((v) => (
                  <tr key={v.vehicleId} className={cn("border-t cursor-pointer hover:bg-slate-50", openId === v.vehicleId && "bg-teal-50")} onClick={() => setOpenId(v.vehicleId)} data-testid="vehicle-row">
                    <td className="p-2 font-medium whitespace-nowrap">{v.vehicleType === "Motorbike" ? <Bike className="mr-1 inline h-4 w-4 text-slate-400" /> : <Car className="mr-1 inline h-4 w-4 text-slate-400" />}{v.plateNumber}</td>
                    <td className="p-2">{vehicleTitle(v)}</td>
                    <td className="p-2">{v.customerName}<div className="text-xs text-slate-500">{v.customerPhone}</div></td>
                    <td className="p-2 text-right">{v.jobCount}</td>
                    <td className="p-2 whitespace-nowrap">{v.lastVisit ? fmtBusinessDate(v.lastVisit) : "—"}{v.openJobId ? <span className="ml-1 rounded bg-teal-100 px-1 text-[11px] text-teal-800">in workshop</span> : null}</td>
                    <td className="p-2 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <button title="Edit" className="p-1 text-slate-400 hover:text-slate-700" onClick={() => startEdit(v)}><Pencil className="h-3.5 w-3.5" /></button>
                      {v.jobCount === 0 && !v.openJobId && <button title="Remove" className="p-1 text-slate-400 hover:text-rose-600" onClick={() => remove(v)}><Trash2 className="h-3.5 w-3.5" /></button>}
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-500">No vehicles yet. They are added when you check one in.</td></tr>}
              </tbody>
            </table>
          )}
        </div>

        <div className="space-y-4">
          {edit && (
            <Card title={`Edit ${edit.plateNumber}`}>
              <div className="grid grid-cols-2 gap-2">
                <F label="Type"><NativeSelect value={edit.vehicleType} onChange={(v) => setEdit({ ...edit, vehicleType: v as VehicleType })}><option>Car</option><option>Motorbike</option></NativeSelect></F>
                <F label="Plate"><Input value={edit.plateNumber} onChange={(e) => setEdit({ ...edit, plateNumber: e.target.value })} /></F>
                <F label="Make"><Input value={edit.make} onChange={(e) => setEdit({ ...edit, make: e.target.value })} /></F>
                <F label="Model"><Input value={edit.model} onChange={(e) => setEdit({ ...edit, model: e.target.value })} /></F>
                <F label="Year"><Input type="number" value={edit.year} onChange={(e) => setEdit({ ...edit, year: e.target.value })} /></F>
                <F label="Colour"><Input value={edit.colour} onChange={(e) => setEdit({ ...edit, colour: e.target.value })} /></F>
                <F label="VIN"><Input value={edit.vin} onChange={(e) => setEdit({ ...edit, vin: e.target.value })} /></F>
                <F label="Fuel"><NativeSelect value={edit.fuelType} onChange={(v) => setEdit({ ...edit, fuelType: v })}><option value="">—</option>{FUEL_TYPES.map((x) => <option key={x}>{x}</option>)}</NativeSelect></F>
                <F label="Owner" className="col-span-2"><NativeSelect value={edit.customerId} onChange={(v) => setEdit({ ...edit, customerId: v })}>
                  <option value="">—</option>{customers.map((c) => <option key={c.genericCustomerId} value={c.genericCustomerId}>{c.customerName}{c.phoneNumber ? ` · ${c.phoneNumber}` : ""}</option>)}</NativeSelect></F>
                <F label="Notes" className="col-span-2"><Input value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></F>
              </div>
              <div className="flex gap-2"><Button size="sm" onClick={saveEdit} className="bg-teal-600 hover:bg-teal-700">Save</Button><Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Close</Button></div>
            </Card>
          )}

          {open ? (
            <Card title={`${open.plateNumber} · service history`} actions={!open.openJobId
              ? <Button size="sm" asChild className="bg-teal-600 hover:bg-teal-700"><Link href={`/generic-garage/new?vehicle=${open.vehicleId}`}><ClipboardPlus className="h-4 w-4" /> Check in</Link></Button>
              : <Button size="sm" variant="outline" asChild><Link href={`/generic-garage/jobs/${open.openJobId}`}>Open job card</Link></Button>}>
              <div className="text-sm text-slate-600">{vehicleTitle(open)}{open.colour ? ` · ${open.colour}` : ""}{open.lastMileage != null ? ` · ${open.lastMileage.toLocaleString()} km` : ""}</div>
              {history === null ? <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
                : history.length === 0 ? <p className="text-sm text-slate-500">No visits yet.</p> : (
                <ol className="space-y-3" data-testid="vehicle-history">
                  {history.map((h) => (
                    <li key={h.jobId} className="rounded-md border p-2 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link className="font-medium text-teal-700 hover:underline" href={`/generic-garage/jobs/${h.jobId}`}>{h.jobNumber}</Link>
                        <StageBadge status={h.status} />
                        <span className="ml-auto text-xs text-slate-500">{fmtBusinessDate(h.checkinDate)}{h.mileageIn != null ? ` · ${h.mileageIn.toLocaleString()} km` : ""}</span>
                      </div>
                      <div className="mt-1 text-slate-700">{h.complaint}</div>
                      {h.diagnosis && <div className="text-xs text-slate-500">Found: {h.diagnosis}</div>}
                      {h.work && <div className="text-xs text-slate-500">Done: {h.work}</div>}
                      <div className="mt-1 flex justify-between text-xs">
                        <span className="text-fuchsia-700">{h.comebackOfJobNumber ? `Comeback of ${h.comebackOfJobNumber}${h.isWarranty ? " (warranty)" : ""}` : ""}</span>
                        <span className="font-medium">{fmtMoney(h.total)}</span>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          ) : !edit && <p className="rounded-lg border border-dashed bg-white p-6 text-center text-sm text-slate-500">Pick a vehicle to see its history.</p>}
        </div>
      </div>
    </GarageShell>
  )
}

export default function GarageVehiclesPage() {
  return <Suspense fallback={null}><Vehicles /></Suspense>
}
