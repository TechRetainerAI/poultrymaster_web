"use client"

// Car dealership -> Buy / receive a car (migration 553).
// Four ways a car comes in: imported by us, brand new from a distributor, bought from a person in
// Ghana, or left with us on consignment. (A trade-in is taken on the sale desk.)
// Phase 4: saving a bought car is one approved Generic purchase in one database transaction: the car
// becomes a serial unit (VIN) of its model product, owned from the purchase even while it is still on
// the way. A consignment car is recorded for its owner and is never our stock. Shipping, duty,
// clearing and repairs are vehicle costs on the car's page.

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Loader2, Save } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { CarShell, F } from "@/components/generic/cars/car-shell"
import { Section, VehicleFields, emptyVehicle, type VehicleForm } from "@/components/generic/cars/vehicle-fields"
import { useCarSettings } from "@/components/generic/cars/use-car-settings"
import { getCashAccounts, getSuppliers, type GenericCashAccount, type GenericSupplier } from "@/lib/api/generic"
import { getCarSetup, type CarAcquisition, type CarCondition } from "@/lib/api/generic-cars"
import { receiveCar } from "@/lib/generic/car-actions"
import { getUserContext } from "@/lib/api/config"
import { getProjectOptions, type ProjectOption } from "@/lib/api/generic-projects"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { ACQUISITIONS, CONDITIONS, toCedis, vinProblem } from "@/lib/generic/cars"
import { cn } from "@/lib/utils"

import { companyToday } from "@/lib/regional/business-time"
import { companyCurrency } from "@/lib/currency"
const MODES: { value: CarAcquisition; condition: CarCondition }[] = [
  { value: "Import", condition: "ForeignUsed" },
  { value: "Distributor", condition: "BrandNew" },
  { value: "LocalPurchase", condition: "GhanaUsed" },
  { value: "Consignment", condition: "GhanaUsed" },
]

/** What was typed is kept in this browser tab, per company, until the car is saved or cleared. */
const draftKey = () => `vc_car_buy_draft:${getUserContext().farmId ?? ""}`
interface BuyDraft {
  v: VehicleForm; supplierName: string; price: string; priceTouched: boolean; paidNow: string; method: string; accountId: string
  invoice: string; dateBought: string; dateReceived: string; projectId: string
}
const hasEntries = (d: BuyDraft) => !!(d.v.vin || d.v.make || d.v.model || d.v.ownerName || d.supplierName || d.price || d.invoice)

