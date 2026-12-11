"use client"

// Livestock payroll dialogs shared by /livestock-payroll and its detail page (597).

import { useState } from "react"
import { Banknote, Loader2, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { approveAndPayPayroll, approvePayroll, payPayroll, savePayroll, setPayrollAccount, type CashAccount, type Payroll, type PayrollLineInput, type PayrollStatus, type Staff } from "@/lib/api/livestock"
import { PayrollLinesEditor, payLineNet } from "@/components/livestock/payroll-lines-editor"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const monthStart = () => todayIso().slice(0, 8) + "01"
const monthEnd = () => { const d = new Date(); const e = new Date(d.getFullYear(), d.getMonth() + 1, 0); return `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, "0")}-${String(e.getDate()).padStart(2, "0")}` }

export const PAYROLL_STATUS_CLS: Record<PayrollStatus, string> = {
  Draft: "bg-slate-100 text-slate-700", Approved: "bg-blue-100 text-blue-700", Paid: "bg-emerald-100 text-emerald-700",
  Cancelled: "bg-stone-100 text-stone-500 line-through", Reversed: "bg-amber-100 text-amber-800",
}

export function PayrollRunDialog({ run, staff, accounts, onClose, onDone }: {
  run: Payroll | null; staff: Staff[]; accounts: CashAccount[]; onClose: () => void; onDone: () => void
}) {
  const { toast } = useToast()
  const [start, setStart] = useState(run?.periodStart?.slice(0, 10) ?? monthStart())
  const [end, setEnd] = useState(run?.periodEnd?.slice(0, 10) ?? monthEnd())
  const [accountId, setAccountId] = useState<number | null>(run?.accountId ?? accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [notes, setNotes] = useState(run?.notes ?? "")
  const [lines, setLines] = useState<PayrollLineInput[]>(run?.lines.map((l) => ({ ...l })) ?? [])
  const [saving, setSaving] = useState(false)
  const bad = lines.some((l) => payLineNet(l) < 0)
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-4xl")}>
        <DialogHeader>
          <FormDialogTitle icon={Banknote} color="amber">{run ? `Edit ${run.runNumber}` : "New payroll run"}</FormDialogTitle>
          <DialogDescription>Saved as a draft. Nothing is paid until it is approved and marked paid.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          <FormSection title="Period" color="amber" tinted columns={3}>
            <FormField label="From"><Input type="date" className="bg-white" value={start} onChange={(e) => setStart(e.target.value)} /></FormField>
            <FormField label="To"><Input type="date" className="bg-white" value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></FormField>
            <FormField label="Pay from (cash account)">
              <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}>
                <SelectTrigger className="bg-white"><SelectValue placeholder="Choose when paying" /></SelectTrigger>
                <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          </FormSection>
          <FormSection title="Staff" color="emerald" tinted columns={1}>
            <PayrollLinesEditor lines={lines} onChange={setLines} staff={staff} />
          </FormSection>
          <FormField label="Notes"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={saving || lines.length === 0 || bad || !start || !end} className="bg-amber-700 text-white hover:bg-amber-800" onClick={async () => {
            setSaving(true)
            try { await savePayroll({ periodStart: start, periodEnd: end, accountId, notes: notes.trim() || null, lines }, run?.payrollId); toast({ title: "Payroll saved as draft" }); onDone() }
            catch (e: any) { toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save draft</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * 623. Approve (pay now or pay later) or Mark paid -- one dialog, like poultry
 * 621. The pay date starts at the run's pay date (or today), the account at
 * the run's own; both can be changed. "Approve and pay" is one server call:
 * a refused payment leaves the payroll unapproved.
 */
export function PayDialog({ run, accounts, mode = "pay", onClose, onDone, onOwnerCover }: {
  run: Payroll; accounts: CashAccount[]; mode?: "approve" | "pay"
  onClose: () => void; onDone: () => void
  /** Opens the owner-contribution dialog for this run, paying into accountId. */
  onOwnerCover?: (accountId: number | null) => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [payNow, setPayNow] = useState(true)
  const [date, setDate] = useState(run.payDate ? run.payDate.split("T")[0] : todayIso())
  const [accountId, setAccountId] = useState<number | null>(run.accountId ?? accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [saving, setSaving] = useState(false)
  const paying = mode === "pay" || payNow
  const acct = accounts.find((a) => a.accountId === accountId)
  const short = paying && !!acct && !acct.allowNegative && run.net > acct.balance
  async function submit() {
    setSaving(true)
    try {
      if (mode === "pay") {
        await payPayroll(run.payrollId, date, accountId!); toast({ title: `${run.runNumber} paid` })
      } else if (payNow) {
        await approveAndPayPayroll(run.payrollId, date, accountId!); toast({ title: `${run.runNumber} approved and paid` })
      } else {
        if ((accountId ?? null) !== (run.accountId ?? null)) await setPayrollAccount(run.payrollId, accountId)
        await approvePayroll(run.payrollId)
        toast({ title: `${run.runNumber} approved`, description: "Use Mark paid when the money leaves the account." })
      }
      onDone()
    } catch (e: any) {
      toast({ title: mode === "pay" ? "Not paid" : "Not approved", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setSaving(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader>
          <FormDialogTitle icon={Wallet} color="emerald">{mode === "approve" ? `Approve ${run.runNumber}` : `Mark ${run.runNumber} paid`}</FormDialogTitle>
          <DialogDescription>Net {fmt(run.net)}. When paid, it leaves the account and loan deductions and pay kept as credit are recorded.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {mode === "approve" && (
            <div className="grid gap-2">
              {[{ v: true, t: "Approve and pay now", d: "Approves the payroll and pays it in one step." },
                { v: false, t: "Approve, pay later", d: "Approves only. Use Mark paid when the money goes out." }].map((o) => (
                <label key={String(o.v)} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${payNow === o.v ? "border-emerald-500 bg-emerald-50" : "border-slate-200"}`}>
                  <input type="radio" className="mt-1" checked={payNow === o.v} onChange={() => setPayNow(o.v)} />
                  <span><span className="font-medium">{o.t}</span><span className="block text-xs text-slate-500">{o.d}</span></span>
                </label>
              ))}
            </div>
          )}
          {paying && (
            <FormField label="Pay date">
              <div className="flex gap-2">
                <Input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
                <Button type="button" variant="outline" onClick={() => setDate(todayIso())}>Today</Button>
              </div>
            </FormField>
          )}
          <FormField label={paying ? "Paid from" : "Cash account (paid from)"}>
            <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}>
              <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>{accounts.filter((a) => a.isActive || a.accountId === run.accountId).map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} · {fmt(a.balance)}</SelectItem>)}</SelectContent>
            </Select>
            {short && (
              <p className="mt-1 text-xs text-rose-700">
                {acct!.name} holds only {fmt(acct!.balance)}, less than {fmt(run.net)}. The payment will be refused unless the owner puts money in first.
                {onOwnerCover && <Button type="button" size="sm" variant="link" className="h-auto p-0 pl-1 text-xs" onClick={() => onOwnerCover(accountId)}>Record owner contribution</Button>}
              </p>
            )}
          </FormField>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={saving || (paying && (!accountId || !date || short))} className={FORM_DIALOG_PRIMARY.emerald} onClick={submit}>
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {mode === "pay" ? `Mark paid · ${fmt(run.net)}` : payNow ? `Approve and pay · ${fmt(run.net)}` : "Approve"}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
