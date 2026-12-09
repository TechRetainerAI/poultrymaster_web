"use client"

// Garage -> Job ticket (migration 616): one job card, the whole repair in one screen.
//   Header     customer & vehicle (car / motorbike, plate, VIN, mileage), comeback / warranty,
//              the three papers (job card, estimate, bill).
//   Stages     where the job is, and the moves allowed from here (the server decides them):
//              Checked in -> Diagnosing -> Waiting for approval -> In repair <-> Waiting for parts
//              -> Quality check -> Ready -> Delivered (or Cancelled, with a reason).
//              "Start repair" from Waiting for approval records the customer's approval.
//   Intake     complaint, diagnosis, condition, items left, fuel, mileage, promised date, mechanic.
//   Work       Services & labour (a service package or fixed price, or hours x rate, a mechanic
//              per task and a done tick; outside work with its cost) and Parts (from stock with
//              what is free, or the customer's own part). Work added after approval waits for
//              the customer's yes ("Customer approved the extra work").
//   Money      totals with discounts on labour / parts and tax, deposits before the bill, the
//              bill (one Generic sale), payments split over several methods, the release.
//   History    every move and event: who and when.

import { use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import {
  Bike, Car, Check, CheckCircle2, FileText, Loader2, Pencil, Plus, Printer, Receipt, Trash2, Truck, Wallet, X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, F, GarageShell, NativeSelect, StageBadge, useGarageSettings } from "@/components/generic/garage/garage-shell"
import {
  approveGarageExtras, billGarageJob, deleteGarageLine, deliverGarageJob, getGarageJob, moveGarageJob, payGarageJob,
  saveGarageLine, setGarageLineDone, updateGarageJob,
  type GarageJob, type GarageLine, type JobStatus, type LineType,
} from "@/lib/api/generic-garage"
import {
  getCashAccounts, getProducts, getServices, getStaff, getSuppliers,
  type GenericCashAccount, type GenericProduct, type GenericService, type GenericStaff, type GenericSupplier,
} from "@/lib/api/generic"
import { ensureSupplier } from "@/lib/generic/car-actions"
import { FUEL_LEVELS, LINE_TYPES, MOVE_WORDS, OPEN_STAGES, PAY_METHODS, num, stageOf, vehicleTitle } from "@/lib/generic/garage"
import { billHtml, estimateHtml, jobCardHtml, printHtml } from "@/lib/generic/garage-print"
import { fmtMoney } from "@/lib/currency"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { useAuthStore } from "@/lib/store/auth-store"
import { cn } from "@/lib/utils"

const money = (n: number) => fmtMoney(n)
const when = (ts: string) => {
  const d = new Date(ts.endsWith("Z") ? ts : ts + "Z")
  return isNaN(d.getTime()) ? ts : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
}

// ---------------------------------------------------------------------------------------------
// Stage steps + move actions
// ---------------------------------------------------------------------------------------------
function StageSteps({ status }: { status: JobStatus }) {
  const steps = [...OPEN_STAGES, stageOf("Delivered")]
  const at = steps.findIndex((s) => s.value === status)
  if (status === "Cancelled") return <div className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">This job was cancelled.</div>
  return (
    <ol className="flex gap-1 overflow-x-auto text-[11px]">
      {steps.map((s, i) => (
        <li key={s.value} className={cn("flex-1 min-w-[84px] rounded px-2 py-1 text-center whitespace-nowrap",
          i < at ? "bg-teal-100 text-teal-800" : i === at ? "bg-teal-600 text-white font-medium" : "bg-slate-100 text-slate-400")}>
          {s.short}
        </li>
      ))}
    </ol>
  )
}

function MovePanel({ job, onDone }: { job: GarageJob; onDone: () => void }) {
  const { toast } = useToast()
  const [to, setTo] = useState<JobStatus | null>(null)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const moves = job.next.filter((s) => s !== "Delivered")
  if (moves.length === 0) return null

  const approving = to === "InRepair" && !job.approvedAt
  const label = (s: JobStatus) => (s === "InRepair" && !job.approvedAt && job.status === "AwaitingApproval")
    ? "Customer approved: start repair"
    : s === "InRepair" && job.status === "WaitingParts" ? "Parts arrived: back to repair"
    : s === "InRepair" && (job.status === "QualityCheck" || job.status === "Ready") ? "Back to repair"
    : s === "Diagnosing" && job.status === "AwaitingApproval" ? "Customer wants changes"
    : MOVE_WORDS[s] ?? stageOf(s).label

  const go = async () => {
    if (!to) return
    if (to === "Cancelled" && !note.trim()) { toast({ title: "Give the reason for cancelling", variant: "destructive" }); return }
    setBusy(true)
    try {
      await moveGarageJob(job.jobId, to, note.trim() || null)
      setTo(null); setNote(""); onDone()
    } catch (e: any) {
      toast({ title: "Could not move the job", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {moves.map((s) => (
          <Button key={s} size="sm" id={`move-${s}`} variant={s === "Cancelled" ? "outline" : to === s ? "default" : "secondary"}
            className={cn(s === "Cancelled" && "text-rose-700 border-rose-200", to === s && s !== "Cancelled" && "bg-teal-600 hover:bg-teal-700")}
            onClick={() => { if (to !== s) { setTo(s); setNote("") } }}>
            {label(s)}
          </Button>
        ))}
      </div>
      {to && (
        <div className="rounded-md border bg-slate-50 p-3 space-y-2">
          <F label={to === "Cancelled" ? "Why is the job cancelled?" : approving ? "How did the customer approve? (optional)" : "Note (optional)"}>
            <Input id="move-note" value={note} onChange={(e) => setNote(e.target.value)}
              placeholder={to === "Cancelled" ? "e.g. Customer took the vehicle away" : approving ? "e.g. By phone, paid deposit by MoMo" : to === "WaitingParts" ? "Which part, from where?" : ""} />
          </F>
          {approving && <p className="text-xs text-slate-500">Approves the estimate as it stands ({money(job.totals.total)}). Work added after this needs another approval.</p>}
          {to === "Cancelled" && job.totals.deposits > 0 && <p className="text-xs text-amber-700">The deposit ({money(job.totals.deposits)}) stays as the customer's credit. Refund it from Customer balances if needed.</p>}
          <div className="flex gap-2">
            <Button size="sm" id="move-confirm" onClick={go} disabled={busy} className={to === "Cancelled" ? "bg-rose-600 hover:bg-rose-700" : "bg-teal-600 hover:bg-teal-700"}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Confirm: {stageOf(to).label}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setTo(null)}>Keep as is</Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Intake & diagnosis
// ---------------------------------------------------------------------------------------------
function IntakeCard({ job, staff, locked, onDone }: { job: GarageJob; staff: GenericStaff[]; locked: boolean; onDone: () => void }) {
  const { toast } = useToast()
  const init = () => ({
    complaint: job.complaint, diagnosis: job.diagnosis ?? "", conditionNotes: job.conditionNotes ?? "", itemsLeft: job.itemsLeft ?? "",
    fuelLevel: job.fuelLevel ?? "", mileageIn: job.mileageIn == null ? "" : String(job.mileageIn), promisedDate: job.promisedDate?.slice(0, 10) ?? "",
    leadStaffId: job.leadStaffId == null ? "" : String(job.leadStaffId),
  })
  const [f, setF] = useState(init)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setF(init()) }, [job]) // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(f) !== JSON.stringify(init())

  const save = async () => {
    setBusy(true)
    try {
      await updateGarageJob(job.jobId, {
        complaint: f.complaint, diagnosis: f.diagnosis, conditionNotes: f.conditionNotes, itemsLeft: f.itemsLeft, fuelLevel: f.fuelLevel,
        mileageIn: f.mileageIn === "" ? "" : Number(f.mileageIn), promisedDate: f.promisedDate, leadStaffId: f.leadStaffId,
      })
      toast({ title: "Job card saved" }); onDone()
    } catch (e: any) { toast({ title: "Could not save", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Card title="Intake & diagnosis" actions={!locked && dirty && (
      <Button size="sm" id="intake-save" onClick={save} disabled={busy} className="bg-teal-600 hover:bg-teal-700">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save
      </Button>)}>
      <F label="Customer's complaint"><Textarea id="in-complaint" rows={2} disabled={locked} value={f.complaint} onChange={(e) => setF({ ...f, complaint: e.target.value })} /></F>
      <F label="Diagnosis (what the mechanic found)"><Textarea id="in-diagnosis" rows={2} disabled={locked} value={f.diagnosis} placeholder="e.g. Front brake pads worn to the metal; discs need skimming" onChange={(e) => setF({ ...f, diagnosis: e.target.value })} /></F>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <F label="Mileage in (km)"><Input id="in-km" type="number" disabled={locked} value={f.mileageIn} onChange={(e) => setF({ ...f, mileageIn: e.target.value })} /></F>
        <F label="Fuel level">
          <NativeSelect id="in-fuel" disabled={locked} value={f.fuelLevel} onChange={(v) => setF({ ...f, fuelLevel: v })}>
            <option value="">—</option>{FUEL_LEVELS.map((x) => <option key={x}>{x}</option>)}
          </NativeSelect>
        </F>
        <F label="Promised for"><Input id="in-promised" type="date" disabled={locked} value={f.promisedDate} onChange={(e) => setF({ ...f, promisedDate: e.target.value })} /></F>
        <F label="Lead mechanic">
          <NativeSelect id="in-mechanic" disabled={locked} value={f.leadStaffId} onChange={(v) => setF({ ...f, leadStaffId: v })}>
            <option value="">Not yet</option>
            {staff.map((s) => <option key={s.genericStaffId} value={s.genericStaffId}>{`${s.firstName} ${s.lastName}`.trim()}</option>)}
          </NativeSelect>
        </F>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <F label="Condition seen at check-in"><Textarea id="in-condition" rows={2} disabled={locked} value={f.conditionNotes} onChange={(e) => setF({ ...f, conditionNotes: e.target.value })} /></F>
        <F label="Items left in the vehicle"><Textarea id="in-items" rows={2} disabled={locked} value={f.itemsLeft} onChange={(e) => setF({ ...f, itemsLeft: e.target.value })} /></F>
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------------------------------------
// Work lines
// ---------------------------------------------------------------------------------------------
type LineForm = {
  lineId: number | null; lineType: LineType; description: string; productId: string; serviceId: string; supplierId: string
  supplierName: string; quantity: string; unitPrice: string; unitCost: string; staffId: string; hourly: boolean
}
const emptyLine = (t: LineType): LineForm => ({
  lineId: null, lineType: t, description: "", productId: "", serviceId: "", supplierId: "", supplierName: "",
  quantity: "1", unitPrice: "", unitCost: "", staffId: "", hourly: false,
})

function LineEditor({ job, form, setForm, products, services, staff, suppliers, labourRate, onSaved }: {
  job: GarageJob; form: LineForm; setForm: (f: LineForm | null) => void; products: GenericProduct[]; services: GenericService[]
  staff: GenericStaff[]; suppliers: GenericSupplier[]; labourRate: number; onSaved: () => void
}) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const set = (p: Partial<LineForm>) => setForm({ ...form, ...p })
  const product = products.find((p) => String(p.genericProductId) === form.productId)
  // Already on this job's other lines (the server also counts other open jobs when the line is saved).
  const onThisJob = (pid: number) =>
    job.lines.filter((l) => l.lineType === "Part" && l.productId === pid && l.lineId !== form.lineId).reduce((t, l) => t + l.quantity, 0)
  const amount = (Number(form.quantity) || 0) * (Number(form.unitPrice) || 0)
  const extra = !!job.approvedAt && form.lineType !== "OwnerPart"

  const save = async () => {
    setBusy(true)
    try {
      let supplierId = form.supplierId ? Number(form.supplierId) : null
      if (form.lineType === "Outside" && !supplierId && form.supplierName.trim()) supplierId = await ensureSupplier(form.supplierName.trim())
      await saveGarageLine(job.jobId, {
        lineId: form.lineId, lineType: form.lineType, description: form.description.trim() || null,
        productId: form.productId ? Number(form.productId) : null, serviceId: form.serviceId ? Number(form.serviceId) : null,
        supplierId, quantity: Number(form.quantity) || 0, unitPrice: Number(form.unitPrice) || 0,
        unitCost: Number(form.unitCost) || 0, staffId: form.staffId ? Number(form.staffId) : null,
      })
      setForm(null); onSaved()
    } catch (e: any) { toast({ title: "Could not save the line", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <div className="rounded-md border border-teal-200 bg-teal-50/50 p-3 space-y-2" data-testid="line-editor">
      {form.lineId == null && (
        <div className="flex flex-wrap gap-1">
          {LINE_TYPES.map((t) => (
            <button key={t.value} type="button" id={`lt-${t.value}`} onClick={() => setForm({ ...emptyLine(t.value), staffId: form.staffId })}
              className={cn("rounded-md border px-2.5 py-1 text-xs", form.lineType === t.value ? "border-teal-600 bg-teal-600 text-white" : "bg-white hover:bg-slate-50")}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-slate-500">{LINE_TYPES.find((t) => t.value === form.lineType)?.hint}</p>

      {form.lineType === "Labour" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <F label="Service package (optional)" hint="From your Products & Services list; fills the name and price.">
            <NativeSelect id="ln-service" value={form.serviceId} onChange={(v) => {
              const s = services.find((x) => String(x.genericServiceId) === v)
              set({ serviceId: v, description: s ? s.serviceName : form.description, unitPrice: s ? String(s.defaultPrice ?? 0) : form.unitPrice, hourly: false, quantity: "1" })
            }}>
              <option value="">— Write it yourself —</option>
              {services.filter((s) => s.isActive && !/^(workmanship|outside work)$/i.test(s.serviceName)).map((s) =>
                <option key={s.genericServiceId} value={s.genericServiceId}>{s.serviceName}{s.defaultPrice ? ` · ${money(s.defaultPrice)}` : ""}</option>)}
            </NativeSelect>
          </F>
          <F label="Work"><Input id="ln-desc" value={form.description} placeholder="e.g. Replace front brake pads" onChange={(e) => set({ description: e.target.value })} /></F>
          <div className="flex items-center gap-3 text-sm sm:col-span-2">
            <label className="flex items-center gap-1.5"><input type="radio" className="accent-teal-600" checked={!form.hourly} onChange={() => set({ hourly: false, quantity: "1" })} /> Fixed price</label>
            <label className="flex items-center gap-1.5"><input type="radio" className="accent-teal-600" checked={form.hourly}
              onChange={() => set({ hourly: true, unitPrice: form.unitPrice || (labourRate ? String(labourRate) : "") })} /> By the hour</label>
          </div>
          {form.hourly ? (
            <div className="grid grid-cols-2 gap-2">
              <F label="Hours"><Input id="ln-qty" type="number" min={0} step="0.25" value={form.quantity} onChange={(e) => set({ quantity: e.target.value })} /></F>
              <F label="Rate per hour"><Input id="ln-price" type="number" min={0} value={form.unitPrice} onChange={(e) => set({ unitPrice: e.target.value })} /></F>
            </div>
          ) : (
            <F label="Price"><Input id="ln-price" type="number" min={0} value={form.unitPrice} onChange={(e) => set({ unitPrice: e.target.value })} /></F>
          )}
          <F label="Mechanic doing it">
            <NativeSelect id="ln-staff" value={form.staffId} onChange={(v) => set({ staffId: v })}>
              <option value="">The lead mechanic</option>
              {staff.map((s) => <option key={s.genericStaffId} value={s.genericStaffId}>{`${s.firstName} ${s.lastName}`.trim()}</option>)}
            </NativeSelect>
          </F>
        </div>
      )}

      {form.lineType === "Part" && (
        <div className="grid gap-2 sm:grid-cols-3">
          <F label="Part" className="sm:col-span-3">
            <NativeSelect id="ln-product" disabled={form.lineId != null} value={form.productId} onChange={(v) => {
              const p = products.find((x) => String(x.genericProductId) === v)
              set({ productId: v, description: p?.productName ?? "", unitPrice: p ? String(p.sellingPrice ?? 0) : "" })
            }}>
              <option value="">Choose a part from stock…</option>
              {products.map((p) => (
                <option key={p.genericProductId} value={p.genericProductId}>
                  {p.productName}{p.sku ? ` [${p.sku}]` : ""}{p.trackInventory ? ` · ${Number(p.currentStock) || 0} in stock` : ""}
                </option>
              ))}
            </NativeSelect>
          </F>
          {product && product.trackInventory && (
            <p className="sm:col-span-3 text-xs text-slate-600">
              In stock {product.currentStock}{onThisJob(product.genericProductId) ? `, ${onThisJob(product.genericProductId)} already on this job` : ""}.
              Parts held by other open jobs are checked when you add the line. Not in stock? Record the purchase (Purchases) first.
            </p>
          )}
          <F label="Quantity"><Input id="ln-qty" type="number" min={0} value={form.quantity} onChange={(e) => set({ quantity: e.target.value })} /></F>
          <F label="Price each"><Input id="ln-price" type="number" min={0} value={form.unitPrice} onChange={(e) => set({ unitPrice: e.target.value })} /></F>
          <F label="Amount"><div className="h-9 flex items-center text-sm font-medium">{money(amount)}</div></F>
        </div>
      )}

      {form.lineType === "OwnerPart" && (
        <div className="grid gap-2 sm:grid-cols-3">
          <F label="Part the customer brought" className="sm:col-span-2"><Input id="ln-desc" value={form.description} placeholder="e.g. Battery (customer's own)" onChange={(e) => set({ description: e.target.value })} /></F>
          <F label="Quantity"><Input id="ln-qty" type="number" min={0} value={form.quantity} onChange={(e) => set({ quantity: e.target.value })} /></F>
        </div>
      )}

      {form.lineType === "Outside" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <F label="Work done outside"><Input id="ln-desc" value={form.description} placeholder="e.g. Spraying of the front bumper" onChange={(e) => set({ description: e.target.value })} /></F>
          <F label="Outside shop (supplier)" hint="Pick one, or type a new name.">
            <div className="flex gap-1">
              <NativeSelect id="ln-supplier" value={form.supplierId} onChange={(v) => set({ supplierId: v, supplierName: "" })}>
                <option value="">New / type below</option>
                {suppliers.map((s) => <option key={s.genericSupplierId} value={s.genericSupplierId}>{s.supplierName}</option>)}
              </NativeSelect>
            </div>
            {!form.supplierId && <Input id="ln-supplier-name" className="mt-1" value={form.supplierName} placeholder="e.g. Yaw the sprayer" onChange={(e) => set({ supplierName: e.target.value })} />}
          </F>
          <F label="What they charge you" hint="Posted as an expense owed to them when the job is billed."><Input id="ln-cost" type="number" min={0} value={form.unitCost} onChange={(e) => set({ unitCost: e.target.value })} /></F>
          <F label="What you charge the customer"><Input id="ln-price" type="number" min={0} value={form.unitPrice} onChange={(e) => set({ unitPrice: e.target.value })} /></F>
        </div>
      )}

      {extra && form.lineId == null && (
        <p className="text-xs text-amber-700">The customer already approved the estimate: this line will wait for their approval of the extra work.</p>
      )}
      <div className="flex gap-2">
        <Button size="sm" id="ln-save" onClick={save} disabled={busy} className="bg-teal-600 hover:bg-teal-700">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} {form.lineId ? "Save line" : "Add line"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setForm(null)}>Close</Button>
      </div>
    </div>
  )
}

function LinesCard({ job, locked, settingsRate, onChanged }: { job: GarageJob; locked: boolean; settingsRate: number; onChanged: () => void }) {
  const { toast } = useToast()
  const [form, setForm] = useState<LineForm | null>(null)
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [services, setServices] = useState<GenericService[]>([])
  const [staff, setStaff] = useState<GenericStaff[]>([])
  const [suppliers, setSuppliers] = useState<GenericSupplier[]>([])

  useEffect(() => {
    getProducts().then((ps) => setProducts(ps.filter((p) => p.isActive && (p.itemType ?? "Product") === "Product"))).catch(() => undefined)
    getServices().then(setServices).catch(() => undefined)
    getStaff().then((s) => setStaff(s.filter((x) => x.isActive))).catch(() => undefined)
    getSuppliers().then(setSuppliers).catch(() => undefined)
  }, [])

  const edit = (l: GarageLine) => setForm({
    lineId: l.lineId, lineType: l.lineType, description: l.description, productId: l.productId ? String(l.productId) : "",
    serviceId: l.serviceId ? String(l.serviceId) : "", supplierId: l.supplierId ? String(l.supplierId) : "", supplierName: "",
    quantity: String(l.quantity), unitPrice: String(l.unitPrice), unitCost: String(l.unitCost), staffId: l.staffId ? String(l.staffId) : "",
    hourly: l.lineType === "Labour" && l.quantity !== 1,
  })
  const remove = async (l: GarageLine) => {
    if (!confirm(`Remove “${l.description}” from this job?`)) return
    try { await deleteGarageLine(job.jobId, l.lineId); onChanged() }
    catch (e: any) { toast({ title: "Could not remove", description: e?.message, variant: "destructive" }) }
  }
  const toggleDone = async (l: GarageLine) => {
    try { await setGarageLineDone(job.jobId, l.lineId, !l.done); onChanged() }
    catch (e: any) { toast({ title: "Could not update", description: e?.message, variant: "destructive" }) }
  }

  const row = (l: GarageLine) => {
    const free = l.lineType === "Part" && l.trackInventory ? Number(l.currentStock ?? 0) - Number(l.reservedElsewhere ?? 0) : null
    return (
      <tr key={l.lineId} className={cn("border-t", !l.approved && "bg-amber-50")} data-testid="job-line">
        <td className="p-2">
          <div className="font-medium text-slate-800">{l.description}</div>
          <div className="flex flex-wrap gap-1 text-[11px] text-slate-500">
            {l.lineType === "OwnerPart" && <span className="rounded bg-slate-100 px-1">Customer's own · no charge</span>}
            {l.lineType === "Outside" && <span className="rounded bg-slate-100 px-1">Outside: {l.supplierName ?? "—"} · cost {money(l.unitCost * l.quantity)}</span>}
            {l.lineType === "Labour" && l.quantity !== 1 && <span>{l.quantity} h × {money(l.unitPrice)}</span>}
            {l.lineType === "Part" && l.sku && <span>{l.sku}</span>}
            {free != null && !job.billedAt && <span className={free < l.quantity ? "text-rose-600" : ""}>stock {l.currentStock}, free for this job {free}</span>}
            {l.isExtra && <span className={cn("rounded px-1", l.approved ? "bg-emerald-50 text-emerald-700" : "bg-amber-100 text-amber-800")}>
              {l.approved ? "Extra, approved" : "Extra, waiting for approval"}</span>}
          </div>
        </td>
        <td className="p-2 text-xs text-slate-600 hidden sm:table-cell">{l.lineType === "Labour" ? (l.staffName ?? "Lead mechanic") : ""}</td>
        <td className="p-2 text-right whitespace-nowrap">{l.lineType === "Labour" ? "" : l.quantity}</td>
        <td className="p-2 text-right whitespace-nowrap">{l.lineType === "OwnerPart" ? "—" : money(l.amount)}</td>
        <td className="p-2 text-right whitespace-nowrap">
          {(l.lineType === "Labour" || l.lineType === "Outside") && (
            <button title={l.done ? "Done" : "Mark done"} onClick={() => toggleDone(l)} disabled={job.status === "Delivered" || job.status === "Cancelled"}
              className={cn("mr-1 rounded border p-1", l.done ? "border-emerald-500 bg-emerald-500 text-white" : "text-slate-300 hover:text-emerald-600")}>
              <Check className="h-3.5 w-3.5" /></button>
          )}
          {!locked && <>
            <button title="Change" onClick={() => edit(l)} className="rounded p-1 text-slate-400 hover:text-slate-700"><Pencil className="h-3.5 w-3.5" /></button>
            <button title="Remove" onClick={() => remove(l)} className="rounded p-1 text-slate-400 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
          </>}
        </td>
      </tr>
    )
  }
  const labour = job.lines.filter((l) => l.lineType === "Labour" || l.lineType === "Outside")
  const parts = job.lines.filter((l) => l.lineType === "Part" || l.lineType === "OwnerPart")
  const section = (title: string, ls: GarageLine[], add: LineType, empty: string) => (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
        {!locked && !form && <Button size="sm" variant="outline" id={`add-${add}`} onClick={() => setForm(emptyLine(add))}><Plus className="h-3.5 w-3.5" /> Add</Button>}
      </div>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <tbody>{ls.length ? ls.map(row) : <tr><td className="p-3 text-center text-xs text-slate-400">{empty}</td></tr>}</tbody>
        </table>
      </div>
    </div>
  )

  return (
    <Card title="Work and parts (the estimate)">
      {form && <LineEditor job={job} form={form} setForm={setForm} products={products} services={services} staff={staff}
        suppliers={suppliers} labourRate={settingsRate} onSaved={() => { onChanged(); getProducts().then((ps) => setProducts(ps.filter((p) => p.isActive && (p.itemType ?? "Product") === "Product"))).catch(() => undefined) }} />}
      {section("Services & labour", labour, "Labour", "No work added yet.")}
      {section("Parts", parts, "Part", "No parts added yet.")}
      {locked && job.billedAt && <p className="text-xs text-slate-500">The job is billed, so its lines are fixed.</p>}
    </Card>
  )
}

// ---------------------------------------------------------------------------------------------
// Money: totals, discounts, deposits / payments (split), bill, release
// ---------------------------------------------------------------------------------------------
type PayRow = { method: string; accountId: string; amount: string; reference: string }

function MoneyCard({ job, allowCredit, depositPct, serviceDays, onChanged, onPrintBill }: {
  job: GarageJob; allowCredit: boolean; depositPct: number; serviceDays: number | null; onChanged: () => void; onPrintBill: () => void
}) {
  const { toast } = useToast()
  const t = job.totals
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [disc, setDisc] = useState({ parts: String(job.partsDiscount || ""), labour: String(job.labourDiscount || "") })
  const [paying, setPaying] = useState<PayRow[] | null>(null)
  const [delivering, setDelivering] = useState(false)
  const [dv, setDv] = useState({ mileageOut: "", onCredit: false, nextServiceDate: "", nextServiceMileage: "", note: "" })
  const [busy, setBusy] = useState(false)
  const closed = job.status === "Delivered" || job.status === "Cancelled"
  const billed = !!job.billedAt

  useEffect(() => { getCashAccounts().then((a) => setAccounts(a.filter((x) => x.isActive))).catch(() => undefined) }, [])
  useEffect(() => { setDisc({ parts: String(job.partsDiscount || ""), labour: String(job.labourDiscount || "") }) }, [job.partsDiscount, job.labourDiscount])

  const firstAccount = () => String(accounts.find((a) => /cash/i.test(a.accountType) || /cash|till/i.test(a.accountName))?.genericCashAccountId ?? accounts[0]?.genericCashAccountId ?? "")
  const startPay = () => {
    const suggested = billed ? t.balance : Math.max(0, (t.suggestedDeposit || 0) - t.deposits)
    setPaying([{ method: "Cash", accountId: firstAccount(), amount: suggested > 0 ? String(suggested) : "", reference: "" }])
  }
  const payTotal = (paying ?? []).reduce((s, r) => s + (Number(r.amount) || 0), 0)

  const saveDiscounts = async () => {
    try { await updateGarageJob(job.jobId, { partsDiscount: Number(disc.parts) || 0, labourDiscount: Number(disc.labour) || 0 }); onChanged() }
    catch (e: any) { toast({ title: "Could not save the discount", description: e?.message, variant: "destructive" }) }
  }

  const pay = async () => {
    const rows = (paying ?? []).filter((r) => Number(r.amount) > 0)
    if (!rows.length) { toast({ title: "Enter an amount", variant: "destructive" }); return }
    if (rows.some((r) => !r.accountId)) { toast({ title: "Choose where each payment went (cash account)", variant: "destructive" }); return }
    setBusy(true)
    let done = 0
    try {
      for (const r of rows) {
        await payGarageJob(job.jobId, { amount: Number(r.amount), method: r.method, date: companyToday(), cashAccountId: Number(r.accountId), reference: r.reference || null })
        done++
      }
      toast({ title: billed ? "Payment recorded" : "Deposit recorded" })
      setPaying(null)
    } catch (e: any) {
      toast({ title: done ? `${done} of ${rows.length} payments recorded; the next failed` : "Could not record the payment", description: e?.message, variant: "destructive" })
    } finally { setBusy(false); onChanged() }
  }

  const bill = async () => {
    if (!confirm(`Bill this job for ${money(t.total)}?${t.deposits ? ` The deposit of ${money(t.deposits)} is taken off.` : ""} After billing, the work and parts can no longer change and the parts leave stock.`)) return
    setBusy(true)
    try {
      const r = await billGarageJob(job.jobId)
      toast({ title: r.saleId ? "Job billed" : "Job closed with no charge", description: r.saleId ? `Recorded as a sale (${job.jobNumber}).` : undefined })
      onChanged()
    } catch (e: any) { toast({ title: "Could not bill the job", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  const deliver = async () => {
    setBusy(true)
    try {
      await deliverGarageJob(job.jobId, {
        mileageOut: num(dv.mileageOut), onCredit: dv.onCredit, nextServiceDate: dv.nextServiceDate || null,
        nextServiceMileage: num(dv.nextServiceMileage), note: dv.note || null,
      })
      toast({ title: "Vehicle delivered" }); setDelivering(false); onChanged()
    } catch (e: any) { toast({ title: "Could not deliver", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  const line = (label: ReactNode, value: ReactNode, cls?: string) => (
    <div className={cn("flex justify-between gap-2 text-sm", cls)}><span>{label}</span><span>{value}</span></div>
  )

  return (
    <Card title="Money">
      <div className="space-y-1">
        {line("Services & labour", money(t.labour))}
        {line("Parts", money(t.parts))}
        {!billed && !closed ? (
          <div className="grid grid-cols-2 gap-2 py-1">
            <F label="Discount on labour"><Input id="disc-labour" type="number" min={0} value={disc.labour} onChange={(e) => setDisc({ ...disc, labour: e.target.value })} onBlur={saveDiscounts} /></F>
            <F label="Discount on parts"><Input id="disc-parts" type="number" min={0} value={disc.parts} onChange={(e) => setDisc({ ...disc, parts: e.target.value })} onBlur={saveDiscounts} /></F>
          </div>
        ) : <>
          {t.labourDiscount > 0 && line("Discount on labour", `− ${money(t.labourDiscount)}`)}
          {t.partsDiscount > 0 && line("Discount on parts", `− ${money(t.partsDiscount)}`)}
        </>}
        {t.tax > 0 && line(`Tax (${t.taxPct}%)`, money(t.tax))}
        {line(<b>Total</b>, <b data-testid="job-total">{money(t.total)}</b>, "border-t pt-1")}
        {t.pendingExtras > 0 && line("of which extra work waiting for approval", money(t.pendingExtras), "text-amber-700 text-xs")}
        {job.approvedTotal != null && line("Approved by the customer", money(job.approvedTotal), "text-xs text-slate-500")}
        {t.deposits > 0 && line("Deposits", `− ${money(t.deposits)}`)}
        {t.paid - t.deposits > 0 && line("Paid after the bill", `− ${money(t.paid - t.deposits)}`)}
        {line(<b>{billed ? "Balance owed" : "Still to pay"}</b>, <b className={t.balance > 0 ? "text-rose-600" : "text-emerald-700"} data-testid="job-balance">{money(t.balance)}</b>, "border-t pt-1")}
        {!billed && depositPct > 0 && t.suggestedDeposit > t.deposits && !closed &&
          <p className="text-xs text-slate-500">Usual deposit ({depositPct}%): {money(t.suggestedDeposit)}.</p>}
      </div>

      {job.payments.length > 0 && (
        <div className="rounded-md border divide-y text-sm">
          {job.payments.map((p) => (
            <div key={p.id} className="flex flex-wrap justify-between gap-2 px-3 py-1.5">
              <span>{p.kind === "Deposit" ? "Deposit" : "Payment"} · {fmtBusinessDate(p.date)} · {p.method}{p.reference ? ` (${p.reference})` : ""}</span>
              <span className="font-medium">{money(p.amount)}</span>
            </div>
          ))}
        </div>
      )}

      {paying && (
        <div className="rounded-md border bg-slate-50 p-3 space-y-2" data-testid="pay-form">
          <div className="text-xs text-slate-500">{billed ? "Payment on the bill" : "Deposit before the bill (kept for this customer and taken off the bill)"}. Split it over several ways of paying if needed.</div>
          {paying.map((r, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_1fr_auto] items-end">
              <F label="Paid by"><NativeSelect id={`pay-method-${i}`} value={r.method} onChange={(v) => setPaying(paying.map((x, k) => k === i ? { ...x, method: v } : x))}>
                {PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</NativeSelect></F>
              <F label="Into"><NativeSelect id={`pay-account-${i}`} value={r.accountId} onChange={(v) => setPaying(paying.map((x, k) => k === i ? { ...x, accountId: v } : x))}>
                <option value="">Choose…</option>{accounts.map((a) => <option key={a.genericCashAccountId} value={a.genericCashAccountId}>{a.accountName}</option>)}</NativeSelect></F>
              <F label="Amount"><Input id={`pay-amount-${i}`} type="number" min={0} value={r.amount} onChange={(e) => setPaying(paying.map((x, k) => k === i ? { ...x, amount: e.target.value } : x))} /></F>
              <F label="Reference"><Input value={r.reference} placeholder="MoMo ID…" onChange={(e) => setPaying(paying.map((x, k) => k === i ? { ...x, reference: e.target.value } : x))} /></F>
              {paying.length > 1 ? <button title="Remove" className="mb-2 text-slate-400 hover:text-rose-600" onClick={() => setPaying(paying.filter((_, k) => k !== i))}><X className="h-4 w-4" /></button> : <span />}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" id="pay-split" onClick={() => setPaying([...paying, { method: "Mobile Money", accountId: firstAccount(), amount: "", reference: "" }])}>
              <Plus className="h-3.5 w-3.5" /> Another way of paying</Button>
            <span className="flex-1 text-right text-sm">Total {money(payTotal)}</span>
            {billed && payTotal > t.balance && <span className="w-full text-right text-xs text-amber-700">More than the balance: the extra is kept as the customer's credit.</span>}
            <Button size="sm" id="pay-save" onClick={pay} disabled={busy} className="bg-teal-600 hover:bg-teal-700">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Record</Button>
            <Button size="sm" variant="ghost" onClick={() => setPaying(null)}>Close</Button>
          </div>
        </div>
      )}

      {delivering && (
        <div className="rounded-md border bg-slate-50 p-3 space-y-2" data-testid="deliver-form">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <F label="Mileage out (km)"><Input id="dv-km" type="number" min={0} value={dv.mileageOut} onChange={(e) => setDv({ ...dv, mileageOut: e.target.value })} /></F>
            <F label="Next service date" hint={serviceDays ? `Empty = in ${serviceDays} days` : "Optional"}><Input id="dv-nsd" type="date" value={dv.nextServiceDate} onChange={(e) => setDv({ ...dv, nextServiceDate: e.target.value })} /></F>
            <F label="Next service at (km)" hint="Optional"><Input id="dv-nsk" type="number" min={0} value={dv.nextServiceMileage} onChange={(e) => setDv({ ...dv, nextServiceMileage: e.target.value })} /></F>
          </div>
          <F label="Note (optional)"><Input id="dv-note" value={dv.note} placeholder="e.g. Old parts handed to the customer" onChange={(e) => setDv({ ...dv, note: e.target.value })} /></F>
          {t.balance > 0 && (allowCredit ? (
            <label className="flex items-center gap-2 text-sm text-amber-800">
              <input id="dv-credit" type="checkbox" className="accent-teal-600" checked={dv.onCredit} onChange={(e) => setDv({ ...dv, onCredit: e.target.checked })} />
              Customer will pay the {money(t.balance)} later (it goes to Customer balances)
            </label>
          ) : <p className="text-sm text-rose-700">{money(t.balance)} is still owed. Take the payment first: your Garage settings do not let vehicles leave on credit.</p>)}
          <div className="flex gap-2">
            <Button size="sm" id="dv-save" onClick={deliver} disabled={busy || (t.balance > 0 && !(allowCredit && dv.onCredit))} className="bg-emerald-600 hover:bg-emerald-700">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Release the vehicle</Button>
            <Button size="sm" variant="ghost" onClick={() => setDelivering(false)}>Close</Button>
          </div>
        </div>
      )}

      {!paying && !delivering && (
        <div className="flex flex-wrap gap-2">
          {job.status !== "Cancelled" && !(job.status === "Delivered" && t.balance <= 0) && !(billed && t.balance <= 0) && !(billed && !job.saleId) && (
            <Button size="sm" variant="outline" id="btn-pay" onClick={startPay}><Wallet className="h-4 w-4" /> {billed ? "Take payment" : "Take deposit"}</Button>
          )}
          {job.status === "Ready" && !billed && (
            <Button size="sm" id="btn-bill" onClick={bill} disabled={busy || t.pendingExtras > 0} className="bg-teal-600 hover:bg-teal-700"><Receipt className="h-4 w-4" /> Bill the job</Button>
          )}
          {job.status === "Ready" && billed && (
            <Button size="sm" id="btn-deliver" onClick={() => setDelivering(true)} className="bg-emerald-600 hover:bg-emerald-700"><Truck className="h-4 w-4" /> Deliver the vehicle</Button>
          )}
          {billed && <Button size="sm" variant="outline" onClick={onPrintBill}><Printer className="h-4 w-4" /> Print bill</Button>}
          {job.saleId && <Button size="sm" variant="ghost" asChild><Link href="/generic-sales">See it in Sales</Link></Button>}
        </div>
      )}
      {job.status !== "Ready" && !billed && !closed && <p className="text-xs text-slate-500">The bill is made when the job is Ready for pickup.</p>}
    </Card>
  )
}

// ---------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------
export default function GarageJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const jobId = Number(id)
  const { toast } = useToast()
  const settings = useGarageSettings()
  const business = useAuthStore((s) => s.activeFarmName) || "Garage"
  const [job, setJob] = useState<GarageJob | null | undefined>(undefined)
  const [staff, setStaff] = useState<GenericStaff[]>([])
  const [extrasNote, setExtrasNote] = useState("")
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    getGarageJob(jobId).then(setJob).catch((e) => { setJob(null); toast({ title: "Could not load the job card", description: e?.message, variant: "destructive" }) })
  }, [jobId, toast])
  useEffect(() => { load() }, [load])
  useEffect(() => { getStaff().then((s) => setStaff(s.filter((x) => x.isActive))).catch(() => undefined) }, [])

  const pendingExtras = useMemo(() => (job?.lines ?? []).filter((l) => !l.approved), [job])
  const locked = !job || job.status === "Delivered" || job.status === "Cancelled" || !!job.billedAt

  const approveExtras = async () => {
    setBusy(true)
    try { await approveGarageExtras(jobId, extrasNote || null); setExtrasNote(""); load() }
    catch (e: any) { toast({ title: "Could not approve", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  if (job === undefined) return <GarageShell title="Job card" settings={settings}><div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div></GarageShell>
  if (job === null) return <GarageShell title="Job card" settings={settings}><p className="text-sm text-slate-500">This job card was not found. <Link className="underline" href="/generic-garage">Back to the board</Link></p></GarageShell>

  const v = job.vehicle
  const Icon = v.vehicleType === "Motorbike" ? Bike : Car
  return (
    <GarageShell settings={settings} title={`Job ${job.jobNumber}`} subtitle={`${v.plateNumber} · ${vehicleTitle(v)}`}
      actions={<>
        <Button size="sm" variant="outline" onClick={() => printHtml(jobCardHtml(job, business))}><FileText className="h-4 w-4" /> Job card</Button>
        <Button size="sm" variant="outline" onClick={() => printHtml(estimateHtml(job, business, money, companyToday()))}><Printer className="h-4 w-4" /> Estimate</Button>
        {job.billedAt && <Button size="sm" variant="outline" onClick={() => printHtml(billHtml(job, business, money, settings?.invoiceNote))}><Receipt className="h-4 w-4" /> Bill</Button>}
      </>}>
      <section className="rounded-lg border bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex items-center gap-3 min-w-[220px] flex-1">
            <div className="rounded-full bg-teal-50 p-2.5"><Icon className="h-6 w-6 text-teal-700" /></div>
            <div>
              <div className="text-lg font-semibold text-slate-900">{v.plateNumber}</div>
              <div className="text-sm text-slate-600">{vehicleTitle(v)}{v.colour ? ` · ${v.colour}` : ""}{v.vin ? ` · VIN ${v.vin}` : ""}</div>
              <Link href={`/generic-garage/vehicles?open=${v.vehicleId}`} className="text-xs text-teal-700 hover:underline">Service history ({v.jobCount} visit{v.jobCount === 1 ? "" : "s"})</Link>
            </div>
          </div>
          <div className="min-w-[180px] text-sm">
            <div className="font-medium text-slate-800">{job.customerName}</div>
            <div className="text-slate-500">{job.customerPhone}</div>
          </div>
          <div className="text-sm text-right space-y-1">
            <StageBadge status={job.status} />
            <div className="text-xs text-slate-500">In {fmtBusinessDate(job.checkinDate)}{job.mileageIn != null ? ` at ${job.mileageIn.toLocaleString()} km` : ""}</div>
            {job.promisedDate && <div className="text-xs text-slate-500">Promised {fmtBusinessDate(job.promisedDate)}</div>}
            {job.deliveredDate && <div className="text-xs text-emerald-700">Delivered {fmtBusinessDate(job.deliveredDate)}{job.onCredit ? " (on credit)" : ""}</div>}
          </div>
        </div>
        {(job.comebackOfJobId || job.comebacks.length > 0) && (
          <div className="flex flex-wrap gap-2 text-xs">
            {job.comebackOfJobId && <Link href={`/generic-garage/jobs/${job.comebackOfJobId}`} className="rounded bg-fuchsia-100 px-2 py-1 text-fuchsia-800 hover:underline">
              {job.isWarranty ? "Warranty comeback" : "Comeback"} of {job.comebackOfJobNumber}</Link>}
            {job.comebacks.map((c) => <Link key={c.jobId} href={`/generic-garage/jobs/${c.jobId}`} className="rounded bg-rose-50 px-2 py-1 text-rose-700 hover:underline">
              Came back: {c.jobNumber}{c.isWarranty ? " (warranty)" : ""}</Link>)}
          </div>
        )}
        {job.warrantyUntil && <div className="text-xs text-slate-500">Warranty until {fmtBusinessDate(job.warrantyUntil)}{job.warrantyKm ? ` or ${job.warrantyKm.toLocaleString()} km` : ""}
          {job.nextServiceDate ? ` · next service ${fmtBusinessDate(job.nextServiceDate)}` : ""}{job.nextServiceMileage ? ` / ${job.nextServiceMileage.toLocaleString()} km` : ""}</div>}
        {job.cancelReason && <div className="text-sm text-rose-700">Cancelled: {job.cancelReason}</div>}
        <StageSteps status={job.status} />
        <MovePanel job={job} onDone={load} />
      </section>

      {pendingExtras.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2" data-testid="extras-banner">
          <div className="text-sm text-amber-900">
            <b>Extra work waiting for the customer's approval</b> ({money(job.totals.pendingExtras)}):{" "}
            {pendingExtras.map((l) => l.description).join(", ")}. The job cannot go to quality check or be billed until they say yes (or you remove it).
          </div>
          <div className="flex flex-wrap gap-2">
            <Input id="extras-note" className="max-w-sm bg-white" value={extrasNote} placeholder="How did they approve? (phone, in person…)" onChange={(e) => setExtrasNote(e.target.value)} />
            <Button size="sm" id="extras-approve" onClick={approveExtras} disabled={busy} className="bg-amber-600 hover:bg-amber-700">
              <CheckCircle2 className="h-4 w-4" /> Customer approved the extra work</Button>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4 min-w-0">
          <LinesCard job={job} locked={locked} settingsRate={settings?.labourRate ?? 0} onChanged={load} />
          <IntakeCard job={job} staff={staff} locked={job.status === "Delivered" || job.status === "Cancelled"} onDone={load} />
        </div>
        <div className="space-y-4">
          <MoneyCard job={job} allowCredit={!!settings?.allowCredit} depositPct={settings?.depositPct ?? 0} serviceDays={settings?.serviceDays ?? null}
            onChanged={load} onPrintBill={() => printHtml(billHtml(job, business, money, settings?.invoiceNote))} />
          <Card title="History">
            <ol className="space-y-2 text-sm" data-testid="job-history">
              {[...job.history].reverse().map((h, i) => (
                <li key={i} className="border-l-2 border-teal-200 pl-3">
                  <div className="text-slate-800">
                    {h.to ? <>{h.from ? `${stageOf(h.from).label} → ` : ""}<b>{stageOf(h.to).label}</b></> : null}
                    {h.note ? <span className={h.to ? "text-slate-600" : ""}>{h.to ? ": " : ""}{h.note}</span> : null}
                  </div>
                  <div className="text-[11px] text-slate-400">{when(h.at)}{h.by ? ` · ${h.by}` : ""}</div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
      <div className="h-[calc(4.5rem+env(safe-area-inset-bottom))] lg:h-0" />
    </GarageShell>
  )
}
