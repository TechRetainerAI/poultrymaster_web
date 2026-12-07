"use client"

// Livestock Employee Credit -- poultry's page (app/poultry-employee-credit):
// money the farm KEEPS for staff (pay kept on a payroll, wages owed, an
// opening balance, a deposit), and paying it out later. Wages owed is a staff
// cost when it is recorded; paying it out is not a second cost. Migration 581.

import { useCallback, useEffect, useState } from "react"
import { Eye, Loader2, PiggyBank, Plus, Undo2, Wallet } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField } from "@/components/ui/form-section"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { usePermissions } from "@/hooks/use-permissions"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import {
  EMPLOYEE_CREDIT_KIND_LABEL, getEmployeeCredit, listCashAccounts, listEmployeeCreditEntries, listStaff, postEmployeeCredit, reverseEmployeeCredit,
  type CashAccount, type EmployeeCreditEntry, type EmployeeCreditSummary, type Staff,
} from "@/lib/api/livestock"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const METHODS = ["Cash", "MoMo", "Bank Transfer", "Cheque", "Other"]

function Stat({ label, value }: { label: string; value: string }) {
  return <Card><CardContent className="p-4"><p className="text-xs font-medium uppercase tracking-wider text-slate-500 truncate">{label}</p><div className="text-lg sm:text-xl font-bold mt-1 text-slate-900">{value}</div></CardContent></Card>
}

