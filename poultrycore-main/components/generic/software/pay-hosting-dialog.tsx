"use client"

// Record a payment for a server, domain or tool (migration 739): one normal Generic expense, and the
// renewal date moves on. The form reads the service again when it opens, so it pays the right renewal.

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { Banknote, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, Loading, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import { priceText } from "@/components/generic/software/running-bits"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import { getHosting, payHosting, type HostingDetail } from "@/lib/api/generic-software-running"
import { PAY_METHODS } from "@/lib/generic/cleaning"
import { companyCurrency, fmtMoney } from "@/lib/currency"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { AddSelect } from "@/components/generic/software/quick-add"
import { useListsChanged } from "@/lib/generic/software-lists"
import { cn } from "@/lib/utils"

export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

export function PayHostingDialog({ hostingId, onClose, onPaid }: { hostingId: number | null; onClose: () => void; onPaid: () => void }) {
  const { toast } = useToast()
  const [h, setH] = useState<HostingDetail | null>(null)
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [f, setF] = useState({ key: "", amount: "", method: PAY_METHODS[0], accountId: "", date: "", next: "", reference: "" })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setH(null)
    if (!hostingId) return
    let on = true
    Promise.all([getHosting(hostingId), getCashAccounts()]).then(([x, all]) => {
      if (!on) return
      const a = all.filter((y) => y.isActive)
      setAccounts(a); setH(x)
      setF({ key: newKey(), amount: x.price != null && !x.currency ? String(x.price) : "", method: PAY_METHODS[0], accountId: String(a[0]?.genericCashAccountId ?? ""), date: companyToday(), next: x.nextRenewal ?? x.renewalDate ?? "", reference: "" })
    }).catch((e) => { if (on) { toast({ title: "Could not open the payment", description: e?.message, variant: "destructive" }); onClose() } })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostingId])
  useKeptForm("hosting payment", !!hostingId && !!h, f, setF)
  useListsChanged(() => { if (hostingId) getCashAccounts().then((all) => setAccounts(all.filter((y) => y.isActive))).catch(() => {}) })
  const pay = async () => {
    if (!h) return
    setBusy(true)
    try {
      await payHosting(h.hostingId, { key: f.key, amount: Number(f.amount), method: f.method, cashAccountId: Number(f.accountId), date: f.date, reference: f.reference || null, forRenewal: h.renewalDate, nextRenewal: f.next || null })
      toast({ title: "Paid", description: `${fmtMoney(Number(f.amount))} is now an expense.` }); onPaid()
    } catch (e: any) { toast({ title: "Not paid", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={!!hostingId} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader><FormDialogTitle icon={Banknote} color="purple">Pay for {h?.name ?? "this service"}</FormDialogTitle><DialogDescription>It is saved as an expense, “Hosting / Cloud Infrastructure”, and the money leaves the account you choose.</DialogDescription></DialogHeader>
        {!h ? <Loading /> : <div className="grid grid-cols-2 gap-3">
          <p className="col-span-2 text-sm text-slate-600">{priceText(h)}{h.renewalDate ? `. This pays the renewal of ${fmtBusinessDate(h.renewalDate)}.` : "."}{h.currency && ` Write what it cost you in ${companyCurrency().code}.`}</p>
          <F label={`Amount (${companyCurrency().code})`}><Input id="hp-amount" type="number" min="0" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></F>
          <F label="Date"><Input type="date" max={companyToday()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></F>
          <F label="Paid by"><NativeSelect value={f.method} onChange={(method) => setF({ ...f, method })}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</NativeSelect></F>
          <F label="Paid from"><AddSelect add="account" id="hp-account" value={f.accountId} onChange={(accountId) => setF({ ...f, accountId })}><option value="">Choose an account</option>{accounts.map((a) => <option key={a.genericCashAccountId} value={a.genericCashAccountId}>{a.accountName}</option>)}</AddSelect></F>
          <F label="Next renewal"><Input id="hp-next" type="date" min={h.renewalDate ?? undefined} value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></F>
          <F label="Reference"><Input placeholder="Invoice number" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></F>
        </div>}
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="hp-go" className={PRIMARY} disabled={busy || !h || !f.accountId || !f.date || !(Number(f.amount) > 0)} onClick={pay}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Record payment</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
