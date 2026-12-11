"use client"

/**
 * 624. Water payroll: Approve (pay now / pay later), Mark paid, Change cash
 * account, and Owner covers this payroll. Shared by /water-payroll and
 * /water-payroll/[id] so both pages behave the same.
 */
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FormField } from "@/components/ui/form-section"
import { CheckCircle2, Coins, Loader2, Wallet } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { entryTimestamp } from "@/lib/utils/date-key"
import {
  approveWaterPayrollRun, approveAndPayWaterPayrollRun, markWaterPayrollRunPaid,
  setWaterPayrollRunCashAccount, recordWaterOwnerMoney,
  type WaterCashAccount, type WaterPayrollRun,
} from "@/lib/api/water"

const today = () => new Date().toISOString().split("T")[0]
const money = (n: number) => (n ?? 0).toFixed(2)
const period = (r: Pick<WaterPayrollRun, "periodStart" | "periodEnd">) =>
  `${r.periodStart.split("T")[0]} → ${r.periodEnd.split("T")[0]}`

export type WaterPayTarget = { run: WaterPayrollRun; mode: "approve" | "pay" }

/** Records the owner contribution exactly as the Owner Money page does. */
export async function recordWaterPayrollOwnerCover(
  run: Pick<WaterPayrollRun, "waterPayrollRunId" | "periodStart" | "periodEnd">,
  amount: number, accountId: number, date: string, ownerName = "", notes = "",
) {
  await recordWaterOwnerMoney({
    transactionType: "Contribution", amount, waterCashAccountId: accountId,
    transactionDate: entryTimestamp(date), paymentMethod: null,
    ownerName: ownerName.trim() || null,
    referenceNumber: `Payroll #${run.waterPayrollRunId}`,
    notes: notes.trim() || `To cover payroll ${period(run)}`,
  })
}