export default function LivestockEmployeeCreditPage() {
  const fmt = useFmt()
  const logout = useLogout()
  const { can } = usePermissions()
  const [data, setData] = useState<EmployeeCreditSummary | null>(null)
  const [staff, setStaff] = useState<Staff[]>([])
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [entry, setEntry] = useState<{ mode: "add" | "payout"; staffId: number | null } | null>(null)
  const [viewing, setViewing] = useState<{ staffId: number; name: string } | null>(null)
  const canCreate = can("livestock.employee-credit.create")

  const load = useCallback(async () => { try { setData(await getEmployeeCredit()) } catch { setData({ holding: 0, kept: 0, paidOut: 0, staffWithCredit: 0, staff: [] }) } }, [])
  useEffect(() => { load(); listStaff(true).then(setStaff).catch(() => {}); listCashAccounts().then(setAccounts).catch(() => {}) }, [load])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <div className="flex items-end justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><PiggyBank className="h-6 w-6 text-amber-700" /> Employee Credit</h1>
              <p className="text-sm text-slate-500 max-w-2xl">Money the farm is keeping for staff — pay kept on a payroll, wages owed, deposits — and paying it out later.</p>
            </div>
            {canCreate && (
              <div className="flex gap-2">
                <Button variant="outline" className="h-11 sm:h-10" onClick={() => setEntry({ mode: "payout", staffId: null })}><Wallet className="h-4 w-4 mr-1" /> Pay out</Button>
                <Button className="h-11 sm:h-10 bg-amber-700 hover:bg-amber-800" onClick={() => setEntry({ mode: "add", staffId: null })}><Plus className="h-4 w-4 mr-1" /> Add credit</Button>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Holding for staff" value={fmt(data?.holding ?? 0)} />
            <Stat label="Staff with credit" value={String(data?.staffWithCredit ?? 0)} />
            <Stat label="Kept so far" value={fmt(data?.kept ?? 0)} />
            <Stat label="Paid out" value={fmt(data?.paidOut ?? 0)} />
          </div>
          <Card><CardContent className="p-0 overflow-x-auto">
            {!data ? <p className="p-6 text-sm text-slate-500">Loading…</p> : data.staff.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">Nothing kept for staff yet.</p> : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Staff</TableHead><TableHead>Last entry</TableHead><TableHead className="text-right">Kept</TableHead>
                  <TableHead className="text-right">Paid out</TableHead><TableHead className="text-right">Holding</TableHead><TableHead className="text-right">Actions</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {data.staff.map((s) => (
                    <TableRow key={s.staffId}>
                      <TableCell className="font-medium">{s.name}</TableCell>
                      <TableCell>{s.lastEntry ? formatDateShort(s.lastEntry) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(s.kept)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(s.paidOut)}</TableCell>
                      <TableCell className={cn("text-right tabular-nums font-semibold", s.holding > 0 && "text-amber-800")}>{fmt(s.holding)}</TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <Button size="sm" variant="ghost" title="Entries" onClick={() => setViewing({ staffId: s.staffId, name: s.name })}><Eye className="h-4 w-4" /></Button>
                        {canCreate && s.holding > 0 && <Button size="sm" variant="ghost" title="Pay out" className="text-emerald-700" onClick={() => setEntry({ mode: "payout", staffId: s.staffId })}><Wallet className="h-4 w-4" /></Button>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent></Card>
        </main>
      </div>
      {entry && <EntryDialog mode={entry.mode} staffId={entry.staffId} staff={staff} accounts={accounts} holdingFor={(id) => data?.staff.find((s) => s.staffId === id)?.holding ?? 0}
        onClose={() => setEntry(null)} onDone={() => { setEntry(null); load() }} />}
      {viewing && <EntriesDialog who={viewing} onClose={() => setViewing(null)} onChanged={load} />}
    </div>
  )
}

function EntryDialog({ mode, staffId, staff, accounts, holdingFor, onClose, onDone }: {
  mode: "add" | "payout"; staffId: number | null; staff: Staff[]; accounts: CashAccount[]; holdingFor: (id: number) => number; onClose: () => void; onDone: () => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [who, setWho] = useState<number | null>(staffId)
  const [kind, setKind] = useState<"WagesOwed" | "OpeningBalance" | "Deposit">("WagesOwed")
  const [amount, setAmount] = useState(mode === "payout" && staffId ? String(holdingFor(staffId)) : "")
  const [date, setDate] = useState(todayIso())
  const [accountId, setAccountId] = useState<number | null>(accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [method, setMethod] = useState("Cash")
  const [reference, setReference] = useState("")
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const needsAccount = mode === "payout" || kind === "Deposit"
  const amt = Number(amount) || 0
  const over = mode === "payout" && !!who && amt > holdingFor(who) + 0.005
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader>
          <FormDialogTitle icon={mode === "payout" ? Wallet : PiggyBank} color={mode === "payout" ? "emerald" : "amber"}>{mode === "payout" ? "Pay out employee credit" : "Add employee credit"}</FormDialogTitle>
          <DialogDescription>{mode === "payout" ? "Money the farm was keeping goes to the person." : "Wages owed is a staff cost now; an opening balance is not; a deposit is money they handed in."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <FormField label="Staff *">
            <Select value={who ? String(who) : ""} onValueChange={(v) => setWho(Number(v))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>{staff.map((s) => <SelectItem key={s.staffId} value={String(s.staffId)}>{s.name}{mode === "payout" ? ` · holding ${fmt(holdingFor(s.staffId))}` : ""}</SelectItem>)}</SelectContent></Select>
          </FormField>
          {mode === "add" && (
            <FormField label="Kind">
              <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="WagesOwed">Wages owed</SelectItem><SelectItem value="OpeningBalance">Opening balance</SelectItem><SelectItem value="Deposit">Deposit</SelectItem></SelectContent></Select>
            </FormField>
          )}
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Amount *"><Input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
            <FormField label="Date"><Input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
          </div>
          {needsAccount && (
            <>
              <FormField label={mode === "payout" ? "Paid from *" : "Into *"}>
                <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} · {fmt(a.balance)}</SelectItem>)}</SelectContent></Select>
              </FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="How"><Select value={method} onValueChange={setMethod}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select></FormField>
                <FormField label="Reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></FormField>
              </div>
            </>
          )}
          <FormField label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
          {over && <p className="text-xs text-rose-700">More than the farm is holding for this person.</p>}
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={saving || !who || amt <= 0 || over || (needsAccount && !accountId)} className={mode === "payout" ? FORM_DIALOG_PRIMARY.emerald : "bg-amber-700 text-white hover:bg-amber-800"} onClick={async () => {
            setSaving(true)
            try {
              await postEmployeeCredit({ staffId: who!, kind: mode === "payout" ? "Payout" : kind, amount: amt, date, accountId: needsAccount ? accountId : null,
                method: needsAccount ? method : null, reference: reference.trim() || null, note: note.trim() || null })
              toast({ title: mode === "payout" ? "Paid out" : "Credit added" }); onDone()
            } catch (e: any) { toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{mode === "payout" ? `Pay out · ${fmt(amt)}` : "Add credit"}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EntriesDialog({ who, onClose, onChanged }: { who: { staffId: number; name: string }; onClose: () => void; onChanged: () => void }) {
  const fmt = useFmt()
  const { can } = usePermissions()
  const [rows, setRows] = useState<EmployeeCreditEntry[] | null>(null)
  const [reversing, setReversing] = useState<EmployeeCreditEntry | null>(null)
  const load = useCallback(() => { listEmployeeCreditEntries(who.staffId).then(setRows).catch(() => setRows([])) }, [who.staffId])
  useEffect(() => { load() }, [load])
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-3xl")}>
        <DialogHeader><FormDialogTitle icon={PiggyBank} color="amber">{who.name} · employee credit</FormDialogTitle></DialogHeader>
        <div className="pb-4 overflow-x-auto">
          {!rows ? <p className="text-sm text-slate-500">Loading…</p> : (
            <Table>
              <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Date</TableHead><TableHead>Kind</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Account</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.entryId} className={r.status === "Reversed" ? "opacity-60" : ""}>
                    <TableCell>{r.entryNumber}</TableCell>
                    <TableCell>{formatDateShort(r.date)}</TableCell>
                    <TableCell>{EMPLOYEE_CREDIT_KIND_LABEL[r.kind]}{r.note && <div className="text-xs text-slate-500">{r.note}</div>}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", r.kind === "Payout" && "text-rose-600")}>{r.kind === "Payout" ? "−" : ""}{fmt(r.amount)}</TableCell>
                    <TableCell>{r.accountName ?? "—"}</TableCell>
                    <TableCell>{r.status}</TableCell>
                    <TableCell className="text-right">{r.status === "Posted" && !r.fromPayroll && can("livestock.employee-credit.reverse") && (
                      <Button size="sm" variant="ghost" className="text-amber-700" onClick={() => setReversing(r)}><Undo2 className="h-4 w-4" /></Button>)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
        <PromptDialog open={!!reversing} onOpenChange={(o) => !o && setReversing(null)} title="Reverse this entry?" label="Why" confirmLabel="Reverse" confirmVariant="destructive"
          onSubmit={async (reason) => { await reverseEmployeeCredit(reversing!.entryId, reason); setReversing(null); load(); onChanged() }} />
      </DialogContent>
    </Dialog>
  )
}
