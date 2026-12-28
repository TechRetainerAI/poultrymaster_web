"use client"

// Car dealership -> Consignment management (Phase 4, Part 12).
// A consignment car belongs to its owner: it is never our stock, stock value or cost of sales.
//   Agency (usual): on sale, only our commission and the costs we recover are our revenue; the owner's
//     share is money we hold for them (a customer debt we collect + a supplier debt we owe the owner).
//   Principal: on sale we buy the car from the owner at their share, then sell it as our own.
// Costs we pay on the car are expenses; those charged to the owner are recovered from the sale, or billed
// to the owner if the car is returned unsold. Settling pays the owner from a cash account.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { FitAmount } from "@/components/ui/fit-amount"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { HandCoins, Loader2, PackagePlus, Search } from "lucide-react"
import { ToastAction } from "@/components/ui/toast"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { CarShell, F } from "@/components/generic/cars/car-shell"
import { useCarPermissions } from "@/components/generic/cars/car-dealer-panels"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import { addConsignmentCost, getConsignments, returnConsignment, sellConsignment, settleConsignment, type CarConsignment } from "@/lib/api/generic-car-dealer"
import { consignmentIsOpen, ownerOwesUs } from "@/lib/generic/car-money-status"
import { companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

type Dlg = { kind: "sell" | "cost" | "settle" | "return"; c: CarConsignment } | null
const TONE: Record<string, string> = { Active: "bg-violet-100 text-violet-800", Sold: "bg-indigo-100 text-indigo-800", Settled: "bg-emerald-100 text-emerald-800", Returned: "bg-slate-100 text-slate-600", Cancelled: "bg-slate-100 text-slate-500" }

export default function ConsignmentPage() {
  const { toast } = useToast()
  const fmt = useFmt()
  const [list, setList] = useState<CarConsignment[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [status, setStatus] = useState("open")
  const [q, setQ] = useState("")
  const [loading, setLoading] = useState(true)
  const [dlg, setDlg] = useState<Dlg>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [c, a] = await Promise.all([getConsignments(), getCashAccounts().catch(() => [])])
      setList(c); setAccounts(a.filter((x) => x.isActive && x.accountName !== "Trade-ins (no cash)"))
    } catch (e: any) { toast({ title: "Could not load consignments", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return list.filter((c) => (status === "all" || (status === "open" ? consignmentIsOpen(c) : c.status === status))
      && (!s || [c.consignmentNumber, c.ownerName, c.ownerPhone, c.vin, c.vehicle, c.stockNumber].some((x) => (x ?? "").toLowerCase().includes(s))))
  }, [list, q, status])
  const owed = list.reduce((a, c) => a + (c.ownerStillOwed ?? 0), 0)
  const owedByOwners = list.reduce((a, c) => a + ownerOwesUs(c), 0)
  const onLot = list.filter((c) => c.status === "Active").length

  return (
    <CarShell title="Consignment management" subtitle="Cars we sell for their owners. They are never counted as our stock."
      actions={<Button asChild><Link href="/generic-cars/buy?mode=Consignment"><PackagePlus className="h-4 w-4 mr-1" /> Take in a consignment car</Link></Button>}>
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
        <Kpi k="On the lot for owners" v={onLot} />
        <Kpi k="We owe owners" v={fmt(owed)} />
        <Kpi k="Owners owe us" v={fmt(owedByOwners)} />
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-white p-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="pl-8" placeholder="Owner, phone, VIN, CNS no." value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="w-60">
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="open">On the lot or money owed</SelectItem>
              {["Active", "Sold", "Settled", "Returned", "all"].map((s) => <SelectItem key={s} value={s}>{s === "all" ? "All" : s}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {loading ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div> : (
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>
              <th className="px-3 py-2">Consignment</th><th className="px-3 py-2">Car</th><th className="px-3 py-2">Owner</th><th className="px-3 py-2">Terms</th>
              <th className="px-3 py-2 text-right">Asking / minimum</th><th className="px-3 py-2 text-right">Sold for</th><th className="px-3 py-2 text-right">Owner&apos;s share</th>
              <th className="px-3 py-2 text-right">Still owed</th><th className="px-3 py-2">Status</th><th />
            </tr></thead>
            <tbody>
              {shown.length === 0 && <tr><td colSpan={10} className="px-3 py-8 text-center text-slate-400">No consignment cars.</td></tr>}
              {shown.map((c) => (
                <tr key={c.consignmentId} className="border-t align-top">
                  <td className="px-3 py-2 font-medium">{c.consignmentNumber}<div className="text-xs text-slate-500">{c.startDate}{c.daysOnLot != null ? ` · ${c.daysOnLot} days` : ""}</div></td>
                  <td className="px-3 py-2"><Link className="text-indigo-700 hover:underline" href={`/generic-cars/${c.vehicleId}`}>{c.vehicle}</Link><div className="font-mono text-xs text-slate-500">{c.vin}</div></td>
                  <td className="px-3 py-2">{c.ownerName}<div className="text-xs text-slate-500">{c.ownerPhone ?? ""}</div></td>
                  <td className="px-3 py-2 text-xs">{c.treatment}<br />{c.commissionType === "Percent" ? `${c.commissionRate}% commission` : c.commissionType === "Flat" ? `${fmt(c.commissionAmount ?? 0)} fee` : `Owner wants ${fmt(c.ownerPrice ?? 0)}`}<br />{c.costResponsibility === "Owner" ? "Costs: we pay first, owner pays us back" : "Costs: ours, unless charged to the owner"}</td>
                  <td className="px-3 py-2 text-right">{c.askingPrice != null ? fmt(c.askingPrice) : "—"}<div className="text-xs text-slate-500">{c.minimumPrice != null ? `min ${fmt(c.minimumPrice)}` : ""}</div></td>
                  <td className="px-3 py-2 text-right">{c.salePrice != null ? fmt(c.salePrice) : "—"}{c.commissionEarned != null && <div className="text-xs text-emerald-700">ours {fmt((c.commissionEarned ?? 0) + (c.costsRecovered ?? 0))}</div>}</td>
                  <td className="px-3 py-2 text-right">{c.ownerShare != null ? fmt(c.ownerShare) : "—"}</td>
                  <td className="px-3 py-2 text-right" data-testid="still-owed">
                    {(c.ownerStillOwed ?? 0) > 0 && <div>we owe owner {fmt(c.ownerStillOwed ?? 0)}</div>}
                    {(c.ownerCostsDue ?? 0) > 0 && <div className="text-amber-700">owner owes us {fmt(c.ownerCostsDue ?? 0)}
                      <div className="text-xs">{c.status === "Returned" ? "costs charged to them, not billed" : "costs charged to them; taken from the sale, or billed if the car goes back"}</div></div>}
                    {c.ownerBill && c.ownerBill.balance > 0 && <div className="text-amber-700">owner owes us {fmt(c.ownerBill.balance)}</div>}
                    {ownerOwesUs(c) <= 0 && !((c.ownerStillOwed ?? 0) > 0) && !((c.buyerStillOwes ?? 0) > 0) && fmt(0)}
                    {c.ownerBill && <Link className="text-xs text-indigo-700 hover:underline" href={`/generic-sales/${c.ownerBill.saleId}`}>bill {c.ownerBill.receiptNumber ?? `#${c.ownerBill.saleId}`}{c.ownerBill.balance > 0 ? "" : " (paid)"}</Link>}
                    {(c.buyerStillOwes ?? 0) > 0 && <div className="text-xs text-rose-600">buyer owes {fmt(c.buyerStillOwes ?? 0)}</div>}
                  </td>
                  <td className="px-3 py-2"><span className={cn("rounded-full px-2 py-0.5 text-xs", TONE[c.status] ?? "bg-slate-100")}>{c.status}</span>
                    {c.status === "Returned" && c.returnReason && <div className="max-w-[180px] text-[11px] text-slate-500">{c.returnReason}</div>}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                    {c.status === "Active" && (<>
                      <Button size="sm" onClick={() => setDlg({ kind: "sell", c })}><HandCoins className="h-4 w-4 mr-1" />Sell</Button>
                      <Button size="sm" variant="outline" onClick={() => setDlg({ kind: "cost", c })}>Add cost</Button>
                      <Button size="sm" variant="ghost" onClick={() => setDlg({ kind: "return", c })}>Return</Button>
                    </>)}
                    {(c.ownerStillOwed ?? 0) > 0 && <Button size="sm" variant="outline" onClick={() => setDlg({ kind: "settle", c })}>Pay owner</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dlg?.kind === "sell" && <SellDialog c={dlg.c} accounts={accounts} fmt={fmt} onClose={() => setDlg(null)} onDone={load} />}
      {dlg?.kind === "cost" && <CostDialog c={dlg.c} accounts={accounts} onClose={() => setDlg(null)} onDone={load} />}
      {dlg?.kind === "settle" && <SettleDialog c={dlg.c} accounts={accounts} fmt={fmt} onClose={() => setDlg(null)} onDone={load} />}
      {dlg?.kind === "return" && <ReturnDialog c={dlg.c} fmt={fmt} onClose={() => setDlg(null)} onDone={load} />}
    </CarShell>
  )
}

function Kpi({ k, v }: { k: string; v: string | number }) {
  return <div className="rounded-lg border bg-white px-3 py-2"><div className="text-[11px] uppercase tracking-wide text-slate-500">{k}</div><FitAmount max="1.125rem" className="font-semibold">{v}</FitAmount></div>
}

function useAct(onClose: () => void, onDone: () => void) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const act = async <T,>(what: string, fn: () => Promise<T>, ok: string, done?: (r: T) => Parameters<typeof toast>[0]) => {
    setBusy(true)
    try { const r = await fn(); toast(done ? done(r) : { title: ok }); onClose(); onDone() }
    catch (e: any) { toast({ title: what, description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return { busy, act }
}

function Accounts({ accounts, value, onChange, label }: { accounts: GenericCashAccount[]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <F label={label}>
      <Select value={value} onValueChange={onChange}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent></Select>
    </F>
  )
}

function SellDialog({ c, accounts, fmt, onClose, onDone }: { c: CarConsignment; accounts: GenericCashAccount[]; fmt: (n: number) => string; onClose: () => void; onDone: () => void }) {
  const perms = useCarPermissions()
  const { busy, act } = useAct(onClose, onDone)
  const [price, setPrice] = useState(c.askingPrice ? String(c.askingPrice) : "")
  const [buyer, setBuyer] = useState({ name: "", phone: "", ghanaCard: "" })
  const [paid, setPaid] = useState("")
  const [method, setMethod] = useState("Bank")
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].genericCashAccountId) : "")
  const p = Number(price) || 0
  const below = c.minimumPrice != null && p > 0 && p < c.minimumPrice
  const commission = c.commissionType === "Percent" ? Math.round(p * (c.commissionRate ?? 0)) / 100 : c.commissionType === "Flat" ? (c.commissionAmount ?? 0) : Math.max(0, p - (c.ownerPrice ?? 0))
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Sell {c.vehicle} for {c.ownerName}</DialogTitle>
          <DialogDescription>{c.treatment === "Agency"
            ? "Our revenue is the commission and the costs we recover. The rest is the owner's money, owed to them until you pay them."
            : "Principal: we buy the car from the owner at their share, then sell it as our own."}</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Sale price"><Input type="number" value={price} onChange={(e) => setPrice(e.target.value)} /></F>
          <F label="Buyer name *"><Input value={buyer.name} onChange={(e) => setBuyer({ ...buyer, name: e.target.value })} /></F>
          <F label="Phone"><Input value={buyer.phone} onChange={(e) => setBuyer({ ...buyer, phone: e.target.value })} /></F>
          <F label="Ghana Card PIN"><Input value={buyer.ghanaCard} onChange={(e) => setBuyer({ ...buyer, ghanaCard: e.target.value.toUpperCase() })} /></F>
          <F label="Paid now"><Input type="number" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder={price} /></F>
          <F label="Paid by"><Select value={method} onValueChange={setMethod}><SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{["Bank", "Cash", "MoMo", "Cheque"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select></F>
          <Accounts accounts={accounts} value={accountId} onChange={setAccountId} label="Into account" />
        </div>
        {p > 0 && <p className="text-sm text-slate-600">Our commission about <b>{fmt(commission)}</b>; the owner about <b>{fmt(p - commission)}</b> (less costs charged to them).</p>}
        {below && <p className="text-sm text-amber-700">Below the owner&apos;s minimum of {fmt(c.minimumPrice ?? 0)}.{perms?.canOverride ? " You may do this as someone allowed to." : " Ask someone allowed to sell below it."}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !(p > 0) || !buyer.name.trim()} onClick={() => act("Could not sell", () => sellConsignment(c.consignmentId, {
            price: p, buyer: { name: buyer.name, phone: buyer.phone || null, buyerName: buyer.name, buyerPhone: buyer.phone || null, buyerGhanaCard: buyer.ghanaCard || null },
            amountPaid: paid === "" ? p : Number(paid) || 0, paymentMethod: method, cashAccountId: accountId ? Number(accountId) : null, saleDate: companyToday(),
          }), "Consignment car sold")}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Complete sale</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CostDialog({ c, accounts, onClose, onDone }: { c: CarConsignment; accounts: GenericCashAccount[]; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAct(onClose, onDone)
  const [amount, setAmount] = useState("")
  const [desc, setDesc] = useState("")
  const [owner, setOwner] = useState(c.costResponsibility === "Owner")
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].genericCashAccountId) : "")
  const [supplier, setSupplier] = useState("")
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Cost on {c.vehicle}</DialogTitle>
          <DialogDescription>Recorded as our expense. If it is charged to the owner it is recovered from the sale (or billed to them if the car goes back unsold).</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Amount"><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></F>
          <F label="Details"><Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Washing, small repair…" /></F>
          <F label="Paid to"><Input value={supplier} onChange={(e) => setSupplier(e.target.value)} /></F>
          <Accounts accounts={accounts} value={accountId} onChange={setAccountId} label="Paid from" />
        </div>
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={owner} onCheckedChange={(x) => setOwner(x === true)} /> Charge this cost to the owner</label>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !(Number(amount) > 0) || !accountId} onClick={() => act("Could not add the cost", () => addConsignmentCost(c.consignmentId, {
            amount: Number(amount), description: desc || null, chargeToOwner: owner, cashAccountId: Number(accountId), paymentMethod: "Cash",
            supplierName: supplier || null, date: companyToday(),
          }), "Cost recorded")}>Record cost</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SettleDialog({ c, accounts, fmt, onClose, onDone }: { c: CarConsignment; accounts: GenericCashAccount[]; fmt: (n: number) => string; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAct(onClose, onDone)
  const [amount, setAmount] = useState(String(c.ownerStillOwed ?? ""))
  const [method, setMethod] = useState("Bank")
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].genericCashAccountId) : "")
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Pay {c.ownerName}</DialogTitle>
          <DialogDescription>Still owed for {c.consignmentNumber}: {fmt(c.ownerStillOwed ?? 0)}. A part payment leaves the rest owed.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Amount"><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></F>
          <F label="Paid by"><Select value={method} onValueChange={setMethod}><SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{["Bank", "Cash", "MoMo", "Cheque"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select></F>
          <Accounts accounts={accounts} value={accountId} onChange={setAccountId} label="From account" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !(Number(amount) > 0) || !accountId} onClick={() => act("Could not pay the owner", () => settleConsignment(c.consignmentId, {
            amount: Number(amount), cashAccountId: Number(accountId), paymentMethod: method, date: companyToday(),
          }), "Owner paid")}>Pay</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ReturnDialog({ c, fmt, onClose, onDone }: { c: CarConsignment; fmt: (n: number) => string; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAct(onClose, onDone)
  const [reason, setReason] = useState("")
  const [bill, setBill] = useState(true)
  const charged = (c.costs ?? []).filter((x) => x.chargeToOwner && !x.recovered)
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Return {c.vehicle} to {c.ownerName}</DialogTitle>
          <DialogDescription>The car goes back unsold. Nothing leaves our stock because it was never ours.</DialogDescription></DialogHeader>
        <F label="Why *"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></F>
        {charged.length > 0 && <label className="flex items-center gap-2 text-sm"><Checkbox checked={bill} onCheckedChange={(x) => setBill(x === true)} /> Bill the owner {fmt(charged.reduce((a, x) => a + x.amount, 0))} for: {charged.map((x) => x.description.replace(` — ${c.consignmentNumber}`, "")).join(", ")}</label>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !reason.trim()} onClick={() => act("Could not return the car", () => returnConsignment(c.consignmentId, { reason, billOwner: bill, date: companyToday() }), "Car returned to its owner", (r) => r?.saleId
            ? { title: "Car returned to its owner", description: `${c.ownerName} was billed ${fmt(r.billedToOwner)} on ${r.receiptNumber ?? `sale #${r.saleId}`}. It stays in this list until it is paid.`,
                action: <ToastAction altText="Open the bill" asChild><Link href={`/generic-sales/${r.saleId}`}>Open the bill</Link></ToastAction> }
            : { title: "Car returned to its owner" })}>Return the car</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