function AccountSelect({ accounts, value, onChange, keepId, noneLabel = "— None —" }: {
  accounts: WaterCashAccount[]; value: number; onChange: (v: number) => void; keepId?: number | null; noneLabel?: string
}) {
  return (
    <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
      <SelectContent>
        <SelectItem value="0">{noneLabel}</SelectItem>
        {accounts.filter((a) => a.isActive || a.waterCashAccountId === keepId).map((a) => (
          <SelectItem key={a.waterCashAccountId} value={String(a.waterCashAccountId)}>{a.accountName} · {money(a.currentBalance)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Approve (pay now / pay later) or Mark paid. */
export function WaterPayrollPayDialog({ target, accounts, onClose, onDone, onOwnerCover }: {
  target: WaterPayTarget | null
  accounts: WaterCashAccount[]
  onClose: () => void
  onDone: () => void | Promise<void>
  /** Low balance: hand the run (with the chosen account) to the owner-cover dialog. */
  onOwnerCover?: (run: WaterPayrollRun) => void
}) {
  const { toast } = useToast()
  const [payNow, setPayNow] = useState(true)
  const [payDate, setPayDate] = useState(today())
  const [accountId, setAccountId] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!target) return
    setPayNow(true)
    setPayDate(target.run.payDate ? target.run.payDate.split("T")[0] : today())
    setAccountId(target.run.waterCashAccountId ?? 0)
  }, [target])

  if (!target) return null
  const { run, mode } = target
  const paying = mode === "pay" || payNow
  const acct = accounts.find((a) => a.waterCashAccountId === accountId)
  const short = paying && acct && !acct.allowNegativeBalance && acct.currentBalance < run.totalNetPay
  // Water refuses to pay a run with money to hand over and no account.
  const needsAccount = paying && !accountId && run.totalNetPay > 0

  async function confirm() {
    if (paying && !payDate) return toast({ title: "Pick the pay date", variant: "destructive" })
    if (needsAccount) return toast({ title: "Pick the cash account this payroll is paid from", variant: "destructive" })
    setBusy(true)
    try {
      if (mode === "pay") {
        await markWaterPayrollRunPaid(run.waterPayrollRunId, payDate, accountId || null)
        toast({ title: "Payroll paid", description: "Cash-out posted to the selected account." })
      } else if (payNow) {
        await approveAndPayWaterPayrollRun(run.waterPayrollRunId, payDate, accountId || null)
        toast({ title: "Payroll approved and paid", description: "Expense created and cash-out posted." })
      } else {
        if ((accountId || null) !== (run.waterCashAccountId ?? null))
          await setWaterPayrollRunCashAccount(run.waterPayrollRunId, accountId || null)
        await approveWaterPayrollRun(run.waterPayrollRunId)
        toast({ title: "Payroll approved", description: "Use Mark paid when the money goes out." })
      }
      onClose(); await onDone()
    } catch (e: any) {
      toast({ title: mode === "pay" ? "Payment failed" : "Approve failed", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CheckCircle2 className="w-5 h-5 text-green-600" /> {mode === "approve" ? (run.status === "Reopened" ? "Re-approve payroll" : "Approve payroll") : "Mark paid"}</DialogTitle>
          <DialogDescription>{period(run)} · Net {money(run.totalNetPay)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {mode === "approve" && (
            <div className="grid gap-2">
              {[{ v: true, t: "Approve and pay now", d: "Approves the payroll and posts the cash-out in one step." },
                { v: false, t: "Approve, pay later", d: "Approves only. Use Mark paid when the money goes out." }].map((o) => (
                <label key={String(o.v)} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${payNow === o.v ? "border-blue-500 bg-blue-50" : "border-slate-200"}`}>
                  <input type="radio" className="mt-1" checked={payNow === o.v} onChange={() => setPayNow(o.v)} />
                  <span><span className="font-medium">{o.t}</span><span className="block text-xs text-slate-500">{o.d}</span></span>
                </label>
              ))}
            </div>
          )}
          {paying && (
            <FormField label="Pay date *">
              <div className="flex gap-2">
                <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
                <Button type="button" variant="outline" onClick={() => setPayDate(today())}>Today</Button>
              </div>
            </FormField>
          )}
          <FormField label={paying ? "Pay from cash account *" : "Cash account (paid from)"}>
            <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} keepId={run.waterCashAccountId} />
          </FormField>
          {needsAccount && <p className="text-xs text-amber-700">Pick the account the money leaves from. A payroll with pay to hand over cannot be paid without one.</p>}
          {short && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
              {acct!.accountName} has {money(acct!.currentBalance)}, less than {money(run.totalNetPay)}. The payment will be refused unless the owner puts money in first.
              {onOwnerCover && (
                <Button type="button" size="sm" variant="link" className="h-auto p-0 pl-1 text-xs"
                  onClick={() => { const r = { ...run, waterCashAccountId: accountId }; onClose(); onOwnerCover(r) }}>
                  Record owner contribution
                </Button>
              )}
            </div>
          )}
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button onClick={confirm} disabled={busy}>
              {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {mode === "pay" ? "Mark paid" : payNow ? "Approve and pay" : "Approve"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Change the account a run will be paid from (not Paid / Cancelled). */
export function WaterPayrollAccountDialog({ run, accounts, onClose, onDone }: {
  run: WaterPayrollRun | null; accounts: WaterCashAccount[]; onClose: () => void; onDone: () => void | Promise<void>
}) {
  const { toast } = useToast()
  const [accountId, setAccountId] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (run) setAccountId(run.waterCashAccountId ?? 0) }, [run])
  if (!run) return null

  async function save() {
    if (!run) return
    setBusy(true)
    try {
      await setWaterPayrollRunCashAccount(run.waterPayrollRunId, accountId || null)
      toast({ title: "Cash account changed" }); onClose(); await onDone()
    } catch (e: any) { toast({ title: "Could not change the cash account", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Wallet className="w-5 h-5 text-indigo-600" /> Change cash account</DialogTitle>
          <DialogDescription>The account this payroll will be paid from. No money moves until it is paid.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <FormField label="Cash account (paid from)">
            <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} />
          </FormField>
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button onClick={save} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}Save</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Owner contribution to cover a payroll -- the same record Owner Money makes. */
export function WaterPayrollOwnerDialog({ run, accounts, onClose, onDone }: {
  run: WaterPayrollRun | null; accounts: WaterCashAccount[]; onClose: () => void; onDone: () => void | Promise<void>
}) {
  const { toast } = useToast()
  const [form, setForm] = useState({ amount: 0, accountId: 0, date: today(), ownerName: "", notes: "" })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (run) setForm({ amount: run.totalNetPay, accountId: run.waterCashAccountId ?? 0, date: today(), ownerName: "",
      notes: `To cover payroll ${period(run)}` })
  }, [run])
  if (!run) return null

  async function save() {
    if (!run) return
    if (!(form.amount > 0)) return toast({ title: "Enter an amount", variant: "destructive" })
    if (!form.accountId) return toast({ title: "Pick the cash account the money goes into", variant: "destructive" })
    setBusy(true)
    try {
      await recordWaterPayrollOwnerCover(run, form.amount, form.accountId, form.date, form.ownerName, form.notes)
      toast({ title: "Owner contribution recorded", description: `${money(form.amount)} added to the cash account. It shows on Owner Money.` })
      onClose(); await onDone()
    } catch (e: any) { toast({ title: "Could not record the contribution", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Coins className="w-5 h-5 text-amber-600" /> Owner covers this payroll</DialogTitle>
          <DialogDescription>Records an owner contribution into the cash account, exactly as on Owner Money. The payroll itself does not change.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <FormField label="Amount *"><NumberInput value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: Number(e.target.value) || 0 }))} /></FormField>
          <FormField label="Into cash account *">
            <AccountSelect accounts={accounts} value={form.accountId} onChange={(v) => setForm((f) => ({ ...f, accountId: v }))} noneLabel="— Select —" />
          </FormField>
          <FormField label="Date">
            <div className="flex gap-2">
              <Input type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
              <Button type="button" variant="outline" onClick={() => setForm((f) => ({ ...f, date: today() }))}>Today</Button>
            </div>
          </FormField>
          <FormField label="Owner name"><Input value={form.ownerName} onChange={(e) => setForm((f) => ({ ...f, ownerName: e.target.value }))} /></FormField>
          <FormField label="Notes"><Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} /></FormField>
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button onClick={save} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}Record contribution</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
