"use client"

// Car dealership -> Reservations & deposits (Phase 4, Part 9).
// A reservation holds one car for one customer until it ends (RSV-). A deposit is the customer's money:
// a customer credit, not revenue. On sale it is applied to the sale; on cancellation it is refunded, kept
// for the customer, or retained by the dealer under the agreement (a small charge sale, so it is income).
// Expired reservations free the car automatically; their deposit stays with the customer until handled.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { HandCoins, Loader2, Search } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { CarShell, F } from "@/components/generic/cars/car-shell"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import { addReservationDeposit, cancelReservation, expireReservations, getCarReservations, type CarReservation } from "@/lib/api/generic-car-dealer"
import { depositSplit, reservationIsOpen } from "@/lib/generic/car-money-status"
import { companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const STATUS_TONE: Record<string, string> = {
  Active: "bg-violet-100 text-violet-800", Converted: "bg-emerald-100 text-emerald-800", Cancelled: "bg-slate-100 text-slate-600", Expired: "bg-amber-100 text-amber-800",
}

export default function ReservationsPage() {
  const { toast } = useToast()
  const fmt = useFmt()
  const [list, setList] = useState<CarReservation[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [status, setStatus] = useState("open")
  const [q, setQ] = useState("")
  const [loading, setLoading] = useState(true)
  const [deposit, setDeposit] = useState<CarReservation | null>(null)
  const [cancel, setCancel] = useState<CarReservation | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      await expireReservations().catch(() => null)
      const [r, a] = await Promise.all([getCarReservations(), getCashAccounts().catch(() => [])])
      setList(r); setAccounts(a.filter((x) => x.isActive && x.accountName !== "Trade-ins (no cash)"))
    } catch (e: any) {
      toast({ title: "Could not load reservations", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return list.filter((r) => (status === "all" || (status === "open" ? reservationIsOpen(r) : r.status === status))
      && (!s || [r.reservationNumber, r.customerName, r.customerPhone, r.vin, r.vehicle, r.stockNumber].some((x) => (x ?? "").toLowerCase().includes(s))))
  }, [list, q, status])
  const held = list.filter((r) => r.status === "Active").reduce((a, r) => a + (r.depositLeft ?? 0), 0)
  const leftOver = list.filter((r) => r.status !== "Active").reduce((a, r) => a + (r.depositLeft ?? 0), 0)

  return (
    <CarShell title="Reservations & deposits" subtitle="Cars held for customers, and the deposits they paid"
      actions={<Button asChild variant="outline"><Link href="/generic-cars">Reserve a car from Vehicle stock</Link></Button>}>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-white p-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="pl-8" placeholder="Customer, phone, VIN, reservation no." value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="w-56">
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="open">Active or deposit left</SelectItem>{["Active", "Converted", "Cancelled", "Expired", "all"].map((s) => <SelectItem key={s} value={s}>{s === "all" ? "All" : s}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <span className="text-sm text-slate-600">Deposits held: <b>{fmt(held)}</b></span>
        {leftOver > 0 && <span className="text-sm text-amber-700">Left from ended reservations: <b>{fmt(leftOver)}</b></span>}
      </div>

      {loading ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div> : (
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>
              <th className="px-3 py-2">Reservation</th><th className="px-3 py-2">Car</th><th className="px-3 py-2">Customer</th>
              <th className="px-3 py-2">Held until</th><th className="px-3 py-2 text-right">Agreed price</th><th className="px-3 py-2 text-right">Deposit paid</th>
              <th className="px-3 py-2 text-right">Not yet applied</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" />
            </tr></thead>
            <tbody>
              {shown.length === 0 && <tr><td colSpan={9} className="px-3 py-8 text-center text-slate-400">No reservations.</td></tr>}
              {shown.map((r) => (
                <tr key={r.reservationId} className="border-t">
                  <td className="px-3 py-2 font-medium">{r.reservationNumber}<div className="text-xs text-slate-500">{r.reservedDate}</div></td>
                  <td className="px-3 py-2"><Link className="text-indigo-700 hover:underline" href={`/generic-cars/${r.vehicleId}`}>{r.vehicle}</Link><div className="font-mono text-xs text-slate-500">{r.vin}</div></td>
                  <td className="px-3 py-2">{r.customerName}<div className="text-xs text-slate-500">{r.customerPhone ?? ""}</div></td>
                  <td className={cn("px-3 py-2", r.expiringSoon && r.status === "Active" && "font-medium text-amber-700")}>{r.expiryDate ?? "—"}</td>
                  <td className="px-3 py-2 text-right">{r.agreedPrice != null ? fmt(r.agreedPrice) : "—"}</td>
                  <td className="px-3 py-2 text-right">{fmt(r.depositPaid ?? 0)}</td>
                  <td className="px-3 py-2 text-right">{fmt(r.depositLeft ?? 0)}</td>
                  <td className="px-3 py-2"><span className={cn("rounded-full px-2 py-0.5 text-xs", STATUS_TONE[r.status] ?? "bg-slate-100")}>{r.status}</span>
                    {depositSplit(r, fmt).map((x) => <div key={x.key} className={cn("text-[11px]", x.key === "left" ? "text-amber-700" : "text-slate-500")}>
                      {x.key === "retained" && r.retainedSaleId ? <Link className="text-indigo-700 hover:underline" href={`/generic-sales/${r.retainedSaleId}`}>{x.text}</Link> : x.text}</div>)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                    {r.status === "Active" && (<>
                      <Button size="sm" variant="outline" onClick={() => setDeposit(r)}>Add deposit</Button>
                      <Button size="sm" asChild><Link href={`/generic-cars/sell?car=${r.vehicleId}`}><HandCoins className="h-4 w-4 mr-1" />Sell</Link></Button>
                      <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setCancel(r)}>Cancel</Button>
                    </>)}
                    {r.status === "Expired" && (r.depositLeft ?? 0) > 0 && <Button size="sm" variant="outline" onClick={() => setCancel(r)}>Handle deposit</Button>}
                    {r.status === "Cancelled" && (r.depositLeft ?? 0) > 0 && <Button size="sm" variant="outline" asChild><Link href="/generic-customer-credits">See credit</Link></Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {deposit && <DepositDialog r={deposit} accounts={accounts} fmt={fmt} onClose={() => setDeposit(null)} onDone={load} />}
      {cancel && <CancelDialog r={cancel} accounts={accounts} fmt={fmt} onClose={() => setCancel(null)} onDone={load} />}
    </CarShell>
  )
}

function DepositDialog({ r, accounts, fmt, onClose, onDone }: { r: CarReservation; accounts: GenericCashAccount[]; fmt: (n: number) => string; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast()
  const [amount, setAmount] = useState("")
  const [method, setMethod] = useState("Cash")
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].genericCashAccountId) : "")
  const [ref, setRef] = useState("")
  const [busy, setBusy] = useState(false)
  const due = r.depositRequired ? Math.max(0, r.depositRequired - (r.depositPaid ?? 0)) : 0
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Deposit for {r.reservationNumber}</DialogTitle>
          <DialogDescription>{r.customerName} · {r.vehicle}. Paid so far {fmt(r.depositPaid ?? 0)}{due > 0 ? `; ${fmt(due)} still due` : ""}.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Amount"><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={due > 0 ? String(due) : ""} /></F>
          <F label="Paid by">
            <Select value={method} onValueChange={setMethod}><SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{["Cash", "Bank", "MoMo", "Cheque"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select>
          </F>
          <F label="Into account">
            <Select value={accountId} onValueChange={setAccountId}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent></Select>
          </F>
          <F label="Reference"><Input value={ref} onChange={(e) => setRef(e.target.value)} /></F>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !(Number(amount) > 0) || !accountId} onClick={async () => {
            setBusy(true)
            try {
              await addReservationDeposit(r.reservationId, { amount: Number(amount), cashAccountId: Number(accountId), paymentMethod: method, date: companyToday(), reference: ref || null })
              toast({ title: "Deposit recorded", description: "Held as the customer's credit until the car is sold." }); onClose(); onDone()
            } catch (e: any) { toast({ title: "Could not record the deposit", description: e?.message, variant: "destructive" }) }
            finally { setBusy(false) }
          }}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Record deposit</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CancelDialog({ r, accounts, fmt, onClose, onDone }: { r: CarReservation; accounts: GenericCashAccount[]; fmt: (n: number) => string; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast()
  const left = r.depositLeft ?? 0
  const [handling, setHandling] = useState<"Refund" | "Keep" | "Retain">(left > 0 ? "Refund" : "Keep")
  const [reason, setReason] = useState("")
  const [refund, setRefund] = useState(String(left))
  const [retain, setRetain] = useState("")
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].genericCashAccountId) : "")
  const [busy, setBusy] = useState(false)
  const refunding = handling === "Refund" ? Number(refund) || 0 : handling === "Retain" ? Math.max(0, left - (Number(retain) || 0)) : 0
  const leftAfter = left - refunding - (handling === "Retain" ? Number(retain) || 0 : 0)
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{r.status === "Active" ? `Cancel ${r.reservationNumber}` : `Deposit on ${r.reservationNumber}`}</DialogTitle>
          <DialogDescription>{r.status === "Active" ? "The car becomes available again." : "The reservation has expired."} Deposit not yet applied: {fmt(left)}.</DialogDescription></DialogHeader>
        <F label="Why"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></F>
        {left > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="The deposit">
              <Select value={handling} onValueChange={(v) => setHandling(v as typeof handling)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Refund">Refund it to the customer</SelectItem>
                  <SelectItem value="Keep">Keep it as their credit</SelectItem>
                  <SelectItem value="Retain">Retain it (agreement), refund any rest</SelectItem>
                </SelectContent>
              </Select>
            </F>
            {handling === "Retain" && <F label="Retained by us" hint="Becomes income on a small charge sale"><Input type="number" value={retain} onChange={(e) => setRetain(e.target.value)} /></F>}
            {(handling === "Refund" || (handling === "Retain" && Number(retain) < left)) && (<>
              <F label="Refund amount"><Input type="number" value={handling === "Retain" ? String(Math.max(0, left - (Number(retain) || 0))) : refund} disabled={handling === "Retain"} onChange={(e) => setRefund(e.target.value)} /></F>
              <F label="Refund from">
                <Select value={accountId} onValueChange={setAccountId}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent></Select>
              </F>
            </>)}
          </div>
        )}
        {left > 0 && handling !== "Keep" && <p className="text-sm text-slate-600" data-testid="deposit-split">
          Of {fmt(left)}: {fmt(refunding)} refunded{handling === "Retain" ? `, ${fmt(Number(retain) || 0)} kept by us` : ""}{leftAfter > 0 ? `, ${fmt(leftAfter)} stays as their credit` : ""}.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button variant="destructive" disabled={busy || !reason.trim()} onClick={async () => {
            setBusy(true)
            try {
              const retained = handling === "Retain" ? Number(retain) || 0 : 0
              const done = await cancelReservation(r.reservationId, {
                handling: left > 0 ? handling : "Keep", reason,
                refundAmount: handling === "Refund" ? Number(refund) || 0 : handling === "Retain" ? Math.max(0, left - retained) : 0,
                retainAmount: retained, cashAccountId: accountId ? Number(accountId) : null, paymentMethod: "Cash",
              })
              const parts = [done?.refunded > 0 && `${fmt(done.refunded)} refunded`, done?.retained > 0 && `${fmt(done.retained)} kept by us`, done?.keptAsCredit > 0 && `${fmt(done.keptAsCredit)} left as their credit`].filter(Boolean)
              toast({ title: r.status === "Active" ? "Reservation cancelled" : "Deposit handled", description: parts.length ? `Deposit: ${parts.join(", ")}.` : undefined }); onClose(); onDone()
            } catch (e: any) { toast({ title: "Could not cancel", description: e?.message, variant: "destructive" }) }
            finally { setBusy(false) }
          }}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Confirm</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
