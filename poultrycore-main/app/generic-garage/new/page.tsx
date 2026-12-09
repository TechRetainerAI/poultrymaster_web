"use client"

// Garage -> Check in a vehicle (migration 616): the intake of a job card.
//   1. Vehicle: type the plate. A known vehicle is found with its owner and history; a new one
//      is registered here (car / motorbike, make, model, year, colour, VIN, fuel) with its owner
//      (an existing customer, or a new name + phone).
//   2. Intake: mileage, fuel level, the customer's complaint in their words, the condition seen
//      (scratches, dents), items left in the vehicle, the promised date and the lead mechanic.
//   3. Comeback: when the vehicle was here before, the new job can be marked as a comeback of
//      that job (warranty = no charge by default).
// The job number is given by the server (JC-0001...). ?vehicle=<id> opens with that vehicle.

import { Suspense, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Bike, Car, Loader2, Save } from "lucide-react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, F, GarageShell, NativeSelect, useGarageSettings } from "@/components/generic/garage/garage-shell"
import {
  createGarageJob, getGarageVehicle, getGarageVehicles, saveGarageVehicle,
  type GarageVehicle, type VehicleHistoryItem, type VehicleType,
} from "@/lib/api/generic-garage"
import { getCustomers, getStaff, type GenericCustomer, type GenericStaff } from "@/lib/api/generic"
import { ensureCustomer } from "@/lib/generic/car-actions"
import { FUEL_LEVELS, FUEL_TYPES, num, vehicleTitle } from "@/lib/generic/garage"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const plateKey = (s: string) => s.toUpperCase().replace(/[\s-]/g, "")

