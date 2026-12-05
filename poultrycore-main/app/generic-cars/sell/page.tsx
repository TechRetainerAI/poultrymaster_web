"use client"

// Car dealership -> Car sales counter (migration 553; the till / counter, like Pharmacy and Clothing).
//   - pick the car from the cars on the lot (cards, searchable by make, model, chassis or plate);
//   - buyer details (individual with Ghana Card, or company with TIN);
//   - asking price, agreed price, discount; staff cannot go below the car's floor price;
//   - trade-in: the buyer's car is taken in and its value counts as part payment;
//   - how the rest is paid: in full now, a deposit + instalment plan, or a bank / auto loan;
//     a cheque is held until it clears;
//   - an agent's commission and, for a consignment car, the owner's payout (both owed until paid);
//   - the owner / admin sees cost and profit as the deal is built.
// It saves a normal Generic sale (so cash, the customer's balance and P&L are right) plus the
// car sale record, then opens the car's page to print the invoice, agreement and gate pass.

import { Suspense, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Car, HandCoins, Loader2, Search, X } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { CarShell, F, StatusBadge, Warnings } from "@/components/generic/cars/car-shell"
import { Section, VehicleFields, emptyVehicle, type VehicleForm } from "@/components/generic/cars/vehicle-fields"
import { useCarSettings } from "@/components/generic/cars/use-car-settings"
import { getUserContext } from "@/lib/api/config"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import { addCarCheque, getCarSetup, getCars, type CarPaymentPlan, type CarVehicle } from "@/lib/api/generic-cars"
import { sellCar } from "@/lib/generic/car-actions"
import {
  CONDITIONS, IN_STOCK, buildInstalments, carTitle, commissionFor, labelOf, consignPayoutFor, ghanaCardProblem, round2, vinProblem,
} from "@/lib/generic/cars"
import { cn } from "@/lib/utils"

const n = (s: string) => Number(s) || 0

export default function SellCarPage() {
  return <Suspense fallback={null}><SellCar /></Suspense>
}

