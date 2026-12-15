"use client"

// Livestock Loans (Financing) -- poultry's page (app/poultry-loans): money
// borrowed is neither income nor an expense; repaying the principal is not an
// expense either -- interest and fees are. Numbered loans with lender type,
// borrowed vs received (upfront fees), rate, term, frequency, next payment;
// Draft -> received; repayments split into principal / interest / fees through
// poultry's shared LoanRepaymentDialog (600).

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { ChevronDown, ChevronRight, HandCoins, Landmark, Loader2, Plus, Send, Undo2, Wallet, XCircle } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { useNameFilter } from "@/components/ui/name-filter"
import { LoanRepaymentDialog } from "@/components/cash/loan-repayment-dialog"
import { usePermissions } from "@/hooks/use-permissions"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import {
  LENDER_TYPE_LABEL, activateLoan, cancelLoan, createLoan, getLoanSummary, listCashAccounts, listLoans, repayLoan, reverseLoan,
  type CashAccount, type LenderType, type Loan, type LoanSummary,
} from "@/lib/api/livestock"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const STATUS_CLS: Record<Loan["status"], string> = {
  Draft: "bg-slate-100 text-slate-700", Active: "bg-blue-100 text-blue-700", PaidOff: "bg-emerald-100 text-emerald-700",
  Cancelled: "bg-stone-100 text-stone-500 line-through", Reversed: "bg-amber-100 text-amber-800",
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <Card><CardContent className="p-4"><p className="text-xs font-medium uppercase tracking-wider text-slate-500 truncate">{label}</p><div className="text-lg sm:text-xl font-bold mt-1 text-slate-900 truncate">{value}</div>{hint && <p className="text-xs text-slate-500">{hint}</p>}</CardContent></Card>
}

