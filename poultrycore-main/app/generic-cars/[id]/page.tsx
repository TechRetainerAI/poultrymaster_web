"use client"

// Car dealership -> one car's file (migration 553). Tabs:
//   Details   - edit the car, move it between stages, photo, delete (owner / admin).
//   Costs     - the landed-cost ledger: purchase, shipping, duty, clearing, repairs... Each new
//               cost is a normal Generic expense; one bill can be shared over several cars.
//               Only the owner / an admin sees the amounts; staff can still log a cost.
//   Sale      - the buyer, payments (instalments, bank disbursement, cheques), agent and
//               consignment payout, delivery / gate pass, printing, voiding.
//   DVLA      - registration / change-of-ownership checklist.
//   Documents - photos / scans of the car's papers.

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FileText, HandCoins, Loader2, Plus, Printer, Save, Trash2, Undo2, Upload } from "lucide-react"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { usePermissions } from "@/hooks/use-permissions"
import { useAuthStore } from "@/lib/store/auth-store"
import { CarShell, F, StatusBadge, Warnings } from "@/components/generic/cars/car-shell"
import { useCarSettings } from "@/components/generic/cars/use-car-settings"
import { Section, VehicleFields, type VehicleForm } from "@/components/generic/cars/vehicle-fields"
import { getCashAccounts, getSuppliers, type GenericCashAccount, type GenericSupplier } from "@/lib/api/generic"
import { getUserContext } from "@/lib/api/config"

const getUserContextFarmId = () => getUserContext().farmId ?? null
import {
  addCarCheque, addCarDocument, deleteCar, deleteCarDocument, getCar, getCarSetup, getCars, refreshCarSale,
  reverseCarCost, saveCarDvla, setCarCheque, setCarStatus, updateCar, updateCarSale, voidCarSale,
  type CarCostType, type CarDvlaStep, type CarGatePass, type CarStatus, type CarVehicle, type CarVehicleDetail,
} from "@/lib/api/generic-cars"
import { payOnCarSale, postCarCost } from "@/lib/generic/car-actions"
import { ActDialog, CarActions, PrepTab, ProfitPanel, ReleasePanel, UnitCostsPanel } from "@/components/generic/cars/car-dealer-panels"
import { agreementHtml, gatePassHtml, invoiceHtml, printHtml } from "@/lib/generic/car-print"
import { carSellCheck, isSoldNow } from "@/lib/generic/car-sell-check"
import {
  COST_TYPES, CURRENCIES, DOC_TYPES, GATE_PASS_DOCS, IN_STOCK, MANUAL_STATUSES, STATUSES, carTitle,
  instalmentState, labelOf, paidAtSale, round2, splitCost, toCedis,
} from "@/lib/generic/cars"
import { uploadExpenseReceipt } from "@/lib/api/receipt-upload"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { cn } from "@/lib/utils"

import { companyToday } from "@/lib/regional/business-time"
import { companyCurrency } from "@/lib/currency"
type Tab = "details" | "costs" | "prep" | "profit" | "sale" | "dvla" | "documents"
const today = () => companyToday()
const n = (s: string) => Number(s) || 0

export default function CarFilePage() {
  return <Suspense fallback={null}><CarFile /></Suspense>
}