export default function BuyCarPage() {
  const router = useRouter()
  const { toast } = useToast()
  const fmt = useFmt()
  const [v, setV] = useState<VehicleForm>(emptyVehicle())
  const set = (p: Partial<VehicleForm>) => setV((x) => ({ ...x, ...p }))
  const [canSeeCost, setCanSeeCost] = useState(true)
  const [suppliers, setSuppliers] = useState<GenericSupplier[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [saving, setSaving] = useState(false)

  const [supplierName, setSupplierName] = useState("")
  const [price, setPrice] = useState("")
  const [paidNow, setPaidNow] = useState("")
  const [method, setMethod] = useState("Bank")
  const [accountId, setAccountId] = useState("")
  const [invoice, setInvoice] = useState("")
  const [dateBought, setDateBought] = useState(companyToday())
  const [dateReceived, setDateReceived] = useState("")
  // Phase 4: the purchase (and so the car's cost) may belong to a project or contract
  const { enabled: projectsOn } = useProjectsEnabled()
  const [projects, setProjects] = useState<ProjectOption[]>([])
  const [projectId, setProjectId] = useState("general")
  useEffect(() => { if (projectsOn) getProjectOptions().then(setProjects).catch(() => {}) }, [projectsOn])

  // 554: only the ways in and kinds of car the dealer chose in Dealership settings.
  const settings = useCarSettings()
  const modes = MODES.filter((m) => !settings || settings.acquisitions.includes(m.value))
  const conditions = CONDITIONS.filter((c) => !settings || settings.dealsIn.includes(c.value) || c.value === v.condition)
  const [applied, setApplied] = useState(false)
  const [restored, setRestored] = useState(false)
  const loaded = useRef(false)
  const done = useRef(false)
  useEffect(() => {
    try {
      const d = JSON.parse(window.sessionStorage.getItem(draftKey()) ?? "null") as BuyDraft | null
      if (d && hasEntries(d)) {
        setV(d.v); setSupplierName(d.supplierName); setPrice(d.price); setPriceTouched(d.priceTouched); setPaidNow(d.paidNow); setMethod(d.method)
        setAccountId(d.accountId); setInvoice(d.invoice); setDateBought(d.dateBought); setDateReceived(d.dateReceived); setProjectId(d.projectId)
        setApplied(true); setRestored(true)
      }
    } catch { /* storage blocked: start empty */ }
  }, [])
  const clearDraft = () => { try { window.sessionStorage.removeItem(draftKey()) } catch { /* nothing kept */ } }
  useEffect(() => {
    if (!settings || applied) return
    setApplied(true)
    // Phase 4: /generic-cars/buy?mode=Consignment opens on that way in
    const asked = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("mode") : null
    const first = MODES.find((m) => m.value === asked && settings.acquisitions.includes(m.value))
      ?? MODES.find((m) => settings.acquisitions.includes(m.value)) ?? MODES[0]
    const cond = settings.dealsIn.includes(first.condition) ? first.condition : (settings.dealsIn[0] ?? first.condition)
    setV((x) => ({ ...x, acquisition: first.value, condition: cond, currency: settings.importCurrency || x.currency }))
  }, [settings, applied])

  useEffect(() => {
    Promise.all([getCarSetup(), getSuppliers().catch(() => []), getCashAccounts().catch(() => [])])
      .then(([s, sup, acc]) => {
        setCanSeeCost(s.canSeeCost); setSuppliers(sup)
        const active = acc.filter((a) => a.isActive && a.accountName !== "Trade-ins (no cash)")
        setAccounts(active)
        const richest = [...active].sort((a, b) => b.currentBalance - a.currentBalance)[0]
        if (richest) setAccountId((a) => a || String(richest.genericCashAccountId))
      })
      .catch((e) => toast({ title: "Could not load", description: e?.message, variant: "destructive" }))
  }, [toast])

  const isConsign = v.acquisition === "Consignment"
  const isImport = v.acquisition === "Import"
  // An import's price follows the foreign price x rate until the user types their own.
  const [priceTouched, setPriceTouched] = useState(false)
  const suggested = isImport && v.foreignPrice && v.exchangeRate ? toCedis(v.foreignPrice, v.exchangeRate) : null
  useEffect(() => {
    if (!priceTouched && suggested != null) setPrice(String(suggested))
  }, [suggested, priceTouched])
  useEffect(() => {
    if (v.acquisition === "LocalPurchase" && v.ownerName && !supplierName) setSupplierName(v.ownerName)
  }, [v.acquisition, v.ownerName, supplierName])

  useEffect(() => {
    // the first run still has the empty form: writing it would wipe the kept entries
    if (!loaded.current) { loaded.current = true; return }
    if (saving || done.current) return
    const d: BuyDraft = { v, supplierName, price, priceTouched, paidNow, method, accountId, invoice, dateBought, dateReceived, projectId }
    try { if (hasEntries(d)) window.sessionStorage.setItem(draftKey(), JSON.stringify(d)) } catch { /* storage blocked */ }
  }, [saving, v, supplierName, price, priceTouched, paidNow, method, accountId, invoice, dateBought, dateReceived, projectId])

  const priceNum = Number(price) || 0
  const paidNum = paidNow.trim() === "" ? priceNum : Number(paidNow) || 0

  const problems = useMemo(() => {
    const out: string[] = []
    const vin = vinProblem(v.vin); if (vin) out.push(vin)
    if (!v.make.trim() || !v.model.trim()) out.push("Enter the make and model.")
    if (isConsign) {
      if (!v.ownerName?.trim()) out.push("Enter the owner's name.")
    } else {
      if (!supplierName.trim()) out.push(isImport ? "Enter who we bought it from (auction, dealer or agent)." : "Enter who we bought it from.")
      if (!(priceNum > 0)) out.push(`Enter the price in ${companyCurrency().code}.`)
      if (paidNum < 0 || paidNum > priceNum) out.push("Paid now must be between 0 and the price.")
      if (paidNum > 0 && !accountId) out.push("Pick the account the money was paid from.")
      // The purchase is refused when it would take an account below zero (unless the account allows it).
      const acct = accounts.find((a) => String(a.genericCashAccountId) === accountId)
      if (paidNum > 0 && acct && !acct.allowNegativeBalance && paidNum > acct.currentBalance) {
        out.push(`${acct.accountName} has only ${fmt(acct.currentBalance)}. Pay less now (the rest is owed to the supplier) or pick another account.`)
      }
      if (v.acquisition === "LocalPurchase" && !v.ownerName?.trim()) out.push("Enter the seller's name.")
    }
    return out
  }, [v, isConsign, isImport, supplierName, priceNum, paidNum, accountId, accounts, fmt])

  // 750: the chassis number is a car we sold and handed over; the server asks before it is bought back
  const [soldBefore, setSoldBefore] = useState<string | null>(null)
  async function save(buyBack = false) {
    if (problems.length) { toast({ title: "Not yet", description: problems[0], variant: "destructive" }); return }
    setSaving(true)
    try {
      const res = await receiveCar({ ...v, purchaseDate: dateBought, dateReceived: dateReceived || null }, isConsign ? null : {
        supplierName: supplierName.trim(), supplierPhone: v.acquisition === "LocalPurchase" ? v.ownerPhone : null,
        price: priceNum, amountPaid: paidNum, paymentMethod: method,
        cashAccountId: paidNum > 0 ? Number(accountId) : null, invoiceNumber: invoice || null, date: dateBought,
      }, { projects: projectId !== "general" ? { projectId: Number(projectId) } : null, buyBack })
      clearDraft(); done.current = true
      if (res.todo.length > 0) {
        // Saved, but a later step did not go through: say so in green, with what is left to do.
        toast({
          title: "Car saved. Please finish the following:",
          description: <ul className="mt-1 list-disc space-y-1 pl-4">{res.todo.map((t) => <li key={t}>{t}</li>)}</ul>,
          className: "border-emerald-200 bg-emerald-50 text-emerald-950",
          duration: 20000,
        })
      } else {
        toast({ title: "Car recorded", description: "Add shipping, duty, clearing and repair costs on its page." })
      }
      router.push(`/generic-cars/${res.vehicleId}`)
    } catch (e: any) {
      if (!buyBack && /buying it back/i.test(e?.message ?? "")) { setSoldBefore(e.message); return }
      toast({ title: "Could not record the car", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <CarShell title="Buy / receive a car" subtitle="Record a car coming into stock"
      actions={<Button onClick={() => save()} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />} Save car</Button>}>

      {restored && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-900" data-testid="buy-draft-restored">
          <span className="flex-1">What you typed earlier is back. It is not saved as a car until you press Save car.</span>
          <Button size="sm" variant="outline" className="bg-white" onClick={() => { clearDraft(); window.location.reload() }}>Clear and start again</Button>
        </div>
      )}
      <Dialog open={soldBefore != null} onOpenChange={(o) => { if (!o) setSoldBefore(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>You sold this car before</DialogTitle>
            <DialogDescription>{soldBefore} It comes back into stock at the new price; the earlier sale stays on record.</DialogDescription></DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSoldBefore(null)}>No, check the chassis number</Button>
            <Button onClick={() => { setSoldBefore(null); save(true) }}>Yes, buy it back</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Section title="How is this car coming in?">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {modes.map((m) => {
            const a = ACQUISITIONS.find((x) => x.value === m.value)!
            const on = v.acquisition === m.value
            return (
              <button key={m.value} type="button"
                onClick={() => set({ acquisition: m.value, status: null,
                  condition: !settings || settings.dealsIn.includes(m.condition) ? m.condition : (settings.dealsIn[0] ?? m.condition) })}
                className={cn("rounded-lg border p-3 text-left transition", on ? "border-indigo-600 bg-indigo-50 ring-1 ring-indigo-600" : "hover:bg-slate-50")}>
                <div className="font-medium text-slate-900">{a.label}</div>
                <div className="text-xs text-slate-500">{a.hint}</div>
              </button>
            )
          })}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <F label="Condition">
            <Select value={v.condition} onValueChange={(x) => set({ condition: x as CarCondition })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {conditions.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </F>
          <F label="Stage now">
            <Select value={v.status ?? (isImport ? "InTransit" : "InPrep")} onValueChange={(x) => set({ status: x as VehicleForm["status"] })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {isImport && <SelectItem value="InTransit">In transit</SelectItem>}
                {isImport && <SelectItem value="AtPort">At port</SelectItem>}
                {isImport && <SelectItem value="Clearing">Clearing</SelectItem>}
                <SelectItem value="InPrep">In prep / repairs</SelectItem>
                <SelectItem value="Available">Available on lot</SelectItem>
              </SelectContent>
            </Select>
          </F>
          <F label="Date bought"><Input type="date" value={dateBought} onChange={(e) => setDateBought(e.target.value)} /></F>
          <F label="Date received" hint="Leave empty if same as date bought"><Input type="date" value={dateReceived} onChange={(e) => setDateReceived(e.target.value)} /></F>
        </div>
      </Section>

      <VehicleFields v={v} set={set} hideAcquisition canSeeCost={canSeeCost} />

      {!isConsign && (
        <Section title="Payment for the car"
          note="Saved as a normal purchase: the supplier is owed what is not paid now, and it shows on Purchases, Cash and Profit & Loss.">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <F label={isImport ? "Bought from (auction / dealer / agent)" : v.acquisition === "Distributor" ? "Distributor" : "Seller"}>
              <Input list="car-suppliers" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} maxLength={150} />
              <datalist id="car-suppliers">{suppliers.map((s) => <option key={s.genericSupplierId} value={s.supplierName} />)}</datalist>
            </F>
            <F label={`Price in ${companyCurrency().code}`} hint={suggested != null ? `From ${v.currency} ${v.foreignPrice?.toLocaleString()} × ${v.exchangeRate}` : undefined}>
              <Input type="number" value={price} onChange={(e) => { setPrice(e.target.value); setPriceTouched(true) }} />
            </F>
            <F label="Paid now" hint={paidNum < priceNum ? `${fmt(priceNum - paidNum)} owed to the supplier` : "Paid in full"}>
              <Input type="number" value={paidNow} placeholder={price || "0"} onChange={(e) => setPaidNow(e.target.value)} />
            </F>
            <F label="Invoice / receipt no."><Input value={invoice} onChange={(e) => setInvoice(e.target.value)} maxLength={60} /></F>
            {projectsOn && (
              <F label="Project / contract">
                <Select value={projectId} onValueChange={setProjectId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="general">General (no project)</SelectItem>
                    {projects.map((p) => <SelectItem key={p.projectId} value={String(p.projectId)}>{p.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </F>
            )}
            {paidNum > 0 && (<>
              <F label="Paid by">
                <Select value={method} onValueChange={setMethod}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{["Bank", "Cash", "MoMo", "Cheque"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                </Select>
              </F>
              <F label="From account">
                <Select value={accountId} onValueChange={setAccountId}>
                  <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName} · {fmt(a.currentBalance)}</SelectItem>)}</SelectContent>
                </Select>
              </F>
            </>)}
          </div>
        </Section>
      )}

      {problems.length > 0 && (
        <p className="text-sm text-slate-500">Still needed: {problems.join(" ")}</p>
      )}
      <div className="flex justify-end">
        <Button onClick={() => save()} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />} Save car</Button>
      </div>
    </CarShell>
  )
}