export default function LivestockLoansPage() {
  const fmt = useFmt()
  const logout = useLogout()
  const { toast } = useToast()
  const { can } = usePermissions()
  const [rows, setRows] = useState<Loan[] | null>(null)
  const [summary, setSummary] = useState<LoanSummary | null>(null)
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [status, setStatus] = useState<"all" | "Active" | "PaidOff" | "Draft" | "Cancelled">("all")
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [adding, setAdding] = useState(false)
  const [repaying, setRepaying] = useState<Loan | null>(null)
  const [receiving, setReceiving] = useState<Loan | null>(null)
  const [prompt, setPrompt] = useState<{ kind: "cancel" | "reverseLoan" | "reverseRepayment"; loan: Loan; id?: number } | null>(null)
  const canCreate = can("livestock.loans.create")

  const load = useCallback(async () => {
    try { const [l, s] = await Promise.all([listLoans(), getLoanSummary()]); setRows(l); setSummary(s) } catch (e: any) { toast({ title: "Could not load", description: e?.message ?? String(e), variant: "destructive" }); setRows([]) }
  }, [toast])
  useEffect(() => { load(); listCashAccounts().then(setAccounts).catch(() => {}) }, [load])
  const allLoans = useMemo(() => rows ?? [], [rows])
  const lenderFilter = useNameFilter(allLoans, (l) => l.lender, { label: "Lender", allLabel: "All lenders" })
  const shown = useMemo(() => lenderFilter.apply(allLoans.filter((l) => status === "all" || l.status === status)), [allLoans, status, lenderFilter.apply])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <div className="flex items-end justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><Landmark className="h-6 w-6 text-amber-700" /> Loans (Financing)</h1>
              <p className="text-sm text-slate-500 max-w-2xl">Borrowed money is <strong>not income</strong>, and repaying it is <strong>not an expense</strong> — only the interest and fees are.</p>
            </div>
            {canCreate && <Button className="h-11 sm:h-10 bg-amber-700 hover:bg-amber-800" onClick={() => setAdding(true)}><Plus className="h-4 w-4 mr-1" /> Record loan</Button>}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Stat label="Still owed" value={fmt(summary?.stillOwed ?? 0)} />
            <Stat label="Borrowed" value={fmt(summary?.borrowed ?? 0)} />
            <Stat label="Principal repaid" value={fmt(summary?.principalRepaid ?? 0)} />
            <Stat label="Cost of borrowing" value={fmt(summary?.costOfBorrowing ?? 0)} hint="Interest and fees" />
            <Stat label="Next payment" value={summary?.nextPayment ? formatDateShort(summary.nextPayment) : "—"} />
          </div>
          <div className="flex flex-wrap items-end gap-1.5">
            <div className="mr-2">{lenderFilter.control}</div>
            {(["all", "Active", "PaidOff", "Draft", "Cancelled"] as const).map((s) => (
              <Button key={s} size="sm" variant={status === s ? "default" : "outline"} className={status === s ? "bg-amber-700 hover:bg-amber-800" : ""} onClick={() => setStatus(s)}>
                {s === "all" ? "All" : s === "PaidOff" ? "Paid off" : s}
              </Button>
            ))}
          </div>
          <Card><CardContent className="p-0 overflow-x-auto">
            {!rows ? <p className="p-6 text-sm text-slate-500">Loading…</p> : shown.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">No loans.</p> : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead className="w-8" /><TableHead>Loan #</TableHead><TableHead>Lender</TableHead><TableHead className="text-right">Borrowed</TableHead>
                  <TableHead className="text-right">Received</TableHead><TableHead className="text-right">Repaid</TableHead><TableHead className="text-right">Still owed</TableHead>
                  <TableHead className="text-right">Interest</TableHead><TableHead className="text-right">Fees</TableHead><TableHead>Next payment</TableHead>
                  <TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {shown.map((l) => (
                    <Fragment key={l.loanId}>
                      <TableRow>
                        <TableCell><Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setOpen((s) => { const n = new Set(s); n.has(l.loanId) ? n.delete(l.loanId) : n.add(l.loanId); return n })}>
                          {open.has(l.loanId) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</Button></TableCell>
                        <TableCell className="font-medium">{l.loanNumber}</TableCell>
                        <TableCell>{l.lender}<div className="text-xs text-slate-500">{LENDER_TYPE_LABEL[l.lenderType]}{l.interestRate ? ` · ${l.interestRate}% ${l.interestType === "Unknown" ? "" : l.interestType.toLowerCase()}` : ""}{l.termMonths ? ` · ${l.termMonths} months` : ""}</div></TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(l.amount)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(l.amountReceived)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(l.repaid)}</TableCell>
                        <TableCell className={cn("text-right tabular-nums font-semibold", l.balance > 0 && "text-rose-600")}>{fmt(l.balance)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(l.interestPaid)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(l.feesPaid)}</TableCell>
                        <TableCell>{l.nextPaymentDue ? formatDateShort(l.nextPaymentDue) : "—"}</TableCell>
                        <TableCell><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", STATUS_CLS[l.status])}>{l.status === "PaidOff" ? "Paid off" : l.status}</span></TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <ViewImpactButton type="loan" id={l.loanId} />
                          {l.status === "Active" && canCreate && <Button size="sm" variant="outline" className="mr-1" onClick={() => setRepaying(l)}><Wallet className="h-4 w-4 mr-1" /> Repay</Button>}
                          {l.status === "Draft" && canCreate && <Button size="sm" variant="ghost" title="Money received" className="text-emerald-700" onClick={() => setReceiving(l)}><Send className="h-4 w-4" /></Button>}
                          {l.status === "Draft" && canCreate && <Button size="sm" variant="ghost" title="Cancel" onClick={() => setPrompt({ kind: "cancel", loan: l })}><XCircle className="h-4 w-4" /></Button>}
                          {(l.status === "Active" || l.status === "PaidOff") && l.repayments.every((r) => r.status === "Reversed") && canCreate &&
                            <Button size="sm" variant="ghost" title="Reverse" className="text-amber-700" onClick={() => setPrompt({ kind: "reverseLoan", loan: l })}><Undo2 className="h-4 w-4" /></Button>}
                        </TableCell>
                      </TableRow>
                      {open.has(l.loanId) && (
                        <TableRow className="hover:bg-transparent"><TableCell colSpan={12} className="bg-slate-50/70 p-3">
                          {l.repayments.length === 0 ? <p className="text-xs text-slate-500">No repayments yet.</p> : (
                            <Table>
                              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Payment #</TableHead><TableHead className="text-right">Principal</TableHead>
                                <TableHead className="text-right">Interest</TableHead><TableHead className="text-right">Fees</TableHead><TableHead className="text-right">Total paid</TableHead>
                                <TableHead>Account</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
                              <TableBody>
                                {l.repayments.map((r) => (
                                  <TableRow key={r.repaymentId} className={r.status === "Reversed" ? "opacity-60" : ""}>
                                    <TableCell>{formatDateShort(r.date)}</TableCell><TableCell>{r.paymentNumber ?? `#${r.repaymentId}`}</TableCell>
                                    <TableCell className="text-right tabular-nums">{fmt(r.principal)}</TableCell><TableCell className="text-right tabular-nums">{fmt(r.interest)}</TableCell>
                                    <TableCell className="text-right tabular-nums">{fmt(r.fees)}</TableCell><TableCell className="text-right tabular-nums font-medium">{fmt(r.total)}</TableCell>
                                    <TableCell>{r.accountName}{r.method ? ` · ${r.method}` : ""}</TableCell><TableCell>{r.status}</TableCell>
                                    <TableCell className="text-right whitespace-nowrap"><ViewImpactButton type="loan-repayment" id={r.repaymentId} />{r.status === "Posted" && canCreate && <Button size="sm" variant="ghost" className="text-amber-700" onClick={() => setPrompt({ kind: "reverseRepayment", loan: l, id: r.repaymentId })}><Undo2 className="h-4 w-4" /></Button>}</TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          )}
                          {l.notes && <p className="mt-2 text-xs text-slate-600">Notes: {l.notes}</p>}
                        </TableCell></TableRow>
                      )}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent></Card>
        </main>
      </div>
      {adding && <NewLoanDialog accounts={accounts} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load() }} />}
      {receiving && <ReceiveDialog loan={receiving} accounts={accounts} onClose={() => setReceiving(null)} onDone={() => { setReceiving(null); load() }} />}
      <LoanRepaymentDialog
        open={!!repaying}
        onOpenChange={(o) => { if (!o) setRepaying(null) }}
        accounts={accounts.map((a) => ({ accountId: a.accountId, accountName: a.name, currentBalance: a.balance, allowNegativeBalance: a.allowNegative, isActive: a.isActive !== false }))}
        fmtMoney={fmt}
        loan={repaying ? { loanId: repaying.loanId, loanNumber: repaying.loanNumber, lenderName: repaying.lender, outstandingPrincipal: repaying.balance, status: "Active", defaultAccountId: repaying.accountId } : null}
        entityLabel="farm"
        loansHref="/livestock-loans"
        onSubmit={(i) => repayLoan({ loanId: i.loanId, date: i.paymentDate ?? todayIso(), principal: i.principalAmount, interest: i.interestAmount, fees: i.feeAmount,
          other: i.otherAmount, accountId: i.accountId, method: i.paymentMethod, reference: i.referenceNumber, notes: i.notes, nextPaymentDue: i.nextPaymentDate })}
        onDone={() => { setRepaying(null); load() }}
      />
      <PromptDialog open={!!prompt} onOpenChange={(o) => !o && setPrompt(null)}
        title={prompt?.kind === "cancel" ? `Cancel ${prompt.loan.loanNumber}?` : prompt?.kind === "reverseLoan" ? `Reverse ${prompt?.loan.loanNumber}?` : "Reverse this repayment?"}
        description={prompt?.kind === "cancel" ? "Nothing was received, so no money moves." : prompt?.kind === "reverseLoan" ? "The money received goes back out of the account." : "The money comes back into the account and the loan is owed again."}
        label="Reason" confirmLabel={prompt?.kind === "cancel" ? "Cancel loan" : "Reverse"} confirmVariant="destructive"
        onSubmit={async (reason) => {
          const p = prompt!
          await (p.kind === "cancel" ? cancelLoan(p.loan.loanId, reason) : p.kind === "reverseLoan" ? reverseLoan("Loan", p.loan.loanId, reason) : reverseLoan("Repayment", p.id!, reason))
          setPrompt(null); load()
        }} />
    </div>
  )
}

function NewLoanDialog({ accounts, onClose, onDone }: { accounts: CashAccount[]; onClose: () => void; onDone: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [f, setF] = useState({ lender: "", lenderType: "Bank" as LenderType, accountNumber: "", amount: "", received: "", date: todayIso(), next: "",
    rate: "", type: "Unknown", term: "", frequency: "Monthly", notes: "" })
  const [accountId, setAccountId] = useState<number | null>(accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [draft, setDraft] = useState(false)
  const [saving, setSaving] = useState(false)
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  const amt = Number(f.amount) || 0
  const recv = f.received === "" ? amt : Number(f.received) || 0
  const ok = f.lender.trim() && amt > 0 && recv <= amt && (draft || !!accountId)
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader><FormDialogTitle icon={Landmark} color="amber">Record loan</FormDialogTitle>
          <DialogDescription>Money borrowed comes into an account. It is financing, not income.</DialogDescription></DialogHeader>
        <div className="min-w-0 space-y-4">
          <FormSection title="Lender" color="amber" tinted columns={3}>
            <FormField label="Lender *"><Input className="bg-white" value={f.lender} onChange={(e) => set("lender", e.target.value)} /></FormField>
            <FormField label="Lender type">
              <Select value={f.lenderType} onValueChange={(v) => set("lenderType", v)}><SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(LENDER_TYPE_LABEL) as LenderType[]).map((t) => <SelectItem key={t} value={t}>{LENDER_TYPE_LABEL[t]}</SelectItem>)}</SelectContent></Select>
            </FormField>
            <FormField label="Account number"><Input className="bg-white" value={f.accountNumber} onChange={(e) => set("accountNumber", e.target.value)} /></FormField>
          </FormSection>
          <FormSection title="Amount" color="emerald" tinted columns={3}>
            <FormField label="Amount borrowed *"><Input type="number" min={0} step="0.01" className="bg-white" value={f.amount} onChange={(e) => set("amount", e.target.value)} /></FormField>
            <FormField label="Amount received" hint="Less any upfront fees"><Input type="number" min={0} step="0.01" className="bg-white" placeholder={f.amount} value={f.received} onChange={(e) => set("received", e.target.value)} /></FormField>
            <FormField label="Start date"><Input type="date" className="bg-white" max={todayIso()} value={f.date} onChange={(e) => set("date", e.target.value)} /></FormField>
            {!draft && <div className="sm:col-span-2"><FormField label="Account that received it *">
              <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}><SelectTrigger className="bg-white"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent></Select>
            </FormField></div>}
            {amt > recv && <p className="sm:col-span-3 text-xs text-slate-600">{fmt(amt - recv)} kept by the lender is a cost of borrowing.</p>}
          </FormSection>
          <FormSection title="Terms" color="blue" tinted columns={3}>
            <FormField label="Interest rate %"><Input type="number" min={0} step="0.01" className="bg-white" value={f.rate} onChange={(e) => set("rate", e.target.value)} /></FormField>
            <FormField label="Interest type"><Select value={f.type} onValueChange={(v) => set("type", v)}><SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="Simple">Simple</SelectItem><SelectItem value="ReducingBalance">Reducing balance</SelectItem><SelectItem value="Flat">Flat</SelectItem><SelectItem value="Unknown">Not sure</SelectItem></SelectContent></Select></FormField>
            <FormField label="Term (months)"><Input type="number" min={1} step={1} className="bg-white" value={f.term} onChange={(e) => set("term", e.target.value)} /></FormField>
            <FormField label="Repayment frequency"><Select value={f.frequency} onValueChange={(v) => set("frequency", v)}><SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
              <SelectContent>{["Weekly", "Monthly", "Quarterly", "Yearly", "At the end", "Irregular"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></FormField>
            <FormField label="Next payment due"><Input type="date" className="bg-white" value={f.next} onChange={(e) => set("next", e.target.value)} /></FormField>
          </FormSection>
          <FormField label="Notes"><Textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></FormField>
          <div className="flex items-center gap-2"><Checkbox id="ln-draft" checked={draft} onCheckedChange={(v) => setDraft(!!v)} /><Label htmlFor="ln-draft" className="text-sm">Not received yet — save as a draft</Label></div>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={!ok || saving} className="bg-amber-700 text-white hover:bg-amber-800" onClick={async () => {
            setSaving(true)
            try {
              const r = await createLoan({ lender: f.lender.trim(), lenderType: f.lenderType, accountNumber: f.accountNumber.trim() || null, amount: amt, amountReceived: recv,
                accountId: draft ? null : accountId, date: f.date, nextPaymentDue: f.next || null, interestRate: f.rate ? Number(f.rate) : null, interestType: f.type,
                termMonths: f.term ? Number(f.term) : null, frequency: f.frequency, notes: f.notes.trim() || null, asDraft: draft })
              toast({ title: `${r.loanNumber} ${draft ? "saved as a draft" : "recorded"}` }); onDone()
            } catch (e: any) { toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{draft ? "Save draft" : `Record · ${fmt(recv)} received`}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ReceiveDialog({ loan, accounts, onClose, onDone }: { loan: Loan; accounts: CashAccount[]; onClose: () => void; onDone: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [date, setDate] = useState(todayIso())
  const [accountId, setAccountId] = useState<number | null>(accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [saving, setSaving] = useState(false)
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader><FormDialogTitle icon={HandCoins} color="emerald">Money received · {loan.loanNumber}</FormDialogTitle>
          <DialogDescription>{fmt(loan.amountReceived)} from {loan.lender} comes into the account.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <FormField label="Date"><Input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
          <FormField label="Into *"><Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
            <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent></Select></FormField>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={!accountId || saving} className={FORM_DIALOG_PRIMARY.emerald} onClick={async () => {
            setSaving(true)
            try { await activateLoan(loan.loanId, { date, accountId: accountId! }); toast({ title: "Loan received" }); onDone() }
            catch (e: any) { toast({ title: "Not done", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Received</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
