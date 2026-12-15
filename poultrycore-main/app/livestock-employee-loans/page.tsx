"use client"

// Livestock Employee Loans & Advances -- poultry's page (app/poultry-employee-loans),
// on livestock's loans (597): four cards, Active / Paid / All with search, staff
// and type filters, phone cards and a desktop table, a details dialog with the
// repayment statement, and poultry's New / Hand over / Repay / Reverse dialogs.
//
// An advance is not a cost and getting it back is not income; a deduction from
// pay moves no cash -- it is undone by reversing the payroll that made it.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { AlertTriangle, Eye, HandCoins, Info, Loader2, Plus, Undo2, Users, Wallet } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { ReasonSelect } from "@/components/ui/reason-select"
import { CANCEL_REASONS, LOAN_REVERSAL_REASONS } from "@/lib/reversal-reasons"
import { useAuthStore } from "@/lib/store/auth-store"
import { usePermissions } from "@/hooks/use-permissions"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import {
  EMPLOYEE_LOAN_TYPE_LABEL, cancelEmployeeLoan, createEmployeeLoan, disburseEmployeeLoan, getEmployeeLoanSummary, listCashAccounts,
  listEmployeeLoans, listStaff, repayEmployeeLoan, reverseEmployeeLoan, reverseEmployeeLoanRepayment,
  type CashAccount, type EmployeeLoan, type EmployeeLoanRepayment, type EmployeeLoanSummary, type EmployeeLoanType, type Staff,
} from "@/lib/api/livestock"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const PAGE_SIZE = 25
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const fmtDate = (d?: string | null) => (d ? String(d).slice(0, 10) : "—")
const LOAN_TYPES = Object.keys(EMPLOYEE_LOAN_TYPE_LABEL) as EmployeeLoanType[]
const REPAY_LABEL: Record<string, string> = { Payroll: "Payroll deduction", Cash: "Direct payment", Both: "Payroll or direct" }
const STATUS_LABEL: Record<string, string> = { Repaid: "Paid" }
const REPAY_HOW = ["Cash", "MoMo", "Bank Transfer", "Cheque", "Other"]

/** Active / Paid / All -- the three a farm actually asks for. */
const QUICK_FILTERS = [
  { key: "Active", label: "Active" },
  { key: "Repaid", label: "Paid" },
  { key: "", label: "All" },
] as const

function statusClass(status: string) {
  switch (status) {
    case "Active": return "bg-amber-100 text-amber-800"
    case "Repaid": return "bg-emerald-100 text-emerald-700"
    case "Draft": return "bg-slate-100 text-slate-600"
    case "Reversed":
    case "Cancelled": return "bg-slate-200 text-slate-500"
    default: return "bg-slate-100 text-slate-600"
  }
}

