"use client"

// Car dealership -> open vehicle quotations (Phase 4, migration 731), shown on the Car Sales Counter.
// A quotation is a Draft Generic sale (VQ- number): nothing is sold, held or posted. Confirm turns it into the
// sale (VS- number) with the payment taken now, applying any reservation deposit of the same customer;
// the car must still be sellable. Cancel keeps it on record as cancelled.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FileText, Loader2, Printer } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { F } from "@/components/generic/cars/car-shell"
import { Section } from "@/components/generic/cars/vehicle-fields"
import { cancelQuote, confirmQuote, getCarQuotes, type CarQuote } from "@/lib/api/generic-car-dealer"
import type { GenericCashAccount } from "@/lib/api/generic"
import { printHtml, quotationHtml } from "@/lib/generic/car-print"
import { useAuthStore } from "@/lib/store/auth-store"
import { companyToday } from "@/lib/regional/business-time"

export function CarQuotations({ accounts, fmt, refreshKey, onConfirmed }: {
  accounts: GenericCashAccount[]; fmt: (n: number) => string; refreshKey: number; onConfirmed: (vehicleId: number) => void
}) {
  const { toast } = useToast()
  const business = useAuthStore((s) => s.activeFarmName) ?? "Our dealership"
  const [list, setList] = useState<CarQuote[]>([])
  const [open, setOpen] = useState<{ kind: "confirm" | "cancel"; q: CarQuote } | null>(null)
  const load = useCallback(() => { getCarQuotes().then(setList).catch((e) => toast({ title: "Could not load quotations", description: e?.message, variant: "destructive" })) }, [toast])
  useEffect(() => { load() }, [load, refreshKey])
  if (!list.length) return null

  return (
    <Section title={`Open quotations (${list.length})`} note="Nothing is sold or held until a quotation is confirmed here.">
      <div className="overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>
            <th className="px-3 py-2">Quotation</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">Cars</th>
            <th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2">Valid until</th><th />
          </tr></thead>
          <tbody>
            {list.map((q) => {
              const blocked = q.vehicles.some((v) => !v.stillSellable)
              return (
                <tr key={q.saleId} className="border-t align-top">
                  <td className="px-3 py-2 font-medium"><FileText className="mr-1 inline h-4 w-4 text-slate-400" />{q.quoteNumber}<div className="text-xs text-slate-500">{q.quoteDate}</div></td>
                  <td className="px-3 py-2">{q.customerName}</td>
                  <td className="px-3 py-2 text-xs">{q.vehicles.map((v) => (
                    <div key={v.vehicleId}><Link className="text-indigo-700 hover:underline" href={`/generic-cars/${v.vehicleId}`}>{v.stockNumber} · {v.vehicle}</Link> {fmt(v.price)}
                      {!v.stillSellable && <span className="text-rose-600"> (no longer available)</span>}</div>
                  ))}</td>
                  <td className="px-3 py-2 text-right">{fmt(q.total)}</td>
                  <td className={q.expired ? "px-3 py-2 text-rose-600" : "px-3 py-2"}>{q.expiryDate ?? "—"}{q.expired ? " (expired)" : ""}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                    <Button size="sm" variant="outline" onClick={() => printHtml(quotationHtml(q, business, fmt))}><Printer className="h-4 w-4 mr-1" />View / print</Button>
                    <Button size="sm" disabled={blocked} title={blocked ? "A car on it is no longer available" : undefined} onClick={() => setOpen({ kind: "confirm", q })}>Confirm sale</Button>
                    <Button size="sm" variant="ghost" onClick={() => setOpen({ kind: "cancel", q })}>Cancel</Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {open?.kind === "confirm" && <ConfirmDialog q={open.q} accounts={accounts} fmt={fmt} onClose={() => setOpen(null)} onDone={(id) => { load(); onConfirmed(id) }} />}
      {open?.kind === "cancel" && <CancelDialog q={open.q} onClose={() => setOpen(null)} onDone={load} />}
    </Section>
  )
}

function ConfirmDialog({ q, accounts, fmt, onClose, onDone }: { q: CarQuote; accounts: GenericCashAccount[]; fmt: (n: number) => string; onClose: () => void; onDone: (vehicleId: number) => void }) {
  const { toast } = useToast()
  const [paid, setPaid] = useState(String(q.total))
  const [method, setMethod] = useState("Bank")
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].genericCashAccountId) : "")
  const [busy, setBusy] = useState(false)
  const p = Number(paid) || 0
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Confirm {q.quoteNumber} as a sale</DialogTitle>
          <DialogDescription>{q.customerName} · {fmt(q.total)}. A deposit they hold on a reserved car is applied automatically; the rest stays owed.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Paid now"><Input type="number" value={paid} onChange={(e) => setPaid(e.target.value)} /></F>
          <F label="Paid by"><Select value={method} onValueChange={setMethod}><SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{["Bank", "Cash", "MoMo", "Cheque"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select></F>
          {p > 0 && <F label="Into account"><Select value={accountId} onValueChange={setAccountId}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
            <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent></Select></F>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button disabled={busy || p < 0 || (p > 0 && !accountId)} onClick={async () => {
            setBusy(true)
            try {
              const r = await confirmQuote(q.saleId, { amountPaid: p, paymentMethod: method, cashAccountId: p > 0 ? Number(accountId) : null, saleDate: companyToday() })
              toast({ title: `Sale ${r.receiptNumber ?? q.quoteNumber} saved`, description: r.balance ? `Still owed: ${fmt(r.balance)}` : undefined })
              onClose(); onDone(q.vehicles[0]?.vehicleId)
            } catch (e: any) { toast({ title: "Could not confirm", description: e?.message, variant: "destructive" }) }
            finally { setBusy(false) }
          }}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Confirm sale</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CancelDialog({ q, onClose, onDone }: { q: CarQuote; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast()
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Cancel {q.quoteNumber}?</DialogTitle><DialogDescription>Nothing was posted, so nothing is reversed. It stays on record as cancelled.</DialogDescription></DialogHeader>
        <F label="Why *"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></F>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button variant="destructive" disabled={busy || !reason.trim()} onClick={async () => {
            setBusy(true)
            try { await cancelQuote(q.saleId, reason); toast({ title: "Quotation cancelled" }); onClose(); onDone() }
            catch (e: any) { toast({ title: "Could not cancel", description: e?.message, variant: "destructive" }) }
            finally { setBusy(false) }
          }}>Cancel quotation</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