function CheckIn() {
  const router = useRouter()
  const params = useSearchParams()
  const { toast } = useToast()
  const settings = useGarageSettings()
  const [vehicles, setVehicles] = useState<GarageVehicle[] | null>(null)
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [staff, setStaff] = useState<GenericStaff[]>([])
  const [plate, setPlate] = useState("")
  const [picked, setPicked] = useState<GarageVehicle | null>(null)
  const [history, setHistory] = useState<VehicleHistoryItem[]>([])
  const [nv, setNv] = useState({ vehicleType: "Car" as VehicleType, make: "", model: "", year: "", colour: "", vin: "", fuelType: "" })
  const [owner, setOwner] = useState({ mode: "new" as "existing" | "new", customerId: "", name: "", phone: "" })
  const [job, setJob] = useState({ mileageIn: "", fuelLevel: "", complaint: "", conditionNotes: "", itemsLeft: "", promisedDate: "", leadStaffId: "", comebackOfJobId: "", isWarranty: true })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getGarageVehicles().then(setVehicles).catch(() => setVehicles([]))
    getCustomers().then(setCustomers).catch(() => undefined)
    getStaff().then((s) => setStaff(s.filter((x) => x.isActive))).catch(() => undefined)
  }, [])

  // Types the garage handles: a motorbike-only shop starts on Motorbike.
  useEffect(() => {
    if (settings && !settings.vehicleTypes.includes("Car")) setNv((v) => ({ ...v, vehicleType: "Motorbike" }))
  }, [settings])

  const choose = (v: GarageVehicle | null) => {
    setPicked(v)
    setHistory([])
    setJob((j) => ({ ...j, comebackOfJobId: "" }))
    if (v) {
      setPlate(v.plateNumber)
      getGarageVehicle(v.vehicleId).then((d) => setHistory(d.history ?? [])).catch(() => undefined)
      if (v.customerId) setOwner({ mode: "existing", customerId: String(v.customerId), name: "", phone: "" })
    }
  }

  // ?vehicle=<id>
  useEffect(() => {
    const id = Number(params.get("vehicle"))
    if (id && vehicles && !picked) { const v = vehicles.find((x) => x.vehicleId === id); if (v) choose(v) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, vehicles])

  const matches = useMemo(() => {
    const k = plateKey(plate)
    if (!k || picked) return []
    return (vehicles ?? []).filter((v) => plateKey(v.plateNumber).includes(k)).slice(0, 6)
  }, [plate, vehicles, picked])
  const exact = (vehicles ?? []).find((v) => plateKey(v.plateNumber) === plateKey(plate))
  const delivered = history.filter((h) => h.status === "Delivered")
  const types = settings?.vehicleTypes ?? ["Car", "Motorbike"]

  const save = async () => {
    if (!plate.trim()) { toast({ title: "Enter the plate number", variant: "destructive" }); return }
    if (!job.complaint.trim()) { toast({ title: "Write the customer's complaint", variant: "destructive" }); return }
    if (picked?.openJobId) { toast({ title: "This vehicle already has an open job card", variant: "destructive" }); return }
    if (!picked && exact) { choose(exact); toast({ title: "This plate is already registered", description: "Its record is now selected. Check it and save again." }); return }
    if (owner.mode === "existing" && !owner.customerId) { toast({ title: "Choose the owner", variant: "destructive" }); return }
    if (owner.mode === "new" && !owner.name.trim()) { toast({ title: "Enter the owner's name", variant: "destructive" }); return }
    setBusy(true)
    try {
      const customerId = owner.mode === "existing"
        ? Number(owner.customerId)
        : await ensureCustomer({ name: owner.name.trim(), phone: owner.phone.trim() || null, company: false, notes: "Garage customer" })
      let vehicleId = picked?.vehicleId
      if (!vehicleId) {
        vehicleId = (await saveGarageVehicle({
          vehicleType: nv.vehicleType, plateNumber: plate.trim(), make: nv.make || null, model: nv.model || null,
          year: num(nv.year), colour: nv.colour || null, vin: nv.vin || null, fuelType: nv.fuelType || null,
          lastMileage: num(job.mileageIn), customerId,
        })).vehicleId
      }
      const { jobId } = await createGarageJob({
        vehicleId, customerId, mileageIn: num(job.mileageIn), fuelLevel: job.fuelLevel || null, complaint: job.complaint.trim(),
        conditionNotes: job.conditionNotes || null, itemsLeft: job.itemsLeft || null, promisedDate: job.promisedDate || null,
        leadStaffId: job.leadStaffId ? Number(job.leadStaffId) : null,
        comebackOfJobId: job.comebackOfJobId ? Number(job.comebackOfJobId) : null,
        isWarranty: !!job.comebackOfJobId && job.isWarranty,
      })
      toast({ title: "Vehicle checked in" })
      router.push(`/generic-garage/jobs/${jobId}`)
    } catch (e: any) {
      toast({ title: "Could not check in", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <GarageShell title="Check in a vehicle" subtitle="Opens a new job card" settings={settings}>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="1. The vehicle">
          <F label="Plate (registration) number" hint="Type it to find a vehicle that has been here before.">
            <Input id="ci-plate" autoFocus value={plate} placeholder="e.g. GR 1234-20"
              onChange={(e) => { setPlate(e.target.value); if (picked) setPicked(null) }} />
          </F>
          {matches.length > 0 && (
            <div className="rounded-md border divide-y">
              {matches.map((v) => (
                <button key={v.vehicleId} type="button" onClick={() => choose(v)} data-testid="plate-match"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-teal-50">
                  {v.vehicleType === "Motorbike" ? <Bike className="h-4 w-4 text-slate-500" /> : <Car className="h-4 w-4 text-slate-500" />}
                  <span className="font-medium">{v.plateNumber}</span>
                  <span className="text-slate-500 truncate">{vehicleTitle(v)} · {v.customerName ?? "no owner"}</span>
                </button>
              ))}
            </div>
          )}

          {picked ? (
            <div className="rounded-md border border-teal-200 bg-teal-50 p-3 text-sm space-y-1">
              <div className="font-medium">{picked.plateNumber} · {vehicleTitle(picked)} ({picked.vehicleType === "Motorbike" ? "motorbike" : "car"})</div>
              <div className="text-slate-600">Owner: {picked.customerName ?? "not recorded"} {picked.customerPhone ? `· ${picked.customerPhone}` : ""}</div>
              <div className="text-slate-600">Visits: {picked.jobCount}{picked.lastVisit ? `, last on ${fmtBusinessDate(picked.lastVisit)}` : ""}
                {picked.lastMileage != null ? ` · last mileage ${picked.lastMileage.toLocaleString()} km` : ""}</div>
              {picked.openJobId && (
                <div className="text-rose-700">Already in the workshop: <Link className="underline" href={`/generic-garage/jobs/${picked.openJobId}`}>open its job card</Link>.</div>
              )}
              <button type="button" className="text-xs text-teal-700 underline" onClick={() => { setPicked(null); setPlate("") }}>Choose another vehicle</button>
            </div>
          ) : plate.trim() && (
            <div className="space-y-3">
              <div className="text-xs font-medium text-slate-500">{exact ? "This plate is registered: pick it above." : "New vehicle: tell us about it"}</div>
              <div className="flex gap-2">
                {(["Car", "Motorbike"] as VehicleType[]).filter((t) => types.includes(t)).map((t) => (
                  <button key={t} type="button" onClick={() => setNv({ ...nv, vehicleType: t })} id={`ci-type-${t}`}
                    className={cn("flex flex-1 items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm",
                      nv.vehicleType === t ? "border-teal-600 bg-teal-50 text-teal-800" : "hover:bg-slate-50")}>
                    {t === "Car" ? <Car className="h-4 w-4" /> : <Bike className="h-4 w-4" />} {t}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <F label="Make"><Input id="ci-make" value={nv.make} placeholder={nv.vehicleType === "Car" ? "Toyota" : "Haojue"} onChange={(e) => setNv({ ...nv, make: e.target.value })} /></F>
                <F label="Model"><Input id="ci-model" value={nv.model} placeholder={nv.vehicleType === "Car" ? "Corolla" : "HJ125"} onChange={(e) => setNv({ ...nv, model: e.target.value })} /></F>
                <F label="Year"><Input id="ci-year" type="number" value={nv.year} onChange={(e) => setNv({ ...nv, year: e.target.value })} /></F>
                <F label="Colour"><Input id="ci-colour" value={nv.colour} onChange={(e) => setNv({ ...nv, colour: e.target.value })} /></F>
                <F label="Chassis no. (VIN)" hint="Optional"><Input id="ci-vin" value={nv.vin} onChange={(e) => setNv({ ...nv, vin: e.target.value })} /></F>
                <F label="Fuel">
                  <NativeSelect id="ci-fuel" value={nv.fuelType} onChange={(v) => setNv({ ...nv, fuelType: v })}>
                    <option value="">—</option>{FUEL_TYPES.map((x) => <option key={x}>{x}</option>)}
                  </NativeSelect>
                </F>
              </div>
            </div>
          )}

          <div className="space-y-2 border-t pt-3">
            <div className="text-xs font-medium text-slate-500">Owner (who pays)</div>
            <div className="flex gap-3 text-sm">
              <label className="flex items-center gap-1.5"><input type="radio" className="accent-teal-600" checked={owner.mode === "existing"} onChange={() => setOwner({ ...owner, mode: "existing" })} /> Existing customer</label>
              <label className="flex items-center gap-1.5"><input type="radio" className="accent-teal-600" checked={owner.mode === "new"} onChange={() => setOwner({ ...owner, mode: "new" })} /> New customer</label>
            </div>
            {owner.mode === "existing" ? (
              <NativeSelect id="ci-owner" value={owner.customerId} onChange={(v) => setOwner({ ...owner, customerId: v })}>
                <option value="">Choose…</option>
                {customers.filter((c) => c.isActive !== false).map((c) => (
                  <option key={c.genericCustomerId} value={c.genericCustomerId}>{c.customerName}{c.phoneNumber ? ` · ${c.phoneNumber}` : ""}</option>
                ))}
              </NativeSelect>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <F label="Name"><Input id="ci-owner-name" value={owner.name} onChange={(e) => setOwner({ ...owner, name: e.target.value })} /></F>
                <F label="Phone"><Input id="ci-owner-phone" value={owner.phone} onChange={(e) => setOwner({ ...owner, phone: e.target.value })} /></F>
              </div>
            )}
          </div>
        </Card>

        <Card title="2. Intake">
          <div className="grid grid-cols-2 gap-2">
            <F label="Mileage (km)"><Input id="ci-km" type="number" min={0} value={job.mileageIn} onChange={(e) => setJob({ ...job, mileageIn: e.target.value })} /></F>
            <F label="Fuel level">
              <NativeSelect id="ci-fuellevel" value={job.fuelLevel} onChange={(v) => setJob({ ...job, fuelLevel: v })}>
                <option value="">—</option>{FUEL_LEVELS.map((x) => <option key={x}>{x}</option>)}
              </NativeSelect>
            </F>
          </div>
          <F label="Customer's complaint" hint="In the customer's own words, e.g. “Noise from the front when braking”.">
            <Textarea id="ci-complaint" rows={3} value={job.complaint} onChange={(e) => setJob({ ...job, complaint: e.target.value })} />
          </F>
          <F label="Condition seen at check-in" hint="Scratches, dents, broken lights… so nobody argues later.">
            <Textarea id="ci-condition" rows={2} value={job.conditionNotes} onChange={(e) => setJob({ ...job, conditionNotes: e.target.value })} />
          </F>
          <F label="Items left in the vehicle" hint="Spare tyre, jack, radio, documents, helmet…">
            <Input id="ci-items" value={job.itemsLeft} onChange={(e) => setJob({ ...job, itemsLeft: e.target.value })} />
          </F>
          <div className="grid grid-cols-2 gap-2">
            <F label="Promised for"><Input id="ci-promised" type="date" min={companyToday()} value={job.promisedDate} onChange={(e) => setJob({ ...job, promisedDate: e.target.value })} /></F>
            <F label="Lead mechanic">
              <NativeSelect id="ci-mechanic" value={job.leadStaffId} onChange={(v) => setJob({ ...job, leadStaffId: v })}>
                <option value="">Not yet</option>
                {staff.map((s) => <option key={s.genericStaffId} value={s.genericStaffId}>{`${s.firstName} ${s.lastName}`.trim()}{s.role ? ` (${s.role})` : ""}</option>)}
              </NativeSelect>
            </F>
          </div>
          {staff.length === 0 && <p className="text-xs text-slate-500">Mechanics are your Generic staff: add them under Staff to assign work and see commission.</p>}

          {delivered.length > 0 && (
            <div className="space-y-2 rounded-md border border-fuchsia-200 bg-fuchsia-50 p-3">
              <F label="Has this vehicle come back for the same problem?">
                <NativeSelect id="ci-comeback" value={job.comebackOfJobId} onChange={(v) => setJob({ ...job, comebackOfJobId: v })}>
                  <option value="">No, a new problem</option>
                  {delivered.map((h) => <option key={h.jobId} value={h.jobId}>{`Comeback of ${h.jobNumber} (${fmtBusinessDate(h.deliveredDate ?? h.checkinDate)}): ${h.complaint}`.slice(0, 90)}</option>)}
                </NativeSelect>
              </F>
              {job.comebackOfJobId && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="accent-teal-600" checked={job.isWarranty} onChange={(e) => setJob({ ...job, isWarranty: e.target.checked })} />
                  Under warranty (redo the work free of charge)
                </label>
              )}
            </div>
          )}
        </Card>
      </div>

      <div className="flex justify-end gap-2 mb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:mb-0">
        <Button variant="outline" onClick={() => router.push("/generic-garage")}>Back to the board</Button>
        <Button id="ci-save" onClick={save} disabled={busy || vehicles === null || !!picked?.openJobId} className="bg-teal-600 hover:bg-teal-700">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Check in and open the job card
        </Button>
      </div>
    </GarageShell>
  )
}

export default function GarageCheckInPage() {
  return <Suspense fallback={null}><CheckIn /></Suspense>
}