function RepaymentHistory({ rows, fmt, canReverse, onReverse }: {
  rows: EmployeeLoanRepayment[]; fmt: (n: number) => string; canReverse: boolean; onReverse: (r: EmployeeLoanRepayment) => void
}) {
  if (rows.length === 0) return <p className="py-3 text-sm text-slate-500">Nothing repaid yet.</p>
  return (
    <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Date</TableHead>
            <TableHead>How</TableHead>
            <TableHead>Reference</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead className="text-right">Balance before</TableHead>
            <TableHead className="text-right">Balance after</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="w-24" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const reversed = r.status === "Reversed"
            return (
              <TableRow key={r.repaymentId} className={cn(reversed && "text-slate-400")}>
                <TableCell className="whitespace-nowrap">{fmtDate(r.date)}</TableCell>
                <TableCell>
                  {r.fromPay ? "Payroll" : r.how}
                  {r.fromPay && <span className="block text-[11px] text-slate-400">no cash moved</span>}
                </TableCell>
                <TableCell className="text-xs">{r.fromPay ? (r.payRunId ? `Payroll run ${r.payRunId}` : "Payroll") : (r.reference || r.accountName || "—")}</TableCell>
                <TableCell className={cn("text-right tabular-nums", reversed && "line-through")}>{fmt(r.amount)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(r.balanceBefore)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(r.balanceBefore - r.amount)}</TableCell>
                <TableCell>{reversed ? <Badge variant="secondary">Reversed</Badge> : <Badge className="bg-emerald-100 text-emerald-700">Posted</Badge>}</TableCell>
                <TableCell className="text-right">
                  {!reversed && !r.fromPay && canReverse && (
                    <Button size="sm" variant="ghost" onClick={() => onReverse(r)}><Undo2 className="h-4 w-4 mr-1" /> Reverse</Button>
                  )}
                  {!reversed && r.fromPay && (
                    <span className="text-[11px] text-slate-400" title="Reverse the payroll run to reverse this repayment.">via payroll</span>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

export default function LivestockEmployeeLoansPage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()
  const fmt = useFmt()
  const { can } = usePermissions()
  const canCreate = can("livestock.employee-loans.create")
  const canReverse = can("livestock.employee-loans.reverse") || canCreate

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Livestock") router.replace("/dashboard")
  }, [activeFarmType, router])

  const [all, setAll] = useState<EmployeeLoan[]>([])
  const [summary, setSummary] = useState<EmployeeLoanSummary | null>(null)
  const [staff, setStaff] = useState<Staff[]>([])
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const [status, setStatus] = useState<string>("Active")
  const [search, setSearch] = useState("")
  const [staffId, setStaffId] = useState<string>("ALL")
  const [loanType, setLoanType] = useState<string>("ALL")
  const [offset, setOffset] = useState(0)
  const [detailId, setDetailId] = useState<number | null>(null)

  const load = useCallback(async () => {
    setError("")
    try {
      const [rows, sum] = await Promise.all([listEmployeeLoans(), getEmployeeLoanSummary()])
      setAll(rows); setSummary(sum)
    } catch (e: any) { setError(e?.message ?? String(e)) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    listStaff().then((s) => setStaff(s.filter((x) => x.isActive))).catch(() => {})
    listCashAccounts().then(setAccounts).catch(() => {})
  }, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return all.filter((l) => (!status || l.status === status)
      && (staffId === "ALL" || String(l.staffId) === staffId)
      && (loanType === "ALL" || l.loanType === loanType)
      && (!q || [l.loanNumber, l.staffName, l.purpose ?? "", l.reference ?? ""].some((x) => x.toLowerCase().includes(q))))
  }, [all, status, search, staffId, loanType])
  const total = filtered.length
  const rows = filtered.slice(offset, offset + PAGE_SIZE)
  const from = total === 0 ? 0 : offset + 1
  const to = Math.min(offset + PAGE_SIZE, total)
  const staffWithActive = new Set(all.filter((l) => l.status === "Active").map((l) => l.staffId)).size
  const detailFor = all.find((l) => l.loanId === detailId) ?? null

  // ---- dialogs ----
  const [newOpen, setNewOpen] = useState(false)
  const [repayFor, setRepayFor] = useState<EmployeeLoan | null>(null)
  const [disburseFor, setDisburseFor] = useState<EmployeeLoan | null>(null)
  const [reversingLoan, setReversingLoan] = useState<EmployeeLoan | null>(null)
  const [reversingRepayment, setReversingRepayment] = useState<EmployeeLoanRepayment | null>(null)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true)
    try { await fn(); toast({ title: ok }); await load(); return true }
    catch (e: any) { toast({ title: "That did not work", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 min-w-0 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-end justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <Users className="h-6 w-6 text-amber-700" /> Employee Loans &amp; Advances
              </h1>
              <p className="text-sm text-slate-500 max-w-2xl">
                Money advanced to staff, and repayments made through payroll or direct payment.
                An advance is <strong>not an expense</strong> — it is money the worker owes you —
                and getting it back is <strong>not income</strong>.
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" asChild className="h-11 sm:h-10"><Link href="/livestock-payroll">Payroll</Link></Button>
              {canCreate && (
                <Button onClick={() => setNewOpen(true)} className="h-11 sm:h-10 bg-amber-700 hover:bg-amber-800"><Plus className="h-4 w-4 mr-1" /> New loan / advance</Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <Stat label="Outstanding" value={fmt(summary?.outstanding ?? 0)} hint="What staff still owe the farm" accent="indigo" />
            <Stat label="Advanced" value={fmt(summary?.advanced ?? 0)} accent="rose" />
            <Stat label="Repaid" value={fmt(summary?.repaid ?? 0)} accent="emerald" />
            <Stat label="Active advances" value={String(summary?.activeCount ?? 0)} hint={`${staffWithActive} member(s) of staff`} />
          </div>

          <div className="flex flex-wrap items-center gap-2 mb-4">
            {QUICK_FILTERS.map((f) => (
              <Button key={f.label} size="sm" variant={status === f.key ? "default" : "outline"}
                className={status === f.key ? "bg-amber-700 hover:bg-amber-800" : ""}
                onClick={() => { setStatus(f.key); setOffset(0) }}>
                {f.label}
              </Button>
            ))}
            <Input value={search} onChange={(e) => { setSearch(e.target.value); setOffset(0) }}
              placeholder="Search number, name, purpose, reference" className="h-9 w-full sm:w-72" />
            <Select value={staffId} onValueChange={(v) => { setStaffId(v); setOffset(0) }}>
              <SelectTrigger className="h-9 w-full sm:w-52"><SelectValue placeholder="All staff" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All staff</SelectItem>
                {staff.map((s) => <SelectItem key={s.staffId} value={String(s.staffId)}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={loanType} onValueChange={(v) => { setLoanType(v); setOffset(0) }}>
              <SelectTrigger className="h-9 w-full sm:w-44"><SelectValue placeholder="All types" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All types</SelectItem>
                {LOAN_TYPES.map((t) => <SelectItem key={t} value={t}>{EMPLOYEE_LOAN_TYPE_LABEL[t]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {error && (
            <Card className="border-red-200 bg-red-50 mb-4"><CardContent className="p-4 text-sm text-red-800">{error}</CardContent></Card>
          )}

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : rows.length === 0 ? (
            <Card><CardContent className="py-8 text-center text-slate-500">
              {status || search || staffId !== "ALL" || loanType !== "ALL" ? "No advances match this filter." : "No advances recorded yet."}
            </CardContent></Card>
          ) : (
            <>
              <MobileCardList
                striped
                defaultOpen
                items={rows}
                getKey={(l: EmployeeLoan) => l.loanId}
                primary={(l: EmployeeLoan) => <>{l.loanNumber} · {l.staffName}</>}
                secondary={(l: EmployeeLoan) => (
                  <><span>{fmtDate(l.date)}</span><span>·</span><span className="text-xs">{EMPLOYEE_LOAN_TYPE_LABEL[l.loanType] ?? l.loanType}</span></>
                )}
                trailing={(l: EmployeeLoan) => <Badge className={statusClass(l.status)}>{STATUS_LABEL[l.status] ?? l.status}</Badge>}
                highlights={(l: EmployeeLoan) => [
                  { label: "Outstanding", value: fmt(l.outstanding), accent: "blue" as const, wide: true },
                  { label: "Advanced", value: fmt(l.amount), accent: "rose" as const },
                  { label: "Repaid", value: fmt(l.repaid), accent: "emerald" as const },
                ]}
                details={(l: EmployeeLoan) => [
                  { label: "Total repayable", value: fmt(l.repayable) },
                  { label: "Repayment", value: REPAY_LABEL[l.repaymentMethod] ?? l.repaymentMethod },
                  { label: "Suggested per payroll", value: l.defaultDeduction ? fmt(l.defaultDeduction) : "—" },
                  { label: "Paid from", value: l.accountName ?? "—" },
                  { label: "Reference", value: l.reference ?? "—" },
                  { label: "Purpose", value: l.purpose ?? "—" },
                  { label: "Repayments", value: String(l.repayments.filter((r) => r.status === "Posted").length) },
                ]}
                actions={(l: EmployeeLoan) => (
                  <>
                    <Button size="sm" variant="outline" className="flex-1 basis-32 h-10" onClick={() => setDetailId(l.loanId)}><Eye className="h-4 w-4 mr-1" /> Details</Button>
                    <ViewImpactButton type="staff-loan" id={l.loanId} label className="flex-1 basis-32 h-10 border" />
                    {l.status === "Draft" && canCreate && (
                      <Button size="sm" variant="outline" className="flex-1 basis-32 h-10" onClick={() => setDisburseFor(l)}><Wallet className="h-4 w-4 mr-1" /> Hand over</Button>
                    )}
                    {l.status === "Active" && canCreate && (
                      <Button size="sm" variant="outline" className="flex-1 basis-32 h-10" onClick={() => setRepayFor(l)}><HandCoins className="h-4 w-4 mr-1" /> Record repayment</Button>
                    )}
                    {l.status === "Draft" && canCreate && (
                      <Button size="sm" variant="ghost" className="h-10" onClick={() => { setReversingLoan(l); setReason("") }}>Cancel</Button>
                    )}
                    {(l.status === "Active" || l.status === "Repaid") && canReverse && (
                      <Button size="sm" variant="ghost" className="h-10" onClick={() => { setReversingLoan(l); setReason("") }}><Undo2 className="h-4 w-4 mr-1" /> Reverse</Button>
                    )}
                  </>
                )}
                desktopTable={
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Loan #</TableHead>
                          <TableHead>Employee</TableHead>
                          <TableHead>Type</TableHead>
                          <TableHead>Issued</TableHead>
                          <TableHead className="text-right">Advanced</TableHead>
                          <TableHead className="text-right">Repayable</TableHead>
                          <TableHead className="text-right">Repaid</TableHead>
                          <TableHead className="text-right">Outstanding</TableHead>
                          <TableHead>Repayment</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="w-52" />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((l) => (
                          <TableRow key={l.loanId} className="cursor-pointer" onClick={() => setDetailId(l.loanId)}>
                            <TableCell className="font-medium whitespace-nowrap">{l.loanNumber}</TableCell>
                            <TableCell>{l.staffName}</TableCell>
                            <TableCell className="text-xs">{EMPLOYEE_LOAN_TYPE_LABEL[l.loanType] ?? l.loanType}</TableCell>
                            <TableCell className="whitespace-nowrap">{fmtDate(l.date)}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmt(l.amount)}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmt(l.repayable)}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmt(l.repaid)}</TableCell>
                            <TableCell className="text-right tabular-nums font-semibold">{fmt(l.outstanding)}</TableCell>
                            <TableCell className="text-xs">{REPAY_LABEL[l.repaymentMethod] ?? l.repaymentMethod}</TableCell>
                            <TableCell><Badge className={statusClass(l.status)}>{STATUS_LABEL[l.status] ?? l.status}</Badge></TableCell>
                            <TableCell onClick={(e) => e.stopPropagation()}>
                              <div className="flex gap-1 justify-end">
                                <Button size="sm" variant="ghost" onClick={() => setDetailId(l.loanId)}><Eye className="h-4 w-4" /></Button>
                                <ViewImpactButton type="staff-loan" id={l.loanId} />
                                {l.status === "Draft" && canCreate && <Button size="sm" variant="outline" onClick={() => setDisburseFor(l)}>Hand over</Button>}
                                {l.status === "Active" && canCreate && <Button size="sm" variant="outline" onClick={() => setRepayFor(l)}>Repay</Button>}
                                {l.status !== "Reversed" && l.status !== "Cancelled" && (l.status === "Draft" ? canCreate : canReverse) && (
                                  <Button size="sm" variant="ghost" onClick={() => { setReversingLoan(l); setReason("") }}><Undo2 className="h-4 w-4" /></Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                }
              />

              <div className="mt-3 flex items-center justify-between text-sm text-slate-500">
                <span>Showing {from}–{to} of {total}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Previous</Button>
                  <Button size="sm" variant="outline" disabled={to >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>Next</Button>
                </div>
              </div>
            </>
          )}

          <Card className="border-sky-200 bg-sky-50 mt-4">
            <CardContent className="p-4 flex items-start gap-2">
              <Info className="h-4 w-4 text-sky-700 mt-0.5 shrink-0" />
              <p className="text-xs text-sky-900">
                Repayments taken from a wage do not show as money coming in, because none did —
                the farm simply paid out less that month. They still reduce what the worker owes.
                To undo one, reverse the payroll run that created it.
              </p>
            </CardContent>
          </Card>
        </main>
      </div>

      <NewLoanDialog open={newOpen} onOpenChange={setNewOpen} staff={staff} accounts={accounts} busy={busy} fmt={fmt}
        onSave={(input) => run(async () => { const r = await createEmployeeLoan(input); setNewOpen(false); void r }, input.handOverNow ? "Advance recorded and handed over" : "Advance recorded")} />

      <DisburseDialog loan={disburseFor} onClose={() => setDisburseFor(null)} accounts={accounts} busy={busy} fmt={fmt}
        onSave={(id, input) => run(async () => { await disburseEmployeeLoan(id, input); setDisburseFor(null) }, "Advance handed over")} />

      <RepayDialog loan={repayFor} onClose={() => setRepayFor(null)} accounts={accounts} busy={busy} fmt={fmt}
        onSave={(input) => run(async () => { await repayEmployeeLoan(input); setRepayFor(null) }, "Repayment recorded")} />

      <LoanDetailDialog loan={detailFor} onClose={() => setDetailId(null)} fmt={fmt} canReverse={canReverse}
        onReverse={(r) => { setReversingRepayment(r); setReason("") }} />

      {/* One reason dialog for both kinds of undo. */}
      <Dialog open={!!reversingLoan || !!reversingRepayment}
        onOpenChange={(o) => { if (!o) { setReversingLoan(null); setReversingRepayment(null); setReason("") } }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
              {reversingRepayment ? "Reverse this repayment" : reversingLoan?.status === "Draft" ? "Cancel this advance" : "Reverse this advance"}
            </DialogTitle>
            <DialogDescription>
              {reversingRepayment
                ? "The repayment stays on the record, marked reversed, and what the worker owes goes back up. Any cash that came in goes back out."
                : reversingLoan?.status === "Draft"
                  ? "Nothing has been handed over, so there is nothing to undo financially."
                  : "The money goes back to the cash account and the claim on the worker disappears. Refused if any repayment is still posted — reverse those first."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Reason</Label>
            <ReasonSelect options={!reversingRepayment && reversingLoan?.status === "Draft" ? CANCEL_REASONS : LOAN_REVERSAL_REASONS} value={reason} onChange={setReason} />
          </div>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => { setReversingLoan(null); setReversingRepayment(null); setReason("") }}>Keep it</Button>
            <Button disabled={busy || !reason.trim()} className="bg-amber-700 hover:bg-amber-800"
              onClick={() => {
                const rep = reversingRepayment
                const loan = reversingLoan
                void run(async () => {
                  if (rep) await reverseEmployeeLoanRepayment(rep.repaymentId, reason)
                  else if (loan) {
                    if (loan.status === "Draft") await cancelEmployeeLoan(loan.loanId, reason)
                    else await reverseEmployeeLoan(loan.loanId, reason)
                  }
                  setReversingLoan(null); setReversingRepayment(null); setReason("")
                }, "Done")
              }}>
              {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Undo it
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ---------------------------------------------------------------------------
type NewLoanInput = Parameters<typeof createEmployeeLoan>[0]

function NewLoanDialog({ open, onOpenChange, staff, accounts, busy, fmt, onSave }: {
  open: boolean; onOpenChange: (o: boolean) => void; staff: Staff[]; accounts: CashAccount[]; busy: boolean
  fmt: (n: number) => string; onSave: (input: NewLoanInput) => Promise<boolean>
}) {
  const blank = () => ({
    staffId: 0, loanType: "EmployeeLoan" as EmployeeLoanType, amount: 0, date: today(), purpose: "",
    repaymentMethod: "Payroll", defaultDeduction: 0, interestEnabled: false, interestAmount: 0,
    handOverNow: true, accountId: accounts.find((a) => a.isDefault)?.accountId ?? 0, reference: "",
  })
  const [f, setF] = useState(blank())
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) setF(blank()) }, [open])

  const totalRepayable = f.amount + (f.interestEnabled ? f.interestAmount : 0)
  const canSave = f.staffId > 0 && f.amount > 0 && (!f.handOverNow || f.accountId > 0)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><HandCoins className="h-5 w-5 text-amber-700" /> New loan or advance</DialogTitle>
          <DialogDescription>This is money the worker will owe you. It is not a cost, and it does not touch Profit &amp; Loss.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label>Employee *</Label>
            <Select value={f.staffId ? String(f.staffId) : ""} onValueChange={(v) => setF({ ...f, staffId: Number(v) })}>
              <SelectTrigger><SelectValue placeholder="Choose a member of staff" /></SelectTrigger>
              <SelectContent>
                {staff.map((s) => <SelectItem key={s.staffId} value={String(s.staffId)}>{s.name}{s.role ? ` — ${s.role}` : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Type *</Label>
            <Select value={f.loanType} onValueChange={(v) => setF({ ...f, loanType: v as EmployeeLoanType })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{LOAN_TYPES.map((t) => <SelectItem key={t} value={t}>{EMPLOYEE_LOAN_TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Amount *</Label>
            <NumberInput step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: Number(e.target.value) || 0 })} />
          </div>
          <div className="space-y-1">
            <Label>Date *</Label>
            <Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label>How will it be repaid?</Label>
            <Select value={f.repaymentMethod} onValueChange={(v) => setF({ ...f, repaymentMethod: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(REPAY_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Suggested amount per payroll</Label>
            <NumberInput step="0.01" value={f.defaultDeduction} disabled={f.repaymentMethod === "Cash"}
              onChange={(e) => setF({ ...f, defaultDeduction: Number(e.target.value) || 0 })} />
            <p className="text-[11px] text-slate-500">Offered when preparing payroll. Nothing is deducted automatically.</p>
          </div>
          <div className="sm:col-span-2 space-y-1">
            <Label>Purpose</Label>
            <Input value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} placeholder="School fees, medical, rent…" />
          </div>

          <div className="sm:col-span-2 flex items-center justify-between rounded-md border p-3">
            <div>
              <Label className="text-sm">Charge interest</Label>
              <p className="text-[11px] text-slate-500">Most farm advances are interest-free.</p>
            </div>
            <Switch checked={f.interestEnabled} onCheckedChange={(v) => setF({ ...f, interestEnabled: v })} />
          </div>
          {f.interestEnabled && (
            <div className="space-y-1">
              <Label>Interest amount</Label>
              <NumberInput step="0.01" value={f.interestAmount} onChange={(e) => setF({ ...f, interestAmount: Number(e.target.value) || 0 })} />
            </div>
          )}

          <div className="sm:col-span-2 rounded-md bg-slate-50 p-3 text-sm">
            Total the worker will owe: <strong className="tabular-nums">{fmt(totalRepayable)}</strong>
          </div>

          <div className="sm:col-span-2 flex items-center justify-between rounded-md border p-3">
            <div>
              <Label className="text-sm">Hand the money over now</Label>
              <p className="text-[11px] text-slate-500">Off records the agreement only — nothing leaves the cash account and the worker owes nothing yet.</p>
            </div>
            <Switch checked={f.handOverNow} onCheckedChange={(v) => setF({ ...f, handOverNow: v })} />
          </div>

          {f.handOverNow && (
            <>
              <div className="space-y-1">
                <Label>Pay from *</Label>
                <Select value={f.accountId ? String(f.accountId) : ""} onValueChange={(v) => setF({ ...f, accountId: Number(v) })}>
                  <SelectTrigger><SelectValue placeholder="Choose a cash account" /></SelectTrigger>
                  <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} — {fmt(a.balance ?? 0)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Reference</Label>
                <Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="MoMo ID, voucher number…" />
              </div>
            </>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy || !canSave} className="bg-amber-700 hover:bg-amber-800" onClick={() => void onSave({
            staffId: f.staffId, loanType: f.loanType, date: f.date, amount: f.amount,
            interestAmount: f.interestEnabled ? f.interestAmount : 0, repaymentMethod: f.repaymentMethod,
            defaultDeduction: f.repaymentMethod !== "Cash" && f.defaultDeduction ? f.defaultDeduction : null,
            purpose: f.purpose.trim() || null, handOverNow: f.handOverNow,
            accountId: f.handOverNow ? f.accountId : null, reference: f.reference.trim() || null,
          })}>
            {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            {f.handOverNow ? "Record and hand over" : "Record only"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
function DisburseDialog({ loan, onClose, accounts, busy, fmt, onSave }: {
  loan: EmployeeLoan | null; onClose: () => void; accounts: CashAccount[]; busy: boolean; fmt: (n: number) => string
  onSave: (id: number, input: { date: string; accountId: number; reference: string | null }) => Promise<boolean>
}) {
  const [accountId, setAccountId] = useState(0)
  const [date, setDate] = useState(today())
  const [reference, setReference] = useState("")
  useEffect(() => { if (loan) { setAccountId(accounts.find((a) => a.isDefault)?.accountId ?? 0); setDate(today()); setReference("") } }, [loan, accounts])
  if (!loan) return null

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Hand over {fmt(loan.amount)}</DialogTitle>
          <DialogDescription>
            To {loan.staffName}. The cash leaves the account and {loan.staffName} will owe {fmt(loan.repayable)}. No expense is recorded.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label>Pay from *</Label>
            <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}>
              <SelectTrigger><SelectValue placeholder="Choose a cash account" /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} — {fmt(a.balance ?? 0)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Date</Label>
            <Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="sm:col-span-2 space-y-1">
            <Label>Reference</Label>
            <Input value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || accountId <= 0} className="bg-amber-700 hover:bg-amber-800"
            onClick={() => void onSave(loan.loanId, { date, accountId, reference: reference.trim() || null })}>
            {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Hand it over
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
function RepayDialog({ loan, onClose, accounts, busy, fmt, onSave }: {
  loan: EmployeeLoan | null; onClose: () => void; accounts: CashAccount[]; busy: boolean; fmt: (n: number) => string
  onSave: (input: Parameters<typeof repayEmployeeLoan>[0]) => Promise<boolean>
}) {
  const [amount, setAmount] = useState(0)
  const [how, setHow] = useState("Cash")
  const [accountId, setAccountId] = useState(0)
  const [date, setDate] = useState(today())
  const [reference, setReference] = useState("")
  useEffect(() => {
    if (loan) { setAmount(0); setHow("Cash"); setAccountId(accounts.find((a) => a.isDefault)?.accountId ?? 0); setDate(today()); setReference("") }
  }, [loan, accounts])
  if (!loan) return null

  const over = amount > loan.outstanding + 0.005
  const left = Math.max(loan.outstanding - amount, 0)

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Record a repayment</DialogTitle>
          <DialogDescription>
            {loan.staffName} · {loan.loanNumber} · {fmt(loan.outstanding)} outstanding.
            Money the worker hands over — a payroll deduction is added on the payroll run instead.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label>Amount *</Label>
            <NumberInput step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value) || 0)} />
            {over && <p className="text-[11px] text-rose-600">More than the {fmt(loan.outstanding)} still owed.</p>}
          </div>
          <div className="space-y-1">
            <Label>Date</Label>
            <Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>How *</Label>
            <Select value={how} onValueChange={setHow}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{REPAY_HOW.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Into *</Label>
            <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}>
              <SelectTrigger><SelectValue placeholder="Cash account" /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="sm:col-span-2 space-y-1">
            <Label>Reference</Label>
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="MoMo ID, receipt number…" />
          </div>
          <div className="sm:col-span-2 rounded-md bg-slate-50 p-3 text-sm">
            Still owed afterwards: <strong className="tabular-nums">{fmt(left)}</strong>
          </div>
        </div>
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || amount <= 0 || over || accountId <= 0} className="bg-amber-700 hover:bg-amber-800"
            onClick={() => void onSave({ loanId: loan.loanId, amount, date, method: how, accountId, reference: reference.trim() || null })}>
            {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Record it
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
function Stat({ label, value, hint, accent = "slate" }: {
  label: string; value: string; hint?: string; accent?: "slate" | "emerald" | "rose" | "indigo"
}) {
  const colour = { slate: "text-slate-900", emerald: "text-emerald-700", rose: "text-rose-600", indigo: "text-indigo-700" }[accent]
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs font-medium text-slate-500 uppercase tracking-wider truncate">{label}</p>
        <div className={`text-lg sm:text-xl font-bold mt-1 truncate ${colour}`}>{value}</div>
        {hint && <div className="text-xs text-slate-500 mt-0.5 truncate">{hint}</div>}
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------------------
function LoanFacts({ loan, fmt }: { loan: EmployeeLoan; fmt: (n: number) => string }) {
  const facts: { head: string; value: string }[] = [
    { head: "Purpose", value: loan.purpose ?? "—" },
    { head: "Interest", value: loan.interestAmount ? fmt(loan.interestAmount) : "None" },
    { head: "Suggested per payroll", value: loan.defaultDeduction ? fmt(loan.defaultDeduction) : "—" },
    { head: "Paid from", value: loan.accountName ?? "—" },
    { head: "Reference", value: loan.reference ?? "—" },
    { head: "Handed over", value: fmtDate(loan.disbursedAt) },
  ]
  const why = loan.reverseReason ?? loan.cancelReason
  return (
    <div>
      <div className="grid gap-x-6 gap-y-3 rounded-md border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
        {facts.map((f) => (
          <div key={f.head} className="min-w-0">
            <div className="text-[11px] uppercase tracking-wide text-slate-500">{f.head}</div>
            <div className="text-sm break-words text-slate-900">{f.value}</div>
          </div>
        ))}
      </div>
      {why && (
        <div className="mt-2 px-1 text-sm">
          <p><span className="text-slate-500">{loan.reverseReason ? "Reversal reason" : "Cancel reason"}: </span>{why}</p>
        </div>
      )}
    </div>
  )
}

function LoanDetailDialog({ loan, onClose, fmt, canReverse, onReverse }: {
  loan: EmployeeLoan | null; onClose: () => void; fmt: (n: number) => string; canReverse: boolean; onReverse: (r: EmployeeLoanRepayment) => void
}) {
  if (!loan) return null
  const money = [
    { label: "Advanced", value: fmt(loan.amount) },
    { label: "Repayable", value: fmt(loan.repayable) },
    { label: "Repaid", value: fmt(loan.repaid) },
    { label: "Outstanding", value: fmt(loan.outstanding), strong: true },
  ]
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {loan.loanNumber}
            <span className="text-slate-400">·</span>
            {loan.staffName}
            <Badge className={statusClass(loan.status)}>{STATUS_LABEL[loan.status] ?? loan.status}</Badge>
          </DialogTitle>
          <DialogDescription>
            {EMPLOYEE_LOAN_TYPE_LABEL[loan.loanType] ?? loan.loanType}
            {" · issued "}{fmtDate(loan.date)}
            {" · repaid by "}{REPAY_LABEL[loan.repaymentMethod] ?? loan.repaymentMethod}
          </DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {money.map((m) => (
              <div key={m.label} className="rounded-md border border-slate-200 bg-white p-3">
                <div className="text-[11px] uppercase tracking-wide text-slate-500">{m.label}</div>
                <div className={cn("mt-0.5 text-base sm:text-lg tabular-nums break-words", m.strong ? "font-bold text-slate-900" : "font-semibold text-slate-700")}>{m.value}</div>
              </div>
            ))}
          </div>
          <LoanFacts loan={loan} fmt={fmt} />
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Repayment history</div>
            <RepaymentHistory rows={loan.repayments} fmt={fmt} canReverse={canReverse} onReverse={onReverse} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
