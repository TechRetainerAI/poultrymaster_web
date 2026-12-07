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
import { payPayroll, savePayroll, type CashAccount, type Payroll, type PayrollLineInput, type PayrollStatus, type Staff } from "@/lib/api/livestock"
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

export function PayDialog({ run, accounts, onClose, onDone }: { run: Payroll; accounts: CashAccount[]; onClose: () => void; onDone: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [date, setDate] = useState(todayIso())
  const [accountId, setAccountId] = useState<number | null>(run.accountId ?? accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [saving, setSaving] = useState(false)
  const acct = accounts.find((a) => a.accountId === accountId)
  const short = !!acct && !acct.allowNegative && run.net > acct.balance
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader>
          <FormDialogTitle icon={Wallet} color="emerald">Mark {run.runNumber} paid</FormDialogTitle>
          <DialogDescription>{fmt(run.net)} leaves the account. Loan deductions and pay kept as credit are recorded.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <FormField label="Pay date"><Input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
          <FormField label="Paid from">
            <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}>
              <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} · {fmt(a.balance)}</SelectItem>)}</SelectContent>
            </Select>
            {short && <p className="mt-1 text-xs text-rose-700">{acct!.name} holds only {fmt(acct!.balance)}.</p>}
          </FormField>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={saving || !accountId || short} className={FORM_DIALOG_PRIMARY.emerald} onClick={async () => {
            setSaving(true)
            try { await payPayroll(run.payrollId, date, accountId!); toast({ title: `${run.runNumber} paid` }); onDone() }
            catch (e: any) { toast({ title: "Not paid", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Mark paid · {fmt(run.net)}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