function SellCar() {
  const router = useRouter()
  const params = useSearchParams()
  const { toast } = useToast()
  const fmt = useFmt()

  const [loading, setLoading] = useState(true)
  const [cars, setCars] = useState<CarVehicle[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [categories, setCategories] = useState<Record<string, number>>({})
  const [canSeeCost, setCanSeeCost] = useState(false)
  const [carId, setCarId] = useState(params.get("car") ?? "")
  const [saving, setSaving] = useState(false)

  // buyer
  const [buyerType, setBuyerType] = useState<"Individual" | "Company">("Individual")
  const [buyer, setBuyer] = useState({ name: "", phone: "", email: "", address: "", ghanaCard: "", companyName: "", tin: "", regNo: "", contact: "" })
  const sb = (p: Partial<typeof buyer>) => setBuyer((b) => ({ ...b, ...p }))
  // price
  const [agreed, setAgreed] = useState("")
  const [discount, setDiscount] = useState("")
  // trade-in
  const [hasTrade, setHasTrade] = useState(false)
  const [tradeValue, setTradeValue] = useState("")
  const [trade, setTrade] = useState<VehicleForm>({ ...emptyVehicle(), acquisition: "TradeIn", condition: "GhanaUsed" })
  // payment
  const [plan, setPlan] = useState<CarPaymentPlan>("Full")
  const [deposit, setDeposit] = useState("")
  const [method, setMethod] = useState("Bank")
  const [accountId, setAccountId] = useState("")
  const [chequeNo, setChequeNo] = useState("")
  const [chequeBank, setChequeBank] = useState("")
  const [count, setCount] = useState("6")
  const [firstDue, setFirstDue] = useState(() => { const d = new Date(); d.setMonth(d.getMonth() + 1); return d.toISOString().slice(0, 10) })
  const [bank, setBank] = useState({ name: "", ref: "", amount: "" })
  // agent and the rest
  const [agent, setAgent] = useState({ name: "", phone: "", type: "Percent" as "Flat" | "Percent", rate: "" })
  const [regBy, setRegBy] = useState<"Dealer" | "Buyer">("Dealer")
  const [notes, setNotes] = useState("")
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [search, setSearch] = useState("")

  // 554: the dealership's usual terms are the starting values (each sale can change them).
  const settings = useCarSettings()
  const [applied, setApplied] = useState(false)
  useEffect(() => {
    if (!settings || applied) return
    setApplied(true)
    setRegBy(settings.registrationBy); setCount(String(settings.instalmentCount))
    if (settings.commissionPct != null) setAgent((a) => ({ ...a, type: "Percent", rate: a.rate || String(settings.commissionPct) }))
  }, [settings, applied])

  useEffect(() => {
    Promise.all([getCarSetup(), getCars(), getCashAccounts().catch(() => [])])
      .then(([s, list, acc]) => {
        setCanSeeCost(s.canSeeCost); setCategories(s.categories)
        setCars(list.filter((c) => IN_STOCK.includes(c.status) && !c.sale))
        const active = acc.filter((a) => a.isActive && a.accountName !== "Trade-ins (no cash)")
        setAccounts(active); if (active[0]) setAccountId(String(active[0].genericCashAccountId))
      })
      .catch((e) => toast({ title: "Could not load", description: e?.message, variant: "destructive" }))
      .finally(() => setLoading(false))
  }, [toast])

  const car = cars.find((c) => String(c.genericCarVehicleId) === carId) ?? null
  useEffect(() => { if (car && !agreed) setAgreed(car.askingPrice ? String(car.askingPrice) : "") }, [car, agreed])

  const total = round2(n(agreed) - n(discount))
  const tradeNum = hasTrade ? n(tradeValue) : 0
  const rest = round2(total - tradeNum)
  const depositNum = plan === "Full" ? rest : n(deposit)
  const balance = round2(total - tradeNum - depositNum)
  const isCheque = method === "Cheque"
  const schedule = useMemo(() => plan === "Instalment" ? buildInstalments(balance, Math.max(1, Math.floor(n(count))), firstDue) : [],
    [plan, balance, count, firstDue])
  const commission = agent.name.trim() ? commissionFor(agent.type, n(agent.rate), total) : 0
  const payout = car?.acquisition === "Consignment" ? consignPayoutFor(car, total) : 0
  const profit = car?.landedCost != null ? round2(total - car.landedCost - commission - payout) : null
  const minDeposit = settings && settings.minDepositPct > 0 ? round2(total * settings.minDepositPct / 100) : 0

  const problems = useMemo(() => {
    const out: string[] = []
    if (!car) { out.push("Pick the car."); return out }
    if (car.inStock < 1) out.push("This car is not in stock yet (its purchase or stock adjustment is not approved).")
    if (!buyer.name.trim()) out.push(buyerType === "Company" ? "Enter the contact person's name." : "Enter the buyer's name.")
    if (buyerType === "Company" && !buyer.companyName.trim()) out.push("Enter the company name.")
    const gc = ghanaCardProblem(buyer.ghanaCard); if (gc) out.push(gc)
    if (!(total > 0)) out.push("Enter the agreed price.")
    if (!canSeeCost && car.floorPrice != null && total < car.floorPrice) out.push(`Below this car's lowest price (${fmt(car.floorPrice)}). Ask the owner or an admin.`)
    if (hasTrade) {
      if (!(tradeNum > 0)) out.push("Enter the trade-in value.")
      const vp = vinProblem(trade.vin); if (vp) out.push(`Trade-in: ${vp}`)
      if (!trade.make.trim() || !trade.model.trim()) out.push("Trade-in: enter make and model.")
    }
    if (tradeNum > total) out.push("The trade-in is worth more than the price.")
    if (depositNum < 0 || depositNum > rest) out.push("The deposit must be between 0 and what is left to pay.")
    if (depositNum > 0 && !isCheque && !accountId) out.push("Pick the account the money goes into.")
    if (isCheque && plan !== "Full") out.push("A cheque can only be taken for full payment here; take instalments in cash, bank or MoMo.")
    if (isCheque && !chequeNo.trim()) out.push("Enter the cheque number.")
    if (plan === "Instalment" && !(balance > 0)) out.push("Nothing is left to pay in instalments.")
    if (plan === "BankFinance" && !bank.name.trim()) out.push("Enter the bank.")
    if (!canSeeCost && minDeposit > 0 && plan !== "Full" && depositNum + tradeNum < minDeposit)
      out.push(`The deposit (with any trade-in) must be at least ${fmt(minDeposit)} (${settings?.minDepositPct}% of the price). Ask the owner or an admin.`)
    if (agent.name.trim() && !(commission > 0)) out.push("Enter the agent's commission (or clear the agent).")
    return out
  }, [car, buyer, buyerType, total, canSeeCost, hasTrade, tradeNum, trade, depositNum, rest, isCheque, accountId, plan, chequeNo, balance, bank, agent, commission, fmt, minDeposit, settings])

  const warnings = useMemo(() => {
    const w: string[] = []
    if (car && canSeeCost && car.floorPrice != null && total < car.floorPrice) w.push(`Below the floor price of ${fmt(car.floorPrice)} (allowed for you as owner / admin).`)
    if (profit != null && profit < 0) w.push(`This deal loses ${fmt(-profit)} on this car.`)
    if (car && ["InTransit", "AtPort", "Clearing"].includes(car.status)) w.push("This car has not cleared the port yet: the buyer is reserving it before arrival.")
    if (canSeeCost && minDeposit > 0 && plan !== "Full" && depositNum + tradeNum < minDeposit) w.push(`Deposit below your usual ${settings?.minDepositPct}% (${fmt(minDeposit)}); allowed for you as owner / admin.`)
    return w
  }, [car, canSeeCost, total, profit, fmt, minDeposit, plan, depositNum, tradeNum, settings])

  const farmId = getUserContext().farmId ?? null
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? cars.filter((c) => [carTitle(c), c.vin, c.plateNo, c.stockNumber, c.exteriorColour].some((x) => (x ?? "").toLowerCase().includes(q))) : cars
  }, [cars, search])

  async function save() {
    if (problems.length || !car) { toast({ title: "Not yet", description: problems[0], variant: "destructive" }); return }
    if (!car.genericProductId) { toast({ title: "This car has no stock item", variant: "destructive" }); return }
    setSaving(true)
    try {
      const receipt = `CS-${car.stockNumber}-${date.replace(/-/g, "").slice(2)}`
      const cashDeposit = isCheque ? 0 : depositNum
      const res = await sellCar({
        car: { genericCarVehicleId: car.genericCarVehicleId, genericProductId: car.genericProductId, productName: car.productName ?? carTitle(car), acquisition: car.acquisition, ownerName: car.ownerName },
        sale: {
          buyerType, buyerName: buyer.name.trim(), buyerPhone: buyer.phone || null, buyerEmail: buyer.email || null,
          buyerAddress: buyer.address || null, buyerGhanaCard: buyer.ghanaCard || null,
          companyName: buyerType === "Company" ? buyer.companyName : null, companyTin: buyerType === "Company" ? buyer.tin || null : null,
          companyRegNo: buyerType === "Company" ? buyer.regNo || null : null, contactPerson: buyerType === "Company" ? buyer.name : null,
          agreedPrice: n(agreed), discount: n(discount), tradeInValue: tradeNum, deposit: cashDeposit,
          depositMethod: cashDeposit > 0 ? method : null, paymentPlan: plan,
          bankName: plan === "BankFinance" ? bank.name : null, bankFacilityRef: plan === "BankFinance" ? bank.ref || null : null,
          bankAmount: plan === "BankFinance" ? (n(bank.amount) || balance) : null,
          agentName: agent.name.trim() || null, agentPhone: agent.phone || null,
          commissionType: agent.name.trim() ? agent.type : null, commissionRate: agent.name.trim() ? n(agent.rate) : null,
          commissionAmount: commission, registrationBy: regBy, notes: notes || null,
          instalments: schedule,
        },
        saleDate: date, depositAccountId: cashDeposit > 0 ? Number(accountId) : null, receiptNumber: receipt,
        tradeIn: hasTrade ? { vehicle: { ...trade, status: "InPrep", purchaseDate: date } } : null,
        consignPayout: payout, categories,
      })
      if (isCheque && depositNum > 0) {
        await addCarCheque({ genericCarSaleId: res.carSaleId, chequeNo, bankName: chequeBank || null, chequeDate: date, amount: depositNum })
        res.warnings.push("The cheque is held as pending. Mark it cleared on the car's page when the bank pays it.")
      }
      toast({ title: `Sale ${receipt} saved`, description: res.warnings.join(" ") || undefined })
      router.push(`/generic-cars/${car.genericCarVehicleId}?tab=sale`)
    } catch (e: any) {
      toast({ title: "Could not save the sale", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  if (loading) return <CarShell title="Car sales counter"><div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div></CarShell>

  return (
    <CarShell title="Car sales counter" subtitle="Pick the car, then the buyer, the price and how the money comes in">
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <Section title={car ? "The car" : "1. Pick the car"}>
            {!car ? (<>
              <div className="relative max-w-md">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <Input className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search make, model, colour, chassis or plate" />
              </div>
              {cars.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-sm text-slate-500">
                  No car is ready to sell. <a className="text-indigo-700 underline" href="/generic-cars/buy">Receive a car</a> first.
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {shown.map((c) => {
                    const photo = toReceiptViewUrl(c.photoUrl, farmId)
                    return (
                      <button key={c.genericCarVehicleId} type="button" onClick={() => { setCarId(String(c.genericCarVehicleId)); setAgreed("") }}
                        className="flex gap-3 rounded-lg border bg-white p-3 text-left transition hover:border-indigo-400 hover:shadow-sm">
                        <div className="grid h-16 w-20 shrink-0 place-items-center overflow-hidden rounded-md bg-slate-100">
                          {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : <Car className="h-7 w-7 text-slate-400" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-slate-900">{carTitle(c)}</div>
                          <div className="truncate text-xs text-slate-500">{c.stockNumber} · {labelOf(CONDITIONS, c.condition)}{c.exteriorColour ? ` · ${c.exteriorColour}` : ""}</div>
                          <div className="mt-1 flex items-center justify-between gap-2">
                            <StatusBadge status={c.status} />
                            <span className="text-sm font-semibold text-slate-900">{c.askingPrice != null ? fmt(c.askingPrice) : "No price"}</span>
                          </div>
                        </div>
                      </button>
                    )
                  })}
                  {shown.length === 0 && <p className="text-sm text-slate-500">No car matches your search.</p>}
                </div>
              )}
            </>) : (
              <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
                <span className="font-semibold text-slate-900">{carTitle(car)}</span>
                <StatusBadge status={car.status} />
                <span className="font-mono text-xs">{car.vin}</span>
                {car.plateNo && <span>{car.plateNo}</span>}
                {car.askingPrice != null && <span>Asking {fmt(car.askingPrice)}</span>}
                {car.floorPrice != null && <span>Floor {fmt(car.floorPrice)}</span>}
                {car.acquisition === "Consignment" && <span className="text-violet-700">Consignment: owner gets {fmt(payout)}</span>}
                <Button variant="outline" size="sm" className="ml-auto" onClick={() => { setCarId(""); setAgreed("") }}><X className="h-4 w-4 mr-1" /> Change car</Button>
              </div>
            )}
          </Section>

          {car && (<>
          <Section title="Buyer">
            <div className="flex gap-2">
              {(["Individual", "Company"] as const).map((t) => (
                <button key={t} type="button" onClick={() => setBuyerType(t)}
                  className={cn("rounded-md border px-3 py-1 text-sm", buyerType === t ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "text-slate-600")}>{t}</button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {buyerType === "Company" && (<>
                <F label="Company name *"><Input value={buyer.companyName} onChange={(e) => sb({ companyName: e.target.value })} /></F>
                <F label="TIN"><Input value={buyer.tin} onChange={(e) => sb({ tin: e.target.value.toUpperCase() })} /></F>
                <F label="Business registration no."><Input value={buyer.regNo} onChange={(e) => sb({ regNo: e.target.value })} /></F>
              </>)}
              <F label={buyerType === "Company" ? "Contact person *" : "Full name *"}><Input value={buyer.name} onChange={(e) => sb({ name: e.target.value })} /></F>
              <F label="Phone"><Input value={buyer.phone} onChange={(e) => sb({ phone: e.target.value })} /></F>
              <F label="Ghana Card PIN" hint={ghanaCardProblem(buyer.ghanaCard) ?? undefined}><Input value={buyer.ghanaCard} onChange={(e) => sb({ ghanaCard: e.target.value.toUpperCase() })} placeholder="GHA-123456789-0" /></F>
              <F label="Email"><Input type="email" value={buyer.email} onChange={(e) => sb({ email: e.target.value })} /></F>
              <F label="Address" className="sm:col-span-2"><Input value={buyer.address} onChange={(e) => sb({ address: e.target.value })} /></F>
            </div>
          </Section>

          <Section title="Price">
            <div className="grid gap-3 sm:grid-cols-3">
              <F label="Agreed price"><Input type="number" value={agreed} onChange={(e) => setAgreed(e.target.value)} /></F>
              <F label="Discount"><Input type="number" value={discount} onChange={(e) => setDiscount(e.target.value)} /></F>
              <F label="Sale date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></F>
            </div>
          </Section>

          <Section title="Trade-in">
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={hasTrade} onCheckedChange={(x) => setHasTrade(x === true)} /> The buyer is giving us their car in part payment</label>
            {hasTrade && (<>
              <div className="grid gap-3 sm:grid-cols-3">
                <F label="Agreed trade-in value"><Input type="number" value={tradeValue} onChange={(e) => setTradeValue(e.target.value)} /></F>
              </div>
              <VehicleFields v={trade} set={(p) => setTrade((t) => ({ ...t, ...p }))} hideAcquisition canSeeCost={canSeeCost} />
            </>)}
          </Section>

          <Section title="How the rest is paid" note={`Left to pay after any trade-in: ${fmt(rest)}`}>
            <div className="flex flex-wrap gap-2">
              {([["Full", "Full payment now"], ["Instalment", "Deposit + instalments"], ["BankFinance", "Bank / auto loan"]] as const).map(([v, l]) => (
                <button key={v} type="button" onClick={() => setPlan(v)}
                  className={cn("rounded-md border px-3 py-1 text-sm", plan === v ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "text-slate-600")}>{l}</button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {plan !== "Full" && <F label={plan === "BankFinance" ? "Down payment" : "Deposit"}><Input type="number" value={deposit} onChange={(e) => setDeposit(e.target.value)} /></F>}
              <F label="Paid by">
                <Select value={method} onValueChange={setMethod}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{["Bank", "Cash", "MoMo", "Cheque"].map((m) => <SelectItem key={m} value={m}>{m === "Bank" ? "Bank transfer" : m === "MoMo" ? "Mobile money" : m}</SelectItem>)}</SelectContent>
                </Select>
              </F>
              {isCheque ? (<>
                <F label="Cheque no."><Input value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} /></F>
                <F label="Drawn on (bank)"><Input value={chequeBank} onChange={(e) => setChequeBank(e.target.value)} /></F>
              </>) : (
                <F label="Into account">
                  <Select value={accountId} onValueChange={setAccountId}>
                    <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                    <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent>
                  </Select>
                </F>
              )}
            </div>
            {plan === "Instalment" && (
              <div className="space-y-2">
                <div className="grid gap-3 sm:grid-cols-3">
                  <F label="Number of monthly instalments"><Input type="number" min={1} value={count} onChange={(e) => setCount(e.target.value)} /></F>
                  <F label="First due"><Input type="date" value={firstDue} onChange={(e) => setFirstDue(e.target.value)} /></F>
                </div>
                {schedule.length > 0 && (
                  <table className="text-sm"><tbody>
                    {schedule.map((r) => <tr key={r.dueNo}><td className="pr-4 text-slate-500">#{r.dueNo}</td><td className="pr-4">{r.dueDate}</td><td className="text-right">{fmt(r.amount)}</td></tr>)}
                  </tbody></table>
                )}
              </div>
            )}
            {plan === "BankFinance" && (
              <div className="grid gap-3 sm:grid-cols-3">
                <F label="Bank *"><Input value={bank.name} onChange={(e) => setBank((b) => ({ ...b, name: e.target.value }))} /></F>
                <F label="Facility / loan ref."><Input value={bank.ref} onChange={(e) => setBank((b) => ({ ...b, ref: e.target.value }))} /></F>
                <F label="Bank pays" hint="Recorded as paid when the bank disburses"><Input type="number" value={bank.amount} placeholder={String(balance)} onChange={(e) => setBank((b) => ({ ...b, amount: e.target.value }))} /></F>
              </div>
            )}
          </Section>

          <Section title="Agent / broker (optional)">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <F label="Agent name"><Input value={agent.name} onChange={(e) => setAgent((a) => ({ ...a, name: e.target.value }))} /></F>
              <F label="Phone"><Input value={agent.phone} onChange={(e) => setAgent((a) => ({ ...a, phone: e.target.value }))} /></F>
              <F label="Commission">
                <Select value={agent.type} onValueChange={(x) => setAgent((a) => ({ ...a, type: x as "Flat" | "Percent" }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="Percent">% of the sale</SelectItem><SelectItem value="Flat">Flat amount</SelectItem></SelectContent>
                </Select>
              </F>
              <F label={agent.type === "Percent" ? "Rate (%)" : "Amount"} hint={commission > 0 ? `= ${fmt(commission)}, owed to the agent` : undefined}>
                <Input type="number" value={agent.rate} onChange={(e) => setAgent((a) => ({ ...a, rate: e.target.value }))} />
              </F>
            </div>
          </Section>

          <Section title="Registration and notes">
            <div className="grid gap-3 sm:grid-cols-3">
              <F label="DVLA registration / transfer done by">
                <Select value={regBy} onValueChange={(x) => setRegBy(x as "Dealer" | "Buyer")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="Dealer">Us (the dealer)</SelectItem><SelectItem value="Buyer">The buyer (self-registering)</SelectItem></SelectContent>
                </Select>
              </F>
            </div>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Warranty, extras promised, delivery date…" />
          </Section>
          </>)}
        </div>

        <aside className="space-y-3 lg:sticky lg:top-0 self-start">
          <div className="rounded-lg border bg-white p-4 space-y-2 text-sm">
            <h2 className="font-semibold text-slate-800">Deal summary</h2>
            <Row k="Agreed price" v={fmt(n(agreed))} />
            {n(discount) > 0 && <Row k="Discount" v={`− ${fmt(n(discount))}`} />}
            <Row k="Sale total" v={fmt(total)} strong />
            {tradeNum > 0 && <Row k="Trade-in" v={`− ${fmt(tradeNum)}`} />}
            <Row k={plan === "Full" ? "Paid now" : plan === "BankFinance" ? "Down payment" : "Deposit"} v={fmt(depositNum)} />
            <Row k={plan === "BankFinance" ? "From the bank" : "Balance"} v={fmt(balance)} strong />
            {commission > 0 && <Row k="Agent commission" v={fmt(commission)} />}
            {payout > 0 && <Row k="Owner's payout" v={fmt(payout)} />}
            {canSeeCost && car && (<>
              <div className="border-t pt-2" />
              <Row k="Cost of this car" v={fmt(car.landedCost ?? 0)} />
              <Row k="Profit" v={fmt(profit ?? 0)} strong tone={profit != null && profit < 0 ? "text-rose-600" : "text-emerald-700"} />
            </>)}
          </div>
          <Warnings items={warnings} />
          {problems.length > 0 && <p className="text-xs text-slate-500">Still needed: {problems.join(" ")}</p>}
          <Button className="w-full" onClick={save} disabled={saving || !car}>
            {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <HandCoins className="h-4 w-4 mr-1" />} Complete sale
          </Button>
        </aside>
      </div>
    </CarShell>
  )
}

function Row({ k, v, strong, tone }: { k: string; v: string; strong?: boolean; tone?: string }) {
  return <div className="flex justify-between gap-2"><span className="text-slate-500">{k}</span><span className={cn(strong && "font-semibold", tone)}>{v}</span></div>
}
