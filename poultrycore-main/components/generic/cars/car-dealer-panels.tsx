"use client"

// Phase 4 (724-727): the parts of one car's page that act on the Generic engine. Every action calls one
// database function (lib/api/generic-car-dealer.ts) that checks the rules and posts the money in one
// transaction; these panels only collect what the user chose and show what came back.
//
//   CarActions        Move stage, Unavailable / Available, Reserve, Write off, Buyer return, Move project
//   PrepTab           inspections, preparation tasks, stage history
//   ProfitPanel       actual (sold) or estimated (in stock) profit for this car
//   UnitCostsPanel    additional inventory costs (capitalised into the car) and direct vehicle expenses
//   ReleasePanel      release / delivery with the release rules (balance, approval, documents)

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Ban, CalendarClock, CheckCircle2, FolderInput, Loader2, MoveRight, Plus, Receipt, RotateCcw, ShieldAlert, Trash2 } from "lucide-react"
import { F, Warnings } from "./car-shell"
import { Section } from "./vehicle-fields"
import { useCarSettings } from "./use-car-settings"
import { AddInventoryCostDialog } from "@/components/generic/inventory-costs/add-inventory-cost-dialog"
import type { GenericCashAccount } from "@/lib/api/generic"
import type { CarVehicleDetail } from "@/lib/api/generic-cars"
import {
  addCarExpense, approveCarRelease, getCarPermissions, getCarProfit, releaseCar, reserveCar, returnCarFromCustomer,
  saveCarInspection, saveCarPrepTask, setCarAvailability, setCarStage, transferCarProject, writeOffCar,
  type CarPermissions, type CarProfit,
} from "@/lib/api/generic-car-dealer"
import { getProjectOptions, type ProjectOption } from "@/lib/api/generic-projects"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { DOC_TYPES, carTitle, nextStage, STATUSES } from "@/lib/generic/cars"
import { carSellCheck } from "@/lib/generic/car-sell-check"
import { addCarDocument } from "@/lib/api/generic-cars"
import { uploadExpenseReceipt } from "@/lib/api/receipt-upload"
import { getUserContext } from "@/lib/api/config"
import { companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

type Run = (what: string, fn: () => Promise<unknown>, ok?: string) => Promise<void>
type Fmt = (n: number) => string
const n = (s: string) => Number(s) || 0
const today = () => companyToday()

/** Stages a user moves a car through by hand; reserve, sell, release, return and write-off have their own actions. */
export const STAGE_STEPS = ["Ordered", "AwaitingShipment", "InTransit", "AtPort", "Clearing", "Received", "InPrep", "Available", "Withdrawn"] as const
const stageLabel = (s: string) => STATUSES.find((x) => x.value === s)?.label ?? s

export function useCarPermissions(): CarPermissions | null {
  const [p, setP] = useState<CarPermissions | null>(null)
  useEffect(() => { getCarPermissions().then(setP).catch(() => setP({ canSeeCost: false, canOverride: false, isAdmin: false })) }, [])
  return p
}

function AccountPick({ accounts, value, onChange, label = "Account" }: { accounts: GenericCashAccount[]; value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <F label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent>
      </Select>
    </F>
  )
}

const METHODS = ["Cash", "Bank", "MoMo", "Cheque"]
function MethodPick({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <F label="Paid by">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>{METHODS.map((m) => <SelectItem key={m} value={m}>{m === "Bank" ? "Bank transfer" : m === "MoMo" ? "Mobile money" : m}</SelectItem>)}</SelectContent>
      </Select>
    </F>
  )
}

/** A dialog shell: title, body, Cancel + one action that runs through the page's `run`. */
export function ActDialog({ title, note, onClose, children, action, onAct, disabled, danger }: {
  title: string; note?: ReactNode; onClose: () => void; children: ReactNode; action: string; onAct: () => Promise<void>; disabled?: boolean; danger?: boolean
}) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {note && <DialogDescription>{note}</DialogDescription>}
        </DialogHeader>
        <div className="space-y-3">{children}</div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant={danger ? "destructive" : "default"} disabled={busy || disabled}
            onClick={async () => { setBusy(true); try { await onAct() } finally { setBusy(false) } }}>
            {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}{action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ================================================================ actions
type ActKind = "stage" | "availability" | "reserve" | "writeoff" | "return" | "project" | null

export function CarActions({ car, accounts, run, fmt }: { car: CarVehicleDetail; accounts: GenericCashAccount[]; run: Run; fmt: Fmt }) {
  const [open, setOpen] = useState<ActKind>(null)
  const settings = useCarSettings()
  const { enabled: projectsOn } = useProjectsEnabled()
  if (!car.linked || car.ownership === "Consignment") return null
  // a written-off (or returned) car is out of stock: nothing more can be done to it, so nothing is offered
  if (["WrittenOff", "Returned"].includes(car.status)) return null
  const sold = ["SoldPendingDvla", "Delivered"].includes(car.status)
  const owned = car.stockOwnership === "Owned" || (car.ownership === "Owned" && !sold)
  // a car on the way can be reserved without its stage saying so
  const reserved = car.status === "Reserved" || !!car.reservation
  // the server reserves only a car it would sell (725): the button follows the same rule
  const canReserve = carSellCheck(car, settings?.sellStages).canSell
  const close = () => setOpen(null)
  const act = (what: string, fn: () => Promise<unknown>, ok: string) => run(what, async () => { await fn(); close() }, ok)

  return (
    <div className="flex flex-wrap items-center gap-2">
      {car.reservation && !sold && (
        <span className="rounded-md border border-violet-200 bg-violet-50 px-3 py-1 text-sm text-violet-900" data-testid="car-reserved-note">
          Reserved for {car.reservation.customerName} ({car.reservation.reservationNumber}){car.reservation.expiryDate ? ` until ${car.reservation.expiryDate}` : ""}.{" "}
          <Link className="underline" href="/generic-cars/reservations">Open reservations</Link>
        </span>
      )}
      {owned && !sold && car.status !== "Reserved" && <Button size="sm" variant="outline" onClick={() => setOpen("stage")}><MoveRight className="h-4 w-4 mr-1" /> Move stage</Button>}
      {owned && !sold && !reserved && canReserve && settings?.allowReservations !== false && (
        <Button size="sm" variant="outline" onClick={() => setOpen("reserve")}><CalendarClock className="h-4 w-4 mr-1" /> Reserve</Button>
      )}
      {owned && !sold && car.status !== "Reserved" && (
        <Button size="sm" variant="outline" onClick={() => car.availability === "Unavailable"
          ? act("Could not change availability", () => setCarAvailability(car.genericCarVehicleId, { unavailable: false }), "Available for sale again")
          : setOpen("availability")}>
          <Ban className="h-4 w-4 mr-1" /> {car.availability === "Unavailable" ? "Make available again" : "Mark unavailable"}
        </Button>
      )}
      {owned && !sold && projectsOn && <Button size="sm" variant="outline" onClick={() => setOpen("project")}><FolderInput className="h-4 w-4 mr-1" /> Move to project</Button>}
      {sold && <Button size="sm" variant="outline" onClick={() => setOpen("return")}><RotateCcw className="h-4 w-4 mr-1" /> Buyer returns the car</Button>}
      {owned && !sold && car.status !== "Reserved" && <Button size="sm" variant="outline" className="text-rose-600" onClick={() => setOpen("writeoff")}><Trash2 className="h-4 w-4 mr-1" /> Write off</Button>}

      {open === "stage" && <StageDialog car={car} onClose={close} act={act} />}
      {open === "availability" && <AvailabilityDialog car={car} onClose={close} act={act} />}
      {open === "reserve" && <ReserveDialog car={car} accounts={accounts} onClose={close} act={act} fmt={fmt} />}
      {open === "writeoff" && <WriteOffDialog car={car} onClose={close} act={act} />}
      {open === "return" && <ReturnDialog car={car} accounts={accounts} onClose={close} act={act} />}
      {open === "project" && <ProjectDialog car={car} onClose={close} act={act} />}
    </div>
  )
}

type Act = (what: string, fn: () => Promise<unknown>, ok: string) => Promise<void>

function StageDialog({ car, onClose, act }: { car: CarVehicleDetail; onClose: () => void; act: Act }) {
  const settings = useCarSettings()
  const [stage, setStage] = useState<string>(nextStage(car.status))
  const [date, setDate] = useState(today())
  const [location, setLocation] = useState(car.location ?? "")
  const [note, setNote] = useState("")
  const [ship, setShip] = useState({ eta: car.eta ?? "", blNumber: car.blNumber ?? "", vesselName: car.vesselName ?? "", containerNo: car.containerNo ?? "", clearingAgent: car.clearingAgent ?? "", icumsRef: car.icumsRef ?? "" })
  const [file, setFile] = useState<File | null>(null)
  const [docType, setDocType] = useState("Bill of Lading")
  const onShip = ["AwaitingShipment", "InTransit", "AtPort"].includes(stage)
  const atCustoms = ["AtPort", "Clearing", "Received"].includes(stage)
  const same = stage === car.status
  // only what is on screen and was changed is sent
  const changed = Object.fromEntries(Object.entries(ship).filter(([k, v]) =>
    v.trim() !== "" && v !== ((car as unknown as Record<string, unknown>)[k] ?? "")
    && (["clearingAgent", "icumsRef"].includes(k) ? atCustoms : onShip)))
  const nothing = same && (location.trim() === "" || location.trim() === (car.location ?? "")) && Object.keys(changed).length === 0
  async function move() {
    let path: string | null = null
    if (file) {
      const farmId = getUserContext().farmId
      if (!farmId) throw new Error("No company selected.")
      const up = await uploadExpenseReceipt(file, farmId)
      if (!up.success || !up.path) throw new Error(up.message ?? "The document did not upload, so the car was not moved.")
      path = up.path
    }
    await setCarStage(car.genericCarVehicleId, stage, { date, location: location.trim() || null, note: note || null, ...changed })
    if (path) await addCarDocument(car.genericCarVehicleId, { docType, title: null, fileUrl: path })
  }
  return (
    <ActDialog title={`Move ${car.stockNumber} to another stage`} onClose={onClose} action="Move"
      note="Stages are where the car is. Moving a car to Received, In prep or Available means it is physically here; it never changes who owns it or its cost."
      disabled={nothing || !date}
      onAct={() => act("Could not move the car", move, same ? "Saved" : `Moved to ${stageLabel(stage)}`)}>
      <p className="text-sm text-slate-600">Now at: <b>{stageLabel(car.status)}</b>{car.location ? ` · ${car.location}` : ""}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <F label="Move to" hint={nothing ? "The car is already at this stage: choose another one, or a new location" : undefined}>
          <Select value={stage} onValueChange={setStage}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{STAGE_STEPS.map((s) => <SelectItem key={s} value={s}>{stageLabel(s)}</SelectItem>)}</SelectContent>
          </Select>
        </F>
        <F label="Date it moved"><Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></F>
        <F label="Location">
          <Input list="car-locations" value={location} onChange={(e) => setLocation(e.target.value)} />
          <datalist id="car-locations">{(settings?.locations ?? []).map((l) => <option key={l} value={l} />)}</datalist>
        </F>
        <F label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></F>
        {onShip && (<>
          <F label="Expected arrival (ETA)"><Input type="date" value={ship.eta} onChange={(e) => setShip({ ...ship, eta: e.target.value })} /></F>
          <F label="Vessel"><Input value={ship.vesselName} onChange={(e) => setShip({ ...ship, vesselName: e.target.value })} /></F>
          <F label="Bill of lading no."><Input value={ship.blNumber} onChange={(e) => setShip({ ...ship, blNumber: e.target.value })} /></F>
          <F label="Container no."><Input value={ship.containerNo} onChange={(e) => setShip({ ...ship, containerNo: e.target.value })} /></F>
        </>)}
        {atCustoms && (<>
          <F label="Clearing agent"><Input value={ship.clearingAgent} onChange={(e) => setShip({ ...ship, clearingAgent: e.target.value })} /></F>
          <F label="Customs entry / ICUMS no."><Input value={ship.icumsRef} onChange={(e) => setShip({ ...ship, icumsRef: e.target.value })} /></F>
        </>)}
        <F label="Document (optional)" hint="A photo or scan: JPG, PNG or WebP"><Input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></F>
        {file && (
          <F label="What the document is">
            <Select value={docType} onValueChange={setDocType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{DOC_TYPES.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
            </Select>
          </F>
        )}
      </div>
    </ActDialog>
  )
}

function AvailabilityDialog({ car, onClose, act }: { car: CarVehicleDetail; onClose: () => void; act: Act }) {
  const [reason, setReason] = useState("")
  const [damage, setDamage] = useState("")
  return (
    <ActDialog title="Mark the car unavailable" onClose={onClose} action="Mark unavailable" disabled={!reason.trim()}
      note="Use this for a car that cannot be sold for now (waiting for parts, a dispute, police check). It stays our stock at the same cost; no money moves."
      onAct={() => act("Could not change availability", () => setCarAvailability(car.genericCarVehicleId, { unavailable: true, reason, damage: damage || null }), "Marked unavailable")}>
      <F label="Why *"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></F>
      <F label="Damage (optional)"><Input value={damage} onChange={(e) => setDamage(e.target.value)} /></F>
    </ActDialog>
  )
}

function ReserveDialog({ car, accounts, onClose, act, fmt }: { car: CarVehicleDetail; accounts: GenericCashAccount[]; onClose: () => void; act: Act; fmt: Fmt }) {
  const settings = useCarSettings()
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [price, setPrice] = useState(car.askingPrice ? String(car.askingPrice) : "")
  const [expiry, setExpiry] = useState("")
  const [deposit, setDeposit] = useState("")
  const [method, setMethod] = useState("Cash")
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].genericCashAccountId) : "")
  const minPct = settings?.minDepositPct ?? 0
  const required = minPct > 0 && n(price) > 0 ? Math.round(n(price) * minPct) / 100 : 0
  return (
    <ActDialog title={`Reserve ${carTitle(car)}`} onClose={onClose} action="Reserve" disabled={!name.trim() || (n(deposit) > 0 && !accountId)}
      note="The car is held for this customer until the reservation ends. A deposit is the customer's money (a credit), not a sale: it is applied when the car is sold, or refunded / kept if the reservation is cancelled."
      onAct={() => act("Could not reserve", () => reserveCar({
        vehicleId: car.genericCarVehicleId, customer: { name, phone: phone || null }, agreedPrice: n(price) || null,
        expiryDate: expiry || null, depositRequired: required || null,
        deposit: n(deposit) > 0 ? { amount: n(deposit), cashAccountId: Number(accountId), paymentMethod: method, date: today() } : null,
      }), "Car reserved")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <F label="Customer name *"><Input value={name} onChange={(e) => setName(e.target.value)} /></F>
        <F label="Phone"><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></F>
        <F label="Agreed price"><Input type="number" value={price} onChange={(e) => setPrice(e.target.value)} /></F>
        <F label="Held until" hint={`Empty = ${settings?.reservationDays ?? 7} days`}><Input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></F>
        <F label="Deposit now" hint={required > 0 ? `Usual deposit: ${fmt(required)} (${minPct}%)` : undefined}><Input type="number" value={deposit} onChange={(e) => setDeposit(e.target.value)} /></F>
        <MethodPick value={method} onChange={setMethod} /><AccountPick accounts={accounts} value={accountId} onChange={setAccountId} label="Deposit goes into account" />
      </div>
    </ActDialog>
  )
}

// stock movements have no flood reason of their own: it is posted as damage, and the details say Flood
const WRITE_OFF_REASONS = [
  { value: "Damaged", label: "Damaged beyond sale" }, { value: "Flood", label: "Flood" }, { value: "Theft", label: "Stolen" }, { value: "Missing", label: "Missing" },
  { value: "RecordingError", label: "Recorded by mistake" }, { value: "OtherCorrection", label: "Other" },
]
function WriteOffDialog({ car, onClose, act }: { car: CarVehicleDetail; onClose: () => void; act: Act }) {
  const [code, setCode] = useState("Damaged")
  const [reason, setReason] = useState("")
  const [date, setDate] = useState(today())
  return (
    <ActDialog title={`Write off ${car.stockNumber}`} onClose={onClose} action="Write off" danger disabled={!reason.trim()}
      note="The car leaves stock as a loss (never as a sale). Its full cost becomes a write-off expense; no cash moves and no customer or supplier balance changes."
      onAct={() => act("Could not write off", () => writeOffCar(car.genericCarVehicleId, { reasonCode: code === "Flood" ? "Damaged" : code, reason: code === "Flood" ? `Flood: ${reason.trim()}` : reason, date }), "Car written off")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <F label="What happened">
          <Select value={code} onValueChange={setCode}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{WRITE_OFF_REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
          </Select>
        </F>
        <F label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></F>
      </div>
      <F label="Details *"><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Police report no., accident details…" /></F>
    </ActDialog>
  )
}

function ReturnDialog({ car, accounts, onClose, act }: { car: CarVehicleDetail; accounts: GenericCashAccount[]; onClose: () => void; act: Act }) {
  const [reason, setReason] = useState("")
  const [handling, setHandling] = useState<"Credit" | "Refund">("Credit")
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].genericCashAccountId) : "")
  const [condition, setCondition] = useState("Good")
  const [damage, setDamage] = useState("")
  const released = car.status === "Delivered"
  const [back, setBack] = useState(false)
  return (
    <ActDialog title={`${car.sale?.buyerName ?? "The buyer"} returns ${car.stockNumber}`} onClose={onClose} action="Take the car back"
      disabled={!reason.trim() || (handling === "Refund" && !accountId) || (released && !back)}
      note="The sale line is returned: the car comes back into stock at the same cost, and what the buyer paid becomes a credit or is refunded."
      onAct={() => act("Could not return the car", () => returnCarFromCustomer(car.genericCarVehicleId, {
        reason, handling, cashAccountId: handling === "Refund" ? Number(accountId) : null, condition,
        damage: condition === "Damaged" ? damage.trim() || null : null, date: today(), afterRelease: released,
      }), "Car back in stock")}>
      <F label="Why *"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></F>
      <div className="grid gap-3 sm:grid-cols-2">
        <F label="What the buyer paid">
          <Select value={handling} onValueChange={(v) => setHandling(v as "Credit" | "Refund")}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="Credit">Keep as their credit</SelectItem><SelectItem value="Refund">Refund it now</SelectItem></SelectContent>
          </Select>
        </F>
        {handling === "Refund" && <AccountPick accounts={accounts} value={accountId} onChange={setAccountId} label="Refund from" />}
        <F label="Condition">
          <Select value={condition} onValueChange={setCondition}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="Good">Good: back on sale</SelectItem><SelectItem value="Damaged">Damaged: not for sale yet</SelectItem></SelectContent>
          </Select>
        </F>
        {condition === "Damaged" && <F label="What is damaged" hint="Shown on the car's page"><Input value={damage} onChange={(e) => setDamage(e.target.value)} placeholder="e.g. scratch on the door" /></F>}
      </div>
      {released && <label className="flex items-center gap-2 text-sm"><Checkbox checked={back} onCheckedChange={(x) => setBack(x === true)} /> The car was released; I confirm it is back in our yard.</label>}
    </ActDialog>
  )
}

function ProjectDialog({ car, onClose, act }: { car: CarVehicleDetail; onClose: () => void; act: Act }) {
  const [projects, setProjects] = useState<ProjectOption[]>([])
  const [to, setTo] = useState("general")
  const [reason, setReason] = useState("")
  useEffect(() => { getProjectOptions().then(setProjects).catch(() => {}) }, [])
  return (
    <ActDialog title={`Move ${car.stockNumber} to a project or contract`} onClose={onClose} action="Move" disabled={!reason.trim()}
      note="The car and its cost move together; nothing is sold or bought, and no cash moves."
      onAct={() => act("Could not move the car", () => transferCarProject(car.genericCarVehicleId, { toProjectId: to === "general" ? null : Number(to), reason, date: today() }), "Car moved")}>
      <F label="Move to">
        <Select value={to} onValueChange={setTo}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="general">General (no project)</SelectItem>
            {projects.map((p) => <SelectItem key={p.projectId} value={String(p.projectId)}>{p.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </F>
      <F label="Why *"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></F>
    </ActDialog>
  )
}

// ================================================================ preparation
const PREP_STATUSES = ["Pending", "InProgress", "Completed", "Cancelled"] as const
export function PrepTab({ car, run }: { car: CarVehicleDetail; run: Run }) {
  const inspections = (car.inspections ?? []) as Record<string, any>[]
  const tasks = (car.prepTasks ?? []) as Record<string, any>[]
  const stages = (car.stages ?? []) as Record<string, any>[]
  const [ins, setIns] = useState({ inspector: "", condition: "Good", mileage: "", damage: "", repairsNeeded: "", safetyNotes: "" })
  const [task, setTask] = useState({ task: "", assignedTo: "", dueDate: "" })
  const id = car.genericCarVehicleId
  return (
    <div className="space-y-4">
      <Section title="Inspections" note="What the car was like when it came in and after repairs. Inspections never change its cost.">
        <div className="grid gap-3 sm:grid-cols-3">
          <F label="Inspector"><Input value={ins.inspector} onChange={(e) => setIns({ ...ins, inspector: e.target.value })} /></F>
          <F label="Condition">
            <Select value={ins.condition} onValueChange={(v) => setIns({ ...ins, condition: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{["Excellent", "Good", "Fair", "Poor"].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </F>
          <F label="Mileage"><Input type="number" value={ins.mileage} onChange={(e) => setIns({ ...ins, mileage: e.target.value })} /></F>
          <F label="Damage found"><Input value={ins.damage} onChange={(e) => setIns({ ...ins, damage: e.target.value })} /></F>
          <F label="Repairs needed"><Input value={ins.repairsNeeded} onChange={(e) => setIns({ ...ins, repairsNeeded: e.target.value })} /></F>
          <F label="Safety notes"><Input value={ins.safetyNotes} onChange={(e) => setIns({ ...ins, safetyNotes: e.target.value })} /></F>
        </div>
        <div className="flex justify-end">
          <Button size="sm" onClick={() => run("Could not save the inspection", async () => {
            await saveCarInspection(id, { ...ins, mileage: ins.mileage ? Number(ins.mileage) : null, inspectionDate: today(), completedDate: today() })
            setIns({ inspector: "", condition: "Good", mileage: "", damage: "", repairsNeeded: "", safetyNotes: "" })
          }, "Inspection saved")}><Plus className="h-4 w-4 mr-1" /> Save inspection</Button>
        </div>
        {inspections.length > 0 && (
          <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Date</th><th>Inspector</th><th>Condition</th><th>Mileage</th><th>Damage / repairs</th></tr></thead>
            <tbody>{inspections.map((i) => (
              <tr key={i.inspectionId} className="border-t"><td className="py-1">{i.inspectionDate}</td><td>{i.inspector ?? "—"}</td><td>{i.condition ?? "—"}</td>
                <td>{i.mileage ?? "—"}</td><td>{[i.damage, i.repairsNeeded].filter(Boolean).join(" · ") || "—"}</td></tr>
            ))}</tbody></table>
        )}
      </Section>

      <Section title="Preparation tasks" note="Cleaning, repairs, registration… A repair bill is recorded as a vehicle cost on the Costs tab, not here.">
        <div className="grid gap-3 sm:grid-cols-[1fr_200px_160px_auto] items-end">
          <F label="Task"><Input value={task.task} onChange={(e) => setTask({ ...task, task: e.target.value })} placeholder="e.g. Replace front tyres" /></F>
          <F label="Assigned to"><Input value={task.assignedTo} onChange={(e) => setTask({ ...task, assignedTo: e.target.value })} /></F>
          <F label="Due"><Input type="date" value={task.dueDate} onChange={(e) => setTask({ ...task, dueDate: e.target.value })} /></F>
          <Button size="sm" disabled={!task.task.trim()} onClick={() => run("Could not add the task", async () => {
            await saveCarPrepTask(id, { ...task, dueDate: task.dueDate || null, status: "Pending" }); setTask({ task: "", assignedTo: "", dueDate: "" })
          }, "Task added")}><Plus className="h-4 w-4 mr-1" /> Add</Button>
        </div>
        {tasks.length > 0 && (
          <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Task</th><th>Assigned</th><th>Due</th><th>Status</th></tr></thead>
            <tbody>{tasks.map((t) => (
              <tr key={t.prepTaskId} className={cn("border-t", t.status === "Completed" && "text-slate-400")}>
                <td className="py-1">{t.task}</td><td>{t.assignedTo ?? "—"}</td><td>{t.dueDate ?? "—"}</td>
                <td className="w-44">
                  <Select value={t.status} onValueChange={(s) => run("Could not update the task", () => saveCarPrepTask(id, {
                    taskId: t.prepTaskId, task: t.task, assignedTo: t.assignedTo, dueDate: t.dueDate, notes: t.notes, status: s, completedDate: s === "Completed" ? today() : null,
                  }), "Task updated")}>
                    <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                    <SelectContent>{PREP_STATUSES.map((s) => <SelectItem key={s} value={s}>{s === "InProgress" ? "In progress" : s}</SelectItem>)}</SelectContent>
                  </Select>
                </td>
              </tr>
            ))}</tbody></table>
        )}
      </Section>

      <Section title="Stage history">
        {stages.length === 0 ? <p className="text-sm text-slate-500">No moves recorded yet.</p> : (
          <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Date</th><th>Recorded</th><th>From</th><th>To</th><th>Location</th><th>Note</th><th>By</th></tr></thead>
            <tbody>{stages.map((s, i) => (
              <tr key={i} className="border-t"><td className="py-1 whitespace-nowrap">{s.date ?? String(s.at ?? "").slice(0, 10)}</td><td className="whitespace-nowrap text-xs text-slate-500">{String(s.at ?? "").slice(0, 16).replace("T", " ")}</td>
                <td>{s.from ? stageLabel(s.from) : "—"}</td><td>{s.from === s.to ? `${stageLabel(s.to)} (details updated)` : stageLabel(s.to)}</td><td>{s.location ?? "—"}</td><td>{s.note ?? ""}</td><td className="text-xs text-slate-500">{s.by ?? ""}</td></tr>
            ))}</tbody></table>
        )}
      </Section>
    </div>
  )
}

// ================================================================ profitability
export function ProfitPanel({ car, fmt }: { car: CarVehicleDetail; fmt: Fmt }) {
  const [p, setP] = useState<CarProfit | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { getCarProfit(car.genericCarVehicleId).then(setP).catch((e) => setErr(e?.message ?? "error")) }, [car.genericCarVehicleId, car.status])
  if (err) return <p className="text-sm text-rose-600">{err}</p>
  if (!p) return <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
  const m = (v: number | null | undefined) => (v == null ? "—" : fmt(v))
  const hidden = p.completeCost == null && p.cogs == null
  if (hidden) return <p className="rounded-md border bg-white px-3 py-6 text-center text-sm text-slate-500">Cost and profit are shown only to people allowed to see cost.</p>
  return (
    <div className="space-y-4">
      {p.kind === "Actual" ? (
        <Section title="Actual result of the sale" note={`Sold ${p.saleDate} to ${p.buyer}. Cost of sale comes from the car's own cost layers; late costs added after the sale are included.`}>
          <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
            <Box k="Revenue (net of tax)" v={m(p.revenue)} />
            <Box k="Cost of the car" v={m(p.cogs)} />
            <Box k="Gross profit" v={m(p.grossProfit)} strong tone={(p.grossProfit ?? 0) < 0 ? "text-rose-600" : "text-emerald-700"} />
            <Box k="Margin" v={p.marginPct == null ? "—" : `${p.marginPct}%`} />
            <Box k="Purchase price" v={m(p.purchase)} />
            <Box k="Additional costs" v={m(p.additional)} />
            <Box k="Direct expenses + commission" v={m((p.directExpenses ?? 0) + (p.commission ?? 0))} />
            <Box k="Profit after direct costs" v={m(p.profitAfterDirect)} strong tone={(p.profitAfterDirect ?? 0) < 0 ? "text-rose-600" : "text-emerald-700"} />
          </div>
          <p className="text-xs text-slate-500">Paid {m(p.salePaid)} · still owed {m(p.saleBalance)}. Owed money does not change the profit.</p>
        </Section>
      ) : (
        <Section title="Estimated profit (not sold yet)" note={p.note}>
          <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
            <Box k="Asking price" v={m(p.askingPrice)} />
            <Box k="Complete cost so far" v={m(p.completeCost)} />
            <Box k="Direct expenses" v={m(p.directExpenses)} />
            <Box k="Estimated profit" v={m(p.estimatedProfitAfterDirect)} strong tone={(p.estimatedProfitAfterDirect ?? 0) < 0 ? "text-rose-600" : "text-emerald-700"} />
            <Box k="Purchase price" v={m(p.purchaseCost)} />
            <Box k="Additional costs" v={m(p.additionalCosts)} />
            <Box k="At the floor price" v={p.floorPrice != null && p.completeCost != null ? fmt(p.floorPrice - p.completeCost - (p.directExpenses ?? 0)) : "—"} />
            <Box k="Project" v={p.projectName ?? "General"} />
          </div>
        </Section>
      )}
      {(p.pastSales?.length ?? 0) > 0 && (
        <Section title="Earlier sales of this car" note="The same VIN sold, came back and was sold again. Each sale keeps its own result.">
          <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Date</th><th>Buyer</th><th className="text-right">Revenue</th><th className="text-right">Cost</th><th className="text-right">Gross profit</th></tr></thead>
            <tbody>{(p.pastSales ?? []).map((s: any, i: number) => (
              <tr key={i} className="border-t"><td className="py-1">{s.saleDate}</td><td>{s.buyer}</td><td className="text-right">{m(s.revenue)}</td><td className="text-right">{m(s.cogs)}</td><td className="text-right">{m(s.grossProfit)}</td></tr>
            ))}</tbody></table>
        </Section>
      )}
    </div>
  )
}

function Box({ k, v, strong, tone }: { k: string; v: string; strong?: boolean; tone?: string }) {
  return (
    <div className="rounded-lg border bg-white px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{k}</div>
      <div className={cn("text-base", strong && "font-semibold", tone)}>{v}</div>
    </div>
  )
}

// ================================================================ costs of a connected car
const EXPENSE_TYPES = [
  { value: "Advertising", label: "Advertising / listing" }, { value: "Fuel", label: "Fuel" }, { value: "Commission", label: "Sales commission" },
  { value: "Direct", label: "Other direct selling cost" },
]
export function UnitCostsPanel({ car, accounts, run, fmt, canSeeCost }: { car: CarVehicleDetail; accounts: GenericCashAccount[]; run: Run; fmt: Fmt; canSeeCost: boolean }) {
  const [costOpen, setCostOpen] = useState(false)
  const [expOpen, setExpOpen] = useState(false)
  const p = car.profit as Record<string, any> | null | undefined
  const costs = car.genericCosts ?? []
  const expenses = (car.linkedExpenses ?? []) as Record<string, any>[]
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-sm text-slate-500">
          <b>Vehicle cost</b> (shipping, duty, clearing, repairs…) goes into the car&apos;s value and reaches Profit &amp; Loss when it is sold.
          A <b>vehicle expense</b> (advertising, fuel, commission) is a cost of selling: it hits Profit &amp; Loss when spent and shows on this car&apos;s profitability.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setExpOpen(true)}><Receipt className="h-4 w-4 mr-1" /> Add vehicle expense</Button>
          <Button onClick={() => setCostOpen(true)}><Plus className="h-4 w-4 mr-1" /> Add vehicle cost</Button>
        </div>
      </div>
      {canSeeCost ? (<>
        <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
          <Box k="Purchase price" v={fmt(p?.purchaseCost ?? 0)} />
          <Box k="Additional costs" v={fmt(p?.additionalCosts ?? 0)} />
          <Box k="Complete cost" v={fmt(p?.completeCost ?? 0)} strong />
          <Box k="Direct expenses" v={fmt(p?.directExpenses ?? 0)} />
        </div>
        <BoughtFrom car={car} fmt={fmt} />
        <Section title="Additional vehicle costs" note="Each bill below is one line of this car's landed cost.">
          <Link className="text-sm text-indigo-700 underline" href="/generic-cars/reports?kind=landedcost">Open the landed cost report (every car, with its breakdown)</Link>
          {costs.length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
            <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Date</th><th>No.</th><th>Category</th><th>Details</th><th className="text-right">On this car</th></tr></thead>
              <tbody>{costs.map((c) => (
                <tr key={c.inventoryCostId} className={cn("border-t", c.status !== "Posted" && "text-slate-400 line-through")}>
                  <td className="py-1">{c.costDate}</td><td><Link className="text-indigo-600 underline" href="/generic-deferred-costs">{c.costNumber}</Link></td>
                  <td>{c.category}</td>
                  <td>{c.description}{c.sharedWith > 0 && <span className="ml-1 text-xs text-violet-700">(shared with {c.sharedWith} other car{c.sharedWith > 1 ? "s" : ""})</span>}{c.afterSale && <span className="ml-1 text-xs text-amber-700">(added after the sale)</span>}</td>
                  <td className="text-right">{fmt(c.amount)}</td>
                </tr>
              ))}</tbody></table>
          )}
        </Section>
        <Section title="Vehicle expenses">
          {expenses.length === 0 && (p?.directExpenseRows?.length ?? 0) === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
            <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Date</th><th>Expense</th><th>Details</th><th className="text-right">On this car</th></tr></thead>
              <tbody>{((p?.directExpenseRows as any[]) ?? expenses).map((e: any, i: number) => (
                <tr key={i} className="border-t"><td className="py-1">{e.date ?? e.costDate}</td>
                  <td><Link className="text-indigo-600 underline" href="/generic-expenses">#{e.expenseId ?? e.genericExpenseId}</Link></td>
                  <td>{e.costType ? `${e.costType} · ` : ""}{e.description}</td><td className="text-right">{fmt(e.amount)}</td></tr>
              ))}</tbody></table>
          )}
        </Section>
      </>) : (
        <p className="rounded-md border bg-white px-3 py-6 text-center text-sm text-slate-500">Cost amounts are shown only to people allowed to see cost. You can still record a cost.</p>
      )}
      <AddInventoryCostDialog open={costOpen} onOpenChange={(o) => { setCostOpen(o); if (!o) run("", async () => {}) }}
        initialTargets={car.unitId ? [{ type: "Unit", unitId: car.unitId, productId: car.genericProductId ?? undefined, label: `${carTitle(car)} · ${car.vin}` }] : []}
        initialProductId={car.genericProductId ?? undefined} />
      {expOpen && <VehicleExpenseDialog car={car} accounts={accounts} onClose={() => setExpOpen(false)} run={run} fmt={fmt} />}
    </div>
  )
}

/** 747: where the purchase price comes from: who sold us the car, the purchase, and the sale of a trade-in. */
function BoughtFrom({ car, fmt }: { car: CarVehicleDetail; fmt: Fmt }) {
  const t = car.tradeInFrom as { receiptNumber?: string | null; saleId?: number; soldVehicleId?: number | null; value?: number; status?: string; purchaseId?: number } | null | undefined
  // a car bought again later is no longer that trade-in
  const trade = t && t.status === "Active" && t.purchaseId === car.genericPurchaseId ? t : null
  if (!car.supplierName && !car.genericPurchaseId) return null
  const tradeSale = trade ? (trade.receiptNumber || `#${trade.saleId}`) : ""
  return (
    <Section title="Where it was bought">
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4" data-testid="car-bought-from">
        <div><dt className="text-xs text-slate-500">Supplier</dt><dd>{car.supplierName ?? "—"}</dd></div>
        <div><dt className="text-xs text-slate-500">Purchase</dt><dd>{car.genericPurchaseId
          ? <Link className="text-indigo-600 underline" href={`/generic-purchases/${car.genericPurchaseId}`}>Purchase #{car.genericPurchaseId}</Link> : "—"}</dd></div>
        <div><dt className="text-xs text-slate-500">Invoice</dt><dd>{car.purchaseInvoice || "—"}</dd></div>
        {trade && <div><dt className="text-xs text-slate-500">Taken as a trade-in</dt><dd>{fmt(trade.value ?? 0)} on sale {trade.soldVehicleId
          ? <Link className="text-indigo-600 underline" href={`/generic-cars/${trade.soldVehicleId}?tab=sale`}>{tradeSale}</Link> : tradeSale}</dd></div>}
      </dl>
    </Section>
  )
}

function VehicleExpenseDialog({ car, accounts, onClose, run, fmt }: { car: CarVehicleDetail; accounts: GenericCashAccount[]; onClose: () => void; run: Run; fmt: Fmt }) {
  const [type, setType] = useState("Advertising")
  const [amount, setAmount] = useState("")
  const [desc, setDesc] = useState("")
  const [date, setDate] = useState(today())
  const [owed, setOwed] = useState(false)
  const [supplier, setSupplier] = useState("")
  const [method, setMethod] = useState("Cash")
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].genericCashAccountId) : "")
  return (
    <ActDialog title={`Vehicle expense for ${carTitle(car)}`} onClose={onClose} action={`Record ${n(amount) > 0 ? fmt(n(amount)) : ""}`}
      disabled={!(n(amount) > 0) || (owed ? !supplier.trim() : !accountId)}
      note="Recorded as one approved Generic expense, tagged to this car. It does not change the car's stock value."
      onAct={() => run("Could not record the expense", async () => {
        await addCarExpense({
          vehicleIds: [car.genericCarVehicleId], amount: n(amount), costType: type, description: desc || null, date,
          cashAccountId: owed ? null : Number(accountId), paymentMethod: owed ? "Credit" : method, supplierName: supplier || null, paidTo: supplier || null,
        })
        onClose()
      }, "Expense recorded")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <F label="Expense">
          <Select value={type} onValueChange={setType}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{EXPENSE_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
          </Select>
        </F>
        <F label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></F>
        <F label="Amount"><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></F>
        <F label="Details"><Input value={desc} onChange={(e) => setDesc(e.target.value)} /></F>
        <F label="Paid to / supplier"><Input value={supplier} onChange={(e) => setSupplier(e.target.value)} /></F>
      </div>
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={owed} onCheckedChange={(x) => setOwed(x === true)} /> Not paid yet (owed to the supplier)</label>
      {!owed && <div className="grid gap-3 sm:grid-cols-2"><MethodPick value={method} onChange={setMethod} /><AccountPick accounts={accounts} value={accountId} onChange={setAccountId} label="Paid from" /></div>}
    </ActDialog>
  )
}

// ================================================================ release
export function ReleasePanel({ car, run, gatePass, receivedBy }: { car: CarVehicleDetail; run: Run; gatePass: unknown; receivedBy: string }) {
  const perms = useCarPermissions()
  const rel = (car.release ?? null) as { blocks: string[]; warnings?: string[]; released: boolean; needsApproval: boolean; approved: boolean } | null
  const [ask, setAsk] = useState(false)
  const [checked, setChecked] = useState(false)
  const [date, setDate] = useState(today())
  const [override, setOverride] = useState(false)
  const [why, setWhy] = useState("")
  if (!rel || rel.released) return null
  const blocked = rel.blocks.length > 0
  const given = (gatePass as { documents?: string[] } | null)?.documents ?? []
  const notGiven = ["VRC", "Certificate of Title", ...(car.acquisition === "Import" ? ["Customs papers"] : [])].filter((d) => !given.includes(d))
  const open = [...(rel.warnings ?? []), ...(notGiven.length ? [`Not ticked as handed over: ${notGiven.join(", ")}`] : [])]
  return (
    <div className="space-y-2 rounded-md border bg-slate-50 p-3">
      <div className="flex items-center gap-2 text-sm font-medium">
        {blocked ? <ShieldAlert className="h-4 w-4 text-amber-600" /> : <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
        {blocked ? "The car cannot leave yet" : open.length ? "The car may leave, but these are still open" : "Ready to release"}
      </div>
      <Warnings items={rel.blocks} />
      <Warnings items={open} />
      <div className="flex flex-wrap items-end gap-3">
        <F label="Released on"><Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></F>
        {rel.needsApproval && !rel.approved && perms?.canOverride && (
          <Button variant="outline" onClick={() => run("Could not approve the release", () => approveCarRelease(car.genericCarVehicleId), "Release approved")}>Approve release</Button>
        )}
        {blocked && perms?.canOverride && (
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={override} onCheckedChange={(x) => setOverride(x === true)} /> Release anyway (override)</label>
        )}
        {override && <F label="Reason for the override *" className="min-w-[240px]"><Input value={why} onChange={(e) => setWhy(e.target.value)} /></F>}
        <Button disabled={(blocked && (!override || !why.trim()))}
          onClick={() => { setChecked(false); setAsk(true) }}>
          Hand over the car
        </Button>
      </div>
      {ask && (
        <ActDialog title={`Hand over ${carTitle(car)}?`} onClose={() => setAsk(false)} action="Yes, hand over the car" danger={blocked}
          disabled={!receivedBy.trim() || !date || ((blocked || open.length > 0) && !checked)}
          note={`${car.stockNumber} · Chassis ${car.vin}. The car leaves the yard and is closed as delivered. This cannot be undone here; a car that comes back is recorded as a return.`}
          onAct={async () => {
            await run("Could not release the car", () => releaseCar(car.genericCarVehicleId, {
              receivedBy, deliveredDate: date, override, overrideReason: override ? why : undefined, ...(gatePass ? { gatePass } : {}),
            } as Parameters<typeof releaseCar>[1]), "Car released to the buyer")
            setAsk(false)
          }}>
          <p className="text-sm">Handed to <b>{receivedBy.trim() || "(enter who received it)"}</b> on <b>{date}</b>.</p>
          {blocked && <p className="text-sm font-medium text-rose-700">You are releasing it against the rules. Reason: {why}</p>}
          <Warnings items={[...rel.blocks, ...open]} />
          {(blocked || open.length > 0) && (
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={checked} onCheckedChange={(x) => setChecked(x === true)} /> I have read this and still want to hand the car over</label>
          )}
        </ActDialog>
      )}
    </div>
  )
}