function CarFile() {
  const params = useParams<{ id: string }>()
  const search = useSearchParams()
  const router = useRouter()
  const { toast } = useToast()
  const fmt = useFmt()
  const business = useAuthStore((s) => s.activeFarmName) ?? "Our dealership"
  const id = Number(params.id)

  const [car, setCar] = useState<CarVehicleDetail | null>(null)
  const [canSeeCost, setCanSeeCost] = useState(false)
  const [categories, setCategories] = useState<Record<string, number>>({})
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [tab, setTab] = useState<Tab>((search.get("tab") as Tab) || "details")
  const [busy, setBusy] = useState(false)
  // the Dealership settings' sell stages: "Sell this car" shows only when the counter will accept the car
  const sellSettings = useCarSettings()
  const { canOpen } = usePermissions()

  const load = useCallback(async () => {
    try {
      const [s, c, acc] = await Promise.all([getCarSetup(), getCar(id), getCashAccounts().catch(() => [])])
      setCanSeeCost(s.canSeeCost); setCategories(s.categories); setCar(c)
      setAccounts(acc.filter((a) => a.isActive && a.accountName !== "Trade-ins (no cash)"))
    } catch (e: any) {
      toast({ title: "Could not load the car", description: e?.message, variant: "destructive" })
    }
  }, [id, toast])
  useEffect(() => { load() }, [load])

  const run = async (what: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true)
    try { await fn(); if (ok) toast({ title: ok }); await load() }
    catch (e: any) { toast({ title: what, description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  if (!car) return <CarShell title="Car"><div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div></CarShell>

  const tabs: { key: Tab; label: string }[] = [
    { key: "details", label: "Details" },
    { key: "costs", label: canSeeCost ? `Costs · ${fmt(car.landedCost ?? 0)}` : "Costs" },
    ...(car.linked ? [{ key: "prep" as Tab, label: `Inspection & prep${car.openPrepTasks ? ` (${car.openPrepTasks})` : ""}` }] : []),
    ...(car.linked && canSeeCost ? [{ key: "profit" as Tab, label: "Profitability" }] : []),
    { key: "sale", label: car.sale && !isSoldNow(car) ? "Earlier sale" : car.sale ? `Sale · ${car.sale.balance > 0 ? `owes ${fmt(car.sale.balance)}` : "paid"}` : "Sale" },
    { key: "dvla", label: `DVLA ${car.dvlaDone}/${car.dvlaSteps}` },
    { key: "documents", label: `Documents (${car.documentCount})` },
  ]

  return (
    <CarShell title={carTitle(car)} subtitle={`${car.stockNumber} · Chassis ${car.vin}${car.plateNo ? ` · ${car.plateNo}` : ""}`}
      actions={<>
        <StatusBadge status={car.status} availability={car.availability} />
        {canOpen("/generic-cars/sell") && carSellCheck(car, sellSettings?.sellStages).canSell && (
          <Button asChild><Link href={`/generic-cars/sell?car=${car.genericCarVehicleId}`}><HandCoins className="h-4 w-4 mr-1" /> Sell this car</Link></Button>
        )}
      </>}>
      <CarActions car={car} accounts={accounts} run={run} fmt={fmt} />
      {car.availability === "Unavailable" && (car.unavailableReason || car.damage) && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900" data-testid="car-unavailable-note">
          {car.unavailableReason && <div><b>Why it is unavailable:</b> {car.unavailableReason}</div>}
          {car.damage && <div><b>Damage:</b> {car.damage}</div>}
        </div>
      )}
      <NotReadyToSell car={car} sellStages={sellSettings?.sellStages} />
      <div className="flex gap-1 overflow-x-auto border-b">
        {tabs.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={cn("whitespace-nowrap px-3 py-2 text-sm border-b-2 -mb-px", tab === t.key ? "border-indigo-600 text-indigo-700 font-medium" : "border-transparent text-slate-500")}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === "details" && <DetailsTab car={car} canSeeCost={canSeeCost} busy={busy} run={run} onDeleted={() => router.push("/generic-cars")} />}
      {/* Phase 4: a car that is a Generic stock unit takes additional inventory costs and vehicle expenses;
          an older one-car record keeps its own cost ledger until it is connected. */}
      {tab === "costs" && (car.linked
        ? <UnitCostsPanel car={car} accounts={accounts} run={run} fmt={fmt} canSeeCost={canSeeCost} />
        : <CostsTab car={car} canSeeCost={canSeeCost} categories={categories} accounts={accounts} busy={busy} run={run} fmt={fmt} />)}
      {tab === "prep" && <PrepTab car={car} run={run} />}
      {tab === "profit" && <ProfitPanel car={car} fmt={fmt} />}
      {tab === "sale" && <SaleTab car={car} canSeeCost={canSeeCost} accounts={accounts} busy={busy} run={run} fmt={fmt} business={business} />}
      {tab === "dvla" && <DvlaTab car={car} busy={busy} run={run} />}
      {tab === "documents" && <DocumentsTab car={car} busy={busy} run={run} />}
    </CarShell>
  )
}

type Run = (what: string, fn: () => Promise<unknown>, ok?: string) => Promise<void>

// ---------------------------------------------------------------- Details
function DetailsTab({ car, canSeeCost, busy, run, onDeleted }: { car: CarVehicleDetail; canSeeCost: boolean; busy: boolean; run: Run; onDeleted: () => void }) {
  const [v, setV] = useState<VehicleForm>(car)
  useEffect(() => setV(car), [car])
  const set = (p: Partial<VehicleForm>) => setV((x) => ({ ...x, ...p }))
  const sold = isSoldNow(car)
  const farmId = getUserContextFarmId()
  const photo = toReceiptViewUrl(car.photoUrl, farmId)
  const [askDelete, setAskDelete] = useState(false)
  // counts up to the sale for a sold car, up to today for one still here
  const days = `${car.daysInStock} ${car.daysInStock === 1 ? "day" : "days"}`

  async function uploadPhoto(file: File) {
    if (!farmId) return
    const up = await uploadExpenseReceipt(file, farmId)
    if (!up.success || !up.path) throw new Error(up.message ?? "Upload failed")
    await updateCar(car.genericCarVehicleId, { ...v, photoUrl: up.path })
  }

  return (
    <div className="space-y-4">
      <Section title="Stage and photo">
        <div className="flex flex-wrap items-end gap-4">
          {photo ? <img src={photo} alt="" className="h-28 w-44 rounded object-cover border" /> : <div className="h-28 w-44 rounded border bg-slate-100 grid place-items-center text-xs text-slate-400">No photo</div>}
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-3 py-1.5 text-sm hover:bg-slate-50">
            <Upload className="h-4 w-4" /> {photo ? "Change photo" : "Add photo"}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) run("Could not upload", () => uploadPhoto(f), "Photo saved") }} />
          </label>
          {/* a car that is Generic stock moves with "Move stage" above (date, papers, location) */}
          {!sold && !car.linked && (
            <F label="Move to stage" className="w-56">
              <Select value={car.status} onValueChange={(x) => run("Could not change the stage", () => setCarStatus(car.genericCarVehicleId, x as CarStatus), "Stage changed")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{STATUSES.filter((s) => MANUAL_STATUSES.includes(s.value)).map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
              </Select>
            </F>
          )}
          <div className="text-sm text-slate-500">{sold && car.sale ? `Sold on ${car.sale.saleDate}, ${days} after it came in` : `${days} since it came in`} · stock item: {car.productName ?? "—"} ({car.inStock} in stock)</div>
        </div>
      </Section>
      <VehicleFields v={v} set={set} canSeeCost={canSeeCost} />
      <div className="flex flex-wrap justify-between gap-2">
        {car.linked ? (
          <p className="max-w-xl self-center text-xs text-slate-500">This car has purchase and stock history, so it is not deleted. If it was recorded by mistake, reverse its purchase on the Purchases page.</p>
        ) : canSeeCost && !sold ? (
          <Button variant="outline" className="text-rose-600" disabled={busy} onClick={() => setAskDelete(true)}>
            <Trash2 className="h-4 w-4 mr-1" /> Delete
          </Button>
        ) : <span />}
        <ConfirmDeleteDialog open={askDelete} onOpenChange={setAskDelete} title={`Delete ${carTitle(car)}?`} confirmLabel="Delete this car"
          description={<>Stock no. <b>{car.stockNumber}</b> · Chassis <b>{car.vin}</b>. The record is removed from the lists. A car with a purchase, costs, a reservation or a sale cannot be deleted.</>}
          successTitle="Car deleted" errorTitle="Could not delete" onConfirm={() => deleteCar(car.genericCarVehicleId)} onSuccess={onDeleted} />
        <Button disabled={busy} onClick={() => run("Could not save", () => updateCar(car.genericCarVehicleId, { ...v, status: null }), "Saved")}>
          <Save className="h-4 w-4 mr-1" /> Save details
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Costs
function CostsTab({ car, canSeeCost, categories, accounts, busy, run, fmt }: {
  car: CarVehicleDetail; canSeeCost: boolean; categories: Record<string, number>; accounts: GenericCashAccount[]
  busy: boolean; run: Run; fmt: (n: number) => string
}) {
  const [open, setOpen] = useState(false)
  const live = car.costs.filter((c) => c.live)
  const byGroup = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of live) { const g = COST_TYPES.find((t) => t.value === c.costType)?.group ?? "Other"; m.set(g, (m.get(g) ?? 0) + c.amount) }
    return m
  }, [live])

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <p className="text-sm text-slate-500">Everything this car cost us. Each cost is also an expense, so cash and Profit &amp; Loss stay right.</p>
        <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4 mr-1" /> Add a cost</Button>
      </div>
      {canSeeCost ? (<>
        <div className="grid gap-3 grid-cols-2 md:grid-cols-5">
          {["Buying", "Import", "Prep", "Other"].map((g) => <Box key={g} k={g === "Prep" ? "Repairs & papers" : g} v={fmt(byGroup.get(g) ?? 0)} />)}
          <Box k="Total cost" v={fmt(car.landedCost ?? 0)} strong />
        </div>
        {car.askingPrice != null && (
          <p className="text-sm">Asking {fmt(car.askingPrice)} → margin <b className={(car.askingPrice - (car.landedCost ?? 0)) < 0 ? "text-rose-600" : "text-emerald-700"}>{fmt(car.askingPrice - (car.landedCost ?? 0))}</b>
            {car.floorPrice != null && <> · at the floor price {fmt(car.floorPrice - (car.landedCost ?? 0))}</>}</p>
        )}
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>
              <th className="px-3 py-2">Date</th><th className="px-3 py-2">Cost</th><th className="px-3 py-2">Details</th>
              <th className="px-3 py-2 text-right">Foreign</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Paid by</th><th />
            </tr></thead>
            <tbody>
              {car.costs.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-400">No costs yet.</td></tr>}
              {car.costs.map((c) => (
                <tr key={c.genericCarCostId} className={cn("border-t", !c.live && "text-slate-400 line-through")}>
                  <td className="px-3 py-2">{c.costDate}</td>
                  <td className="px-3 py-2">{labelOf(COST_TYPES, c.costType)}</td>
                  <td className="px-3 py-2">{c.description}{c.sharedWith > 0 && <span className="ml-1 text-xs text-violet-700">(shared with {c.sharedWith} other car{c.sharedWith > 1 ? "s" : ""})</span>}</td>
                  <td className="px-3 py-2 text-right">{c.foreignAmount != null ? `${c.currency ?? ""} ${c.foreignAmount.toLocaleString()}` : ""}</td>
                  <td className="px-3 py-2 text-right">{fmt(c.amount)}</td>
                  <td className="px-3 py-2 text-xs">
                    {c.genericPurchaseId ? <Link className="text-indigo-600 underline" href="/generic-inventory?tab=purchases">Purchase #{c.genericPurchaseId}</Link>
                      : c.genericExpenseId ? <Link className="text-indigo-600 underline" href="/generic-expenses">Expense #{c.genericExpenseId}</Link> : "—"}
                    {!c.live && c.status === "Posted" && <div className="no-underline text-amber-700">its expense / purchase was cancelled</div>}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {c.status === "Posted" && (
                      <Button size="sm" variant="ghost" disabled={busy} title="Take this line off the car"
                        onClick={() => { if (confirm("Take this cost off the car? The expense itself stays: reverse it on the Expenses page if the money was wrong.")) run("Could not reverse", () => reverseCarCost(c.genericCarCostId), "Cost line removed") }}>
                        <Undo2 className="h-4 w-4" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>) : (
        <p className="rounded-md border bg-white px-3 py-6 text-center text-sm text-slate-500">Cost amounts are visible to the owner and admins only. You can still record a cost.</p>
      )}
      {open && <CostDialog car={car} categories={categories} accounts={accounts} onClose={() => setOpen(false)} run={run} fmt={fmt} />}
    </div>
  )
}

function CostDialog({ car, categories, accounts, onClose, run, fmt }: {
  car: CarVehicle; categories: Record<string, number>; accounts: GenericCashAccount[]
  onClose: () => void; run: Run; fmt: (n: number) => string
}) {
  const [type, setType] = useState<CarCostType>(car.acquisition === "Import" ? "ImportDuty" : "Repairs")
  const [desc, setDesc] = useState("")
  const [date, setDate] = useState(today())
  const [inForeign, setInForeign] = useState(false)
  const [currency, setCurrency] = useState(car.currency ?? "USD")
  const [rate, setRate] = useState(car.exchangeRate ? String(car.exchangeRate) : "")
  const [amount, setAmount] = useState("")
  const [owed, setOwed] = useState(false)
  const [supplier, setSupplier] = useState("")
  const [method, setMethod] = useState("Cash")
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].genericCashAccountId) : "")
  const [file, setFile] = useState<File | null>(null)
  // sharing one bill over several cars (a container, a batch of repairs)
  const [share, setShare] = useState(false)
  const [basis, setBasis] = useState<"Equal" | "ByPrice">("Equal")
  const [others, setOthers] = useState<CarVehicle[]>([])
  const [picked, setPicked] = useState<number[]>([car.genericCarVehicleId])
  const [suppliers, setSuppliers] = useState<GenericSupplier[]>([])
  useEffect(() => { getSuppliers().then(setSuppliers).catch(() => {}) }, [])
  useEffect(() => {
    if (share && others.length === 0) getCars().then((l) => setOthers(l.filter((c) => IN_STOCK.includes(c.status) || c.genericCarVehicleId === car.genericCarVehicleId))).catch(() => {})
  }, [share, others.length, car.genericCarVehicleId])

  const total = inForeign ? toCedis(n(amount), n(rate)) : round2(n(amount))
  const ids = share ? picked : [car.genericCarVehicleId]
  const pool = share ? others.filter((o) => ids.includes(o.genericCarVehicleId)) : [car]
  const split = splitCost(total, basis === "ByPrice" ? pool.map((c) => c.askingPrice ?? 0) : pool.map(() => 1))
  const foreignSplit = inForeign ? splitCost(n(amount), basis === "ByPrice" ? pool.map((c) => c.askingPrice ?? 0) : pool.map(() => 1)) : []

  async function save() {
    if (!(total > 0)) throw new Error("Enter the amount.")
    if (owed && !supplier.trim()) throw new Error("Name who the bill is owed to.")
    if (!owed && !accountId) throw new Error("Pick the account it was paid from.")
    let receiptUrl: string | null = null
    if (file) {
      const farmId = getUserContextFarmId()
      const up = farmId ? await uploadExpenseReceipt(file, farmId) : null
      if (up?.success) receiptUrl = up.path ?? null
    }
    const warning = await postCarCost({
      costType: type, description: desc || null, date, total,
      lines: pool.map((c, i) => ({ vehicleId: c.genericCarVehicleId, amount: split[i], foreignAmount: inForeign ? foreignSplit[i] : null })),
      currency: inForeign ? currency : null, exchangeRate: inForeign ? n(rate) : null, shareBasis: share ? basis : null,
      supplierName: supplier || null, paidTo: supplier || null, cashAccountId: owed ? null : Number(accountId),
      paymentMethod: method, receiptUrl,
    }, categories)
    onClose()
    if (warning) alert(warning)
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Add a cost to {carTitle(car)}</DialogTitle></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Cost">
            <Select value={type} onValueChange={(x) => setType(x as CarCostType)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{COST_TYPES.filter((c) => c.value !== "Purchase").map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
          </F>
          <F label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></F>
          <F label="Details" className="sm:col-span-2"><Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. ICUMS duty, front bumper respray…" /></F>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><Checkbox checked={inForeign} onCheckedChange={(x) => setInForeign(x === true)} /> Billed in a foreign currency</label>
          {inForeign && (<>
            <F label="Currency">
              <Select value={currency} onValueChange={setCurrency}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{CURRENCIES.map((c) => <SelectItem key={c.code} value={c.code}>{c.symbol} {c.code} — {c.name}</SelectItem>)}</SelectContent></Select>
            </F>
            <F label="Exchange rate"><Input type="number" step="0.0001" value={rate} onChange={(e) => setRate(e.target.value)} /></F>
          </>)}
          <F label={inForeign ? `Amount (${currency})` : `Amount (${companyCurrency().symbol})`} hint={inForeign && total > 0 ? `= ${fmt(total)}` : undefined}>
            <Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </F>
          <F label="Paid to / supplier">
            <Input list="cost-suppliers" value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Clearing agent, garage…" />
            <datalist id="cost-suppliers">{suppliers.map((s) => <option key={s.genericSupplierId} value={s.supplierName} />)}</datalist>
          </F>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><Checkbox checked={owed} onCheckedChange={(x) => setOwed(x === true)} /> Not paid yet (owed to this supplier)</label>
          {!owed && (<>
            <F label="Paid by">
              <Select value={method} onValueChange={setMethod}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{["Cash", "Bank", "MoMo", "Cheque"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select>
            </F>
            <F label="From account">
              <Select value={accountId} onValueChange={setAccountId}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent></Select>
            </F>
          </>)}
          <F label="Receipt photo (optional)" className="sm:col-span-2"><Input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></F>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><Checkbox checked={share} onCheckedChange={(x) => setShare(x === true)} /> This bill covers several cars (e.g. one container) - share it</label>
          {share && (
            <div className="sm:col-span-2 space-y-2">
              <div className="flex gap-2 text-sm">
                {(["Equal", "ByPrice"] as const).map((b) => (
                  <button key={b} type="button" onClick={() => setBasis(b)} className={cn("rounded border px-2 py-1", basis === b ? "border-indigo-600 bg-indigo-50" : "")}>
                    {b === "Equal" ? "Equally" : "By asking price"}
                  </button>
                ))}
              </div>
              <div className="max-h-48 overflow-y-auto rounded border divide-y">
                {others.map((o) => {
                  const i = pool.findIndex((p) => p.genericCarVehicleId === o.genericCarVehicleId)
                  return (
                    <label key={o.genericCarVehicleId} className="flex items-center gap-2 px-2 py-1 text-sm">
                      <Checkbox checked={picked.includes(o.genericCarVehicleId)}
                        onCheckedChange={(x) => setPicked((p) => x === true ? [...p, o.genericCarVehicleId] : p.filter((q) => q !== o.genericCarVehicleId))} />
                      <span className="flex-1">{carTitle(o)} · {o.stockNumber}{o.containerNo ? ` · ${o.containerNo}` : ""}</span>
                      {i >= 0 && <span className="text-slate-500">{fmt(split[i] ?? 0)}</span>}
                    </label>
                  )
                })}
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => run("Could not add the cost", save, "Cost added")}>Add {total > 0 ? fmt(total) : ""}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Sale
function SaleTab({ car, canSeeCost, accounts, busy, run, fmt, business }: {
  car: CarVehicleDetail; canSeeCost: boolean; accounts: GenericCashAccount[]; busy: boolean; run: Run
  fmt: (n: number) => string; business: string
}) {
  const s = car.sale
  const carSettings = useCarSettings()
  const [pay, setPay] = useState({ amount: "", method: "Cash", accountId: accounts[0] ? String(accounts[0].genericCashAccountId) : "", date: today(), ref: "" })
  const [cheque, setCheque] = useState({ no: "", bank: "", date: today(), amount: "" })
  const [clearAcct, setClearAcct] = useState(accounts.find((a) => a.accountType === "Bank")?.genericCashAccountId ?? accounts[0]?.genericCashAccountId ?? 0)
  const [gate, setGate] = useState<CarGatePass>(s?.gatePass ?? { keys: car.keyCount ?? 2, spareTyre: true, jackAndTools: true, documents: [] })
  const [receivedBy, setReceivedBy] = useState(s?.receivedBy ?? s?.buyerName ?? "")
  const [bankPaid, setBankPaid] = useState<{ ref: string; date: string } | null>(null)
  const [voidWhy, setVoidWhy] = useState<string | null>(null)

  if (!s) {
    return (
      <div className="rounded-lg border bg-white p-8 text-center space-y-3">
        <p className="text-slate-500">This car has not been sold.</p>
        {carSellCheck(car, carSettings?.sellStages).canSell
          ? <Button asChild><Link href={`/generic-cars/sell?car=${car.genericCarVehicleId}`}><HandCoins className="h-4 w-4 mr-1" /> Sell this car</Link></Button>
          : <div className="mx-auto max-w-xl text-left"><NotReadyToSell car={car} sellStages={carSettings?.sellStages} /></div>}
      </div>
    )
  }

  const upfront = paidAtSale(s) + s.tradeInValue
  const taxTop = round2(s.saleTotal - (s.agreedPrice - s.discount))
  const many = (s.carsOnSale ?? 1) > 1
  const plan = instalmentState(s.instalments, s.amountPaid, upfront)
  const pending = s.cheques.filter((c) => c.status === "Pending")
  const customerId = s.genericCustomerId ?? 0
  const pay1 = async (amount: number, method: string, accountId: number, date: string, ref?: string | null) => {
    if (!customerId) throw new Error("This sale has no customer.")
    const pid = await payOnCarSale({ customerId, saleId: s.genericSaleId, amount, method, cashAccountId: accountId, date, reference: ref ?? null, notes: `Car ${carTitle(car)}` })
    await refreshCarSale(s.genericCarSaleId)
    return pid
  }

  const again = !isSoldNow(car)   // sold before and ours again: this is history, nothing is left to hand over or cancel
  return (
    <div className="space-y-4">
      {again && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900" data-testid="earlier-sale">
          <span className="flex-1">This is an earlier sale. The car was bought again{car.purchaseDate ? ` on ${car.purchaseDate}` : ""} and is in stock now. If that purchase was a mistake, reverse it on the{" "}
            <Link className="underline" href="/generic-purchases">Purchases page</Link>: the car then goes back to being sold to {s.buyerName}.</span>
          {carSellCheck(car, carSettings?.sellStages).canSell && <Button size="sm" asChild><Link href={`/generic-cars/sell?car=${car.genericCarVehicleId}`}><HandCoins className="h-4 w-4 mr-1" /> Sell this car</Link></Button>}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Buyer">
          <div className="text-sm space-y-0.5">
            {s.buyerType === "Company" && <div className="font-medium">{s.companyName} {s.companyTin && <span className="text-slate-500">· TIN {s.companyTin}</span>}</div>}
            <div className={s.buyerType === "Company" ? "" : "font-medium"}>{s.buyerName}</div>
            {s.buyerGhanaCard && <div>Ghana Card {s.buyerGhanaCard}</div>}
            {s.buyerPhone && <div>{s.buyerPhone}</div>}
            {s.buyerAddress && <div className="text-slate-500">{s.buyerAddress}</div>}
            <div className="text-slate-500">Sold {s.saleDate} · {s.receiptNumber}{s.quoteNumber ? ` (from quotation ${s.quoteNumber})` : ""} · <Link className="text-indigo-600 underline" href="/generic-sales">Sale #{s.genericSaleId}</Link> ({s.saleStatus})</div>
          </div>
        </Section>
        <Section title="Money">
          <div className="text-sm space-y-1">
            <Line k="Agreed price" v={fmt(s.agreedPrice)} />
            {s.discount > 0 && <Line k="Discount" v={`− ${fmt(s.discount)}`} />}
            {taxTop > 0.004 && <Line k="Tax" v={`+ ${fmt(taxTop)}`} />}
            <Line k={many ? "This car's total" : "Sale total"} v={fmt(s.saleTotal)} b />
            {taxTop <= 0.004 && (s.taxAmount ?? 0) > 0 && <Line k="Tax inside the price" v={fmt(s.taxAmount!)} />}
            {many && s.wholeSaleTotal != null && <Line k={`Whole sale (${s.carsOnSale} cars)`} v={fmt(s.wholeSaleTotal)} b />}
            {s.tradeInValue > 0 && <Line k={`Trade-in${s.tradeInLabel ? ` (${s.tradeInLabel})` : ""}`} v={fmt(s.tradeInValue)} />}
            <Line k={many ? "Paid so far, whole sale" : "Paid so far"} v={fmt(s.amountPaid)} />
            <Line k={many ? "Balance, whole sale" : "Balance"} v={fmt(s.balance)} b tone={s.balance > 0 ? "text-rose-600" : "text-emerald-700"} />
            {s.commissionAmount > 0 && <Line k={`Agent ${s.agentName ?? ""}`} v={fmt(s.commissionAmount)} />}
            {s.consignPayout > 0 && <Line k={`Owner payout (${car.ownerName ?? ""})`} v={fmt(s.consignPayout)} />}
            {canSeeCost && <Line k="Cost of the car" v={fmt(car.landedCost ?? 0)} />}
            {canSeeCost && s.profit != null && <Line k="Profit" v={fmt(s.profit)} b tone={s.profit < 0 ? "text-rose-600" : "text-emerald-700"} />}
          </div>
        </Section>
        <Section title="Print">
          <div className="flex flex-col gap-2">
            <Button variant="outline" onClick={() => printHtml(invoiceHtml(car, business, fmt, carSettings ?? {}))}><Printer className="h-4 w-4 mr-1" /> Sales invoice / receipt</Button>
            <Button variant="outline" onClick={() => printHtml(agreementHtml(car, business, fmt, carSettings ?? {}))}><FileText className="h-4 w-4 mr-1" /> Sale agreement</Button>
            <Button variant="outline" onClick={() => printHtml(gatePassHtml(car, business))}><Printer className="h-4 w-4 mr-1" /> Delivery / gate pass</Button>
            <p className="text-[11px] text-slate-400">The agreement is a plain template: have your lawyer check it once.</p>
          </div>
        </Section>
      </div>

      {s.balance > 0 && (
        <Section title="Record a payment" note="Goes on the buyer's account like any payment (Customer balances, Cash, Daily closing).">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
            <F label="Amount"><Input type="number" value={pay.amount} placeholder={String(s.balance)} onChange={(e) => setPay((p) => ({ ...p, amount: e.target.value }))} /></F>
            <F label="Method">
              <Select value={pay.method} onValueChange={(x) => setPay((p) => ({ ...p, method: x }))}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{["Cash", "Bank", "MoMo"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select>
            </F>
            <F label="Into account">
              <Select value={pay.accountId} onValueChange={(x) => setPay((p) => ({ ...p, accountId: x }))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent></Select>
            </F>
            <F label="Date"><Input type="date" value={pay.date} onChange={(e) => setPay((p) => ({ ...p, date: e.target.value }))} /></F>
            <Button disabled={busy} onClick={() => run("Could not record the payment", async () => {
              const amt = n(pay.amount) || s.balance
              if (amt > s.balance) throw new Error("More than the balance.")
              if (!pay.accountId) throw new Error("Pick an account.")
              await pay1(amt, pay.method, Number(pay.accountId), pay.date, pay.ref)
              setPay((p) => ({ ...p, amount: "" }))
            }, "Payment recorded")}>Record payment</Button>
          </div>
        </Section>
      )}

      {s.paymentPlan === "Instalment" && plan.length > 0 && (
        <Section title="Instalment plan" note={upfront > 0 ? `${fmt(upfront)} was paid when the car was sold; the instalments are what was left.` : undefined}>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500"><tr><th>#</th><th>Due</th><th className="text-right">Amount</th><th className="text-right">Paid</th><th>State</th></tr></thead>
            <tbody>{plan.map((r) => (
              <tr key={r.dueNo} className="border-t">
                <td className="py-1">{r.dueNo}</td><td>{r.dueDate}</td><td className="text-right">{fmt(r.amount)}</td><td className="text-right">{fmt(r.paid)}</td>
                <td className={cn("pl-3", r.state === "Overdue" && "text-rose-600 font-medium", r.state === "Paid" && "text-emerald-700")}>{r.state}</td>
              </tr>
            ))}</tbody>
          </table>
        </Section>
      )}

      {s.paymentPlan === "BankFinance" && (
        <Section title={`Bank financing: ${s.bankName}`} note={s.bankFacilityRef ? `Facility ${s.bankFacilityRef}` : undefined}>
          {s.bankDisbursedOn ? (
            <p className="text-sm text-emerald-700">The bank paid on {s.bankDisbursedOn}{s.bankPaymentRef ? ` (ref ${s.bankPaymentRef})` : ""}.</p>
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              <span className="text-sm">Expected from the bank: <b>{fmt(Math.min(s.bankAmount ?? s.balance, s.balance))}</b></span>
              <F label="Into account" className="w-56">
                <Select value={String(clearAcct)} onValueChange={(x) => setClearAcct(Number(x))}><SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent></Select>
              </F>
              <Button disabled={busy || s.balance <= 0} onClick={() => setBankPaid({ ref: "", date: today() })}>The bank has paid</Button>
              {bankPaid && (
                <ActDialog title={`${s.bankName} has paid`} onClose={() => setBankPaid(null)} action={`Record ${fmt(Math.min(s.bankAmount ?? s.balance, s.balance))}`}
                  disabled={!clearAcct || !bankPaid.date} note="Recorded as a payment from the buyer's bank. It takes the balance down by this amount."
                  onAct={async () => {
                    const amt = Math.min(s.bankAmount ?? s.balance, s.balance)
                    await run("Could not record the disbursement", async () => {
                      await pay1(amt, "Bank", clearAcct, bankPaid.date, bankPaid.ref || s.bankFacilityRef)
                      await updateCarSale(s.genericCarSaleId, { bankDisbursedOn: bankPaid.date, bankPaymentRef: bankPaid.ref || null })
                    }, "Bank disbursement recorded")
                    setBankPaid(null)
                  }}>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <F label="Date the bank paid"><Input type="date" max={today()} value={bankPaid.date} onChange={(e) => setBankPaid({ ...bankPaid, date: e.target.value })} /></F>
                    <F label="Bank's payment reference (optional)"><Input value={bankPaid.ref} onChange={(e) => setBankPaid({ ...bankPaid, ref: e.target.value })} /></F>
                    <F label="Into account">
                      <Select value={String(clearAcct)} onValueChange={(x) => setClearAcct(Number(x))}><SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent></Select>
                    </F>
                  </div>
                </ActDialog>
              )}
            </div>
          )}
        </Section>
      )}

      <Section title="Cheques" note="A cheque counts as paid only when it clears.">
        {s.cheques.length > 0 && (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500"><tr><th>No.</th><th>Bank</th><th>Date</th><th className="text-right">Amount</th><th>Status</th><th /></tr></thead>
            <tbody>{s.cheques.map((q) => (
              <tr key={q.genericCarChequeId} className="border-t">
                <td className="py-1">{q.chequeNo}</td><td>{q.bankName}</td><td>{q.chequeDate}</td><td className="text-right">{fmt(q.amount)}</td>
                <td className={cn(q.status === "Bounced" && "text-rose-600", q.status === "Cleared" && "text-emerald-700")}>{q.status}{q.statusDate ? ` ${q.statusDate}` : ""}</td>
                <td className="text-right space-x-1">
                  {q.status === "Pending" && (<>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => run("Could not clear the cheque", async () => {
                      if (q.amount > s.balance) throw new Error("The cheque is more than the balance.")
                      const pid = await pay1(q.amount, "Cheque", clearAcct, today(), `Cheque ${q.chequeNo}`)
                      await setCarCheque(q.genericCarChequeId, "Cleared", pid)
                    }, "Cheque cleared and paid")}>Cleared</Button>
                    <Button size="sm" variant="outline" className="text-rose-600" disabled={busy}
                      onClick={() => run("Could not update", () => setCarCheque(q.genericCarChequeId, "Bounced"), "Marked bounced")}>Bounced</Button>
                  </>)}
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {pending.length > 0 && (
          <F label="Cleared cheques go into" className="w-64">
            <Select value={String(clearAcct)} onValueChange={(x) => setClearAcct(Number(x))}><SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent></Select>
          </F>
        )}
        {s.balance > 0 && (
          <div className="grid gap-3 sm:grid-cols-5 items-end">
            <F label="Cheque no."><Input value={cheque.no} onChange={(e) => setCheque((c) => ({ ...c, no: e.target.value }))} /></F>
            <F label="Drawn on"><Input value={cheque.bank} onChange={(e) => setCheque((c) => ({ ...c, bank: e.target.value }))} /></F>
            <F label="Cheque date"><Input type="date" value={cheque.date} onChange={(e) => setCheque((c) => ({ ...c, date: e.target.value }))} /></F>
            <F label="Amount"><Input type="number" value={cheque.amount} onChange={(e) => setCheque((c) => ({ ...c, amount: e.target.value }))} /></F>
            <Button variant="outline" disabled={busy} onClick={() => run("Could not add the cheque", async () => {
              await addCarCheque({ genericCarSaleId: s.genericCarSaleId, chequeNo: cheque.no, bankName: cheque.bank || null, chequeDate: cheque.date, amount: n(cheque.amount) })
              setCheque({ no: "", bank: "", date: today(), amount: "" })
            }, "Cheque held as pending")}>Hold a cheque</Button>
          </div>
        )}
      </Section>

      <Section title="Delivery / gate pass" note={s.balance > 0 ? "The buyer still owes money: release the car only if that was agreed." : undefined}>
        {s.deliveredDate && <p className="text-sm text-emerald-700" data-testid="released-on">Released on {s.deliveredDate}{s.receivedBy ? ` to ${s.receivedBy}` : ""}.</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <F label="Received by"><Input value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} /></F>
          <F label="Keys"><Input type="number" value={gate.keys ?? ""} onChange={(e) => setGate((g) => ({ ...g, keys: e.target.value === "" ? null : Number(e.target.value) }))} /></F>
          <F label="Fuel level"><Input value={gate.fuelLevel ?? ""} onChange={(e) => setGate((g) => ({ ...g, fuelLevel: e.target.value }))} placeholder="¼, ½, full…" /></F>
          <F label="Mileage out"><Input type="number" value={gate.mileageOut ?? ""} onChange={(e) => setGate((g) => ({ ...g, mileageOut: e.target.value === "" ? null : Number(e.target.value) }))} /></F>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {([["spareTyre", "Spare tyre"], ["jackAndTools", "Jack & tools"], ["triangle", "Warning triangle"], ["fireExtinguisher", "Fire extinguisher"], ["manual", "Owner's manual"]] as const).map(([k, l]) => (
            <label key={k} className="flex items-center gap-2"><Checkbox checked={!!gate[k]} onCheckedChange={(x) => setGate((g) => ({ ...g, [k]: x === true }))} /> {l}</label>
          ))}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <span className="text-slate-500">Documents handed over:</span>
          {GATE_PASS_DOCS.map((d) => (
            <label key={d} className="flex items-center gap-2"><Checkbox checked={!!gate.documents?.includes(d)}
              onCheckedChange={(x) => setGate((g) => ({ ...g, documents: x === true ? [...(g.documents ?? []), d] : (g.documents ?? []).filter((y) => y !== d) }))} /> {d}</label>
          ))}
        </div>
        <Input value={gate.remarks ?? ""} onChange={(e) => setGate((g) => ({ ...g, remarks: e.target.value }))} placeholder="Remarks (scratches noted, extras given…)" />
        <div className="flex flex-wrap gap-2 justify-end">
          <Button variant="outline" disabled={busy} onClick={() => run("Could not save", () => updateCarSale(s.genericCarSaleId, { gatePass: gate, receivedBy }), "Checklist saved")}>Save checklist</Button>
        </div>
        {/* Phase 4: handing over goes through the release rules (fully paid, approval, documents). */}
        {!s.deliveredDate && !again && <ReleasePanel car={car} run={run} gatePass={gate} receivedBy={receivedBy} />}
      </Section>

      {again ? null : car.linked ? (
        <Section title="Cancel this sale">
          <p className="text-sm text-slate-500">
            Use <b>Buyer returns the car</b> above: the sale line is returned, the car comes back into stock at the same cost and
            what the buyer paid becomes a credit or a refund. To undo the whole sale instead, reverse <Link className="text-indigo-600 underline" href="/generic-sales">sale #{s.genericSaleId}</Link> on the Sales page.
          </p>
        </Section>
      ) : (
      <Section title="Cancel this sale">
        <p className="text-sm text-slate-500">
          First reverse or refund <Link className="text-indigo-600 underline" href="/generic-sales">sale #{s.genericSaleId}</Link> on the Sales page
          (that undoes the money). Then void it here and the car goes back in stock.
        </p>
        <Button variant="outline" className="text-rose-600" disabled={busy} onClick={() => setVoidWhy("")}>Void the car sale</Button>
        {voidWhy != null && (
          <ActDialog title="Void this car sale?" onClose={() => setVoidWhy(null)} action="Void the car sale" danger disabled={!voidWhy.trim()}
            note={`${carTitle(car)} goes back in stock. The money is undone on the Sales page first.`}
            onAct={async () => { await run("Could not void", () => voidCarSale(s.genericCarSaleId, voidWhy.trim()), "Car back in stock"); setVoidWhy(null) }}>
            <F label="Why is the sale cancelled? *"><Input value={voidWhy} onChange={(e) => setVoidWhy(e.target.value)} /></F>
          </ActDialog>
        )}
      </Section>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- DVLA
function DvlaTab({ car, busy, run }: { car: CarVehicleDetail; busy: boolean; run: Run }) {
  const [steps, setSteps] = useState<CarDvlaStep[]>(car.dvla)
  useEffect(() => setSteps(car.dvla), [car.dvla])
  const up = (i: number, p: Partial<CarDvlaStep>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...p } : x)))
  const warn = car.condition === "GhanaUsed"
    ? ["The DVLA changes ownership only with the seller's signed transfer and the original title and VRC: collect them before paying."]
    : []
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-500">
        {car.condition === "GhanaUsed" ? "Change of ownership for a car already on Ghana plates." : "First registration for a car not yet on Ghana plates."}
        {car.sale?.registrationBy === "Buyer" && " The buyer is doing the registration themselves."} Rename, add or remove steps to fit how you work.
      </p>
      <Warnings items={warn} />
      <div className="rounded-lg border bg-white divide-y">
        {steps.map((s, i) => (
          <div key={i} className="grid gap-2 p-2 sm:grid-cols-[auto_1fr_150px_180px_auto] items-center">
            <Checkbox checked={s.isDone} onCheckedChange={(x) => up(i, { isDone: x === true, doneDate: x === true ? (s.doneDate ?? today()) : null })} />
            <Input value={s.step} onChange={(e) => up(i, { step: e.target.value })} className={cn(s.isDone && "line-through text-slate-500")} />
            <Input type="date" value={s.doneDate ?? ""} disabled={!s.isDone} onChange={(e) => up(i, { doneDate: e.target.value })} />
            <Input value={s.reference ?? ""} onChange={(e) => up(i, { reference: e.target.value })} placeholder="Ref. / plate / receipt no." />
            <Button size="sm" variant="ghost" onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
      </div>
      <div className="flex justify-between">
        <Button variant="outline" onClick={() => setSteps((x) => [...x, { step: "", isDone: false }])}><Plus className="h-4 w-4 mr-1" /> Add a step</Button>
        <Button disabled={busy} onClick={() => run("Could not save", () => saveCarDvla(car.genericCarVehicleId, steps), "Checklist saved")}><Save className="h-4 w-4 mr-1" /> Save checklist</Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Documents
function DocumentsTab({ car, busy, run }: { car: CarVehicleDetail; busy: boolean; run: Run }) {
  const [docType, setDocType] = useState(DOC_TYPES[0])
  const [title, setTitle] = useState("")
  const farmId = getUserContextFarmId()
  async function upload(file: File) {
    if (!farmId) throw new Error("No company selected.")
    const up = await uploadExpenseReceipt(file, farmId)
    if (!up.success || !up.path) throw new Error(up.message ?? "Upload failed")
    await addCarDocument(car.genericCarVehicleId, { docType, title: title || null, fileUrl: up.path })
    setTitle("")
  }
  return (
    <div className="space-y-3">
      <Section title="Add a document" note="A photo or scan (JPG, PNG or WebP, up to 4 MB). Take a clear photo of each paper.">
        <div className="grid gap-3 sm:grid-cols-[220px_1fr_auto] items-end">
          <F label="Document">
            <Select value={docType} onValueChange={setDocType}><SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{DOC_TYPES.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent></Select>
          </F>
          <F label="Note (optional)"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. page 1 of 2" /></F>
          <label className={cn("inline-flex cursor-pointer items-center gap-1 rounded-md bg-indigo-600 px-3 py-2 text-sm text-white", busy && "opacity-50 pointer-events-none")}>
            <Upload className="h-4 w-4" /> Upload
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) run("Could not upload", () => upload(f), "Document saved") }} />
          </label>
        </div>
      </Section>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {car.documents.length === 0 && <p className="text-sm text-slate-400">No documents yet.</p>}
        {car.documents.map((d) => {
          const url = toReceiptViewUrl(d.fileUrl, farmId)
          return (
            <div key={d.genericCarDocumentId} className="rounded-lg border bg-white p-2 space-y-1">
              {url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={d.docType} className="h-32 w-full rounded object-cover" /></a> : <div className="h-32 rounded bg-slate-100" />}
              <div className="text-sm font-medium">{d.docType}</div>
              {d.title && <div className="text-xs text-slate-500">{d.title}</div>}
              <div className="flex justify-between items-center text-xs text-slate-400">
                <span>{d.createdAt?.slice(0, 10)}</span>
                <button className="text-rose-600" onClick={() => { if (confirm("Remove this document?")) run("Could not remove", () => deleteCarDocument(d.genericCarDocumentId), "Removed") }}>Remove</button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Box({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return <div className={cn("rounded-lg border bg-white px-3 py-2", strong && "border-indigo-300")}><div className="text-[11px] uppercase text-slate-500">{k}</div><div className={cn("font-semibold", strong && "text-indigo-700")}>{v}</div></div>
}

function Line({ k, v, b, tone }: { k: string; v: string; b?: boolean; tone?: string }) {
  return <div className="flex justify-between gap-2"><span className="text-slate-500">{k}</span><span className={cn(b && "font-semibold", tone)}>{v}</span></div>
}

/** Report 64 Part 8: instead of a "Sell this car" button the counter would refuse, say what stops the sale. */
function NotReadyToSell({ car, sellStages }: { car: CarVehicleDetail; sellStages?: string[] }) {
  const c = carSellCheck(car, sellStages)
  if (c.canSell || c.sold) return null
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="car-not-ready-to-sell">
      <div className="font-medium">This car cannot be sold yet</div>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">{c.blocks.map((b) => <li key={b}>{b}</li>)}</ul>
      {c.notes.map((n) => <p key={n} className="mt-1 text-xs text-amber-800">{n}</p>)}
    </div>
  )
}
