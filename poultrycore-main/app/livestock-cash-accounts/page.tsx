"use client"

// Livestock Cash Accounts -- poultry's page (components/setup-views/poultry-cash-accounts),
// on livestock's accounts (601): poultry's task bar (New account, Transfer,
// Record Cash Adjustment, Reconcile, Cash Account Report, Create default account), the four tinted
// tiles, the employee-credit note, search, phone cards and the desktop table
// (Opening, Current, Cleared, Reconciled), Recent transfers with Approve for
// drafts, and poultry's account / transactions / transfer dialogs.
//
// Livestock balances are worked out from the ledger every time, so there is no
// stored balance to drift and no Recalculate. Cleared is what the bank or the
// count has confirmed.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowLeftRight, Eye, FileText, Loader2, Pencil, PiggyBank, Plus, Scale, Trash2, Wallet } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { ListFilters, filterByDateAndSearch } from "@/components/ui/list-filters"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { SetupTaskBar } from "@/components/setup/setup-embed"
import { RecordCashAdjustmentDialog } from "@/components/cash/record-cash-adjustment-dialog"
import { usePagination } from "@/hooks/use-pagination"
import { usePermissions } from "@/hooks/use-permissions"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { POULTRY_CASH_TRANSFER_REASONS } from "@/lib/api/poultry-finance"
import { ACCOUNT_TYPE_LABEL } from "@/components/livestock/labels"
import {
  adjustCash, approveTransfer, createTransfer, deleteCashAccount, getCashAccount, getEmployeeCredit, listCashAccountsFull, listTransfers,
  saveCashAccount, type CashAccountFull, type CashAccountType, type CashTransaction, type CashTransfer,
} from "@/lib/api/livestock"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const ACCOUNT_TYPES = Object.keys(ACCOUNT_TYPE_LABEL) as CashAccountType[]
const ADJUST_REASONS = [
  { value: "Money found", label: "Money found" }, { value: "Money missing", label: "Money missing" },
  { value: "Bank charges", label: "Bank / MoMo charges" }, { value: "Interest earned", label: "Interest earned" },
  { value: "Entry error", label: "An entry was wrong" }, { value: "Other", label: "Other" },
]

// Poultry's tinted summary tile.
function StatCard({ label, value, accent }: { label: string; value: string | number; accent: "violet" | "emerald" | "amber" | "blue" }) {
  const tile = accent === "emerald" ? "bg-emerald-100 border-emerald-300" : accent === "amber" ? "bg-amber-100 border-amber-300"
    : accent === "blue" ? "bg-blue-100 border-blue-300" : "bg-violet-100 border-violet-300"
  const labelC = accent === "emerald" ? "text-emerald-900" : accent === "amber" ? "text-amber-900" : accent === "blue" ? "text-blue-900" : "text-violet-900"
  const valueC = accent === "emerald" ? "text-emerald-800" : accent === "amber" ? "text-amber-800" : accent === "blue" ? "text-blue-800" : "text-violet-900"
  return (
    <div className={`rounded-lg border px-3 py-2 shadow-sm ${tile}`}>
      <p className={`text-[11px] font-semibold uppercase tracking-wide ${labelC}`}>{label}</p>
      <p className={`text-xl font-extrabold leading-tight tabular-nums ${valueC}`}>{value}</p>
    </div>
  )
}

/** Poultry's EmployeeCreditHeldNote, on livestock's employee credit. */
function EmployeeCreditHeldNote({ totalCash, fmt }: { totalCash: number; fmt: (n: number) => string }) {
  const [held, setHeld] = useState<{ holding: number; staff: number } | null>(null)
  useEffect(() => {
    let live = true
    getEmployeeCredit().then((s) => { if (live) setHeld({ holding: s.holding, staff: s.staffWithCredit }) }).catch(() => {})
    return () => { live = false }
  }, [])
  if (!held || held.holding <= 0) return null
  const short = totalCash < held.holding
  return (
    <div className={cn("mb-3 flex items-start gap-2 rounded-md border p-3 text-sm",
      short ? "border-amber-300 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900")}>
      <PiggyBank className="h-4 w-4 mt-0.5 shrink-0" />
      <p>
        <strong>{fmt(held.holding)}</strong> of this cash belongs to {held.staff} {held.staff === 1 ? "member" : "members"} of staff (
        <Link href="/livestock-employee-credit" className="underline underline-offset-2">Employee Credit</Link>).{" "}
        {short ? "You do not have enough cash to pay all of it out today." : `The farm's own cash is ${fmt(totalCash - held.holding)}.`}
      </p>
    </div>
  )
}

type AccountForm = { name: string; accountType: CashAccountType; openingBalance: number; openingDate: string; allowNegative: boolean; isDefault: boolean; notes: string; isActive: boolean }
const blankAccount = (): AccountForm => ({ name: "", accountType: "Cash", openingBalance: 0, openingDate: todayIso(), allowNegative: false, isDefault: false, notes: "", isActive: true })

export default function LivestockCashAccountsPage() {
  const fmt = useFmt()
  const router = useRouter()
  const { toast } = useToast()
  const logout = useLogout()
  const { can } = usePermissions()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const canManage = can("livestock.cash.create") || can("livestock.cash.edit")

  const [accounts, setAccounts] = useState<CashAccountFull[]>([])
  const [transfers, setTransfers] = useState<CashTransfer[]>([])
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(true)

  const visibleAccounts = useMemo(
    () => filterByDateAndSearch(accounts.map((a) => ({ ...a, typeLabel: ACCOUNT_TYPE_LABEL[a.accountType] })), { search, searchKeys: ["name", "typeLabel"] }),
    [accounts, search],
  )
  const pg = usePagination(visibleAccounts)

  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<CashAccountFull | null>(null)
  const [form, setForm] = useState<AccountForm>(blankAccount())
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<CashAccountFull | null>(null)
  const [txDlg, setTxDlg] = useState<{ open: boolean; acc?: CashAccountFull; rows: CashTransaction[] | null }>({ open: false, rows: null })
  const [xferDlg, setXferDlg] = useState(false)
  const [adjustDlg, setAdjustDlg] = useState(false)
  const [xferForm, setXferForm] = useState({ fromAccountId: 0, toAccountId: 0, amount: 0, notes: "", notesOther: "" })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [a, t] = await Promise.all([listCashAccountsFull(true), listTransfers()])
      setAccounts(a); setTransfers(t)
    } catch (e: any) { toast({ title: "Could not load cash accounts", description: e?.message ?? String(e), variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Livestock") { router.replace("/dashboard"); return }
    void load()
  }, [activeFarmType, load, router])

  function openNew() { setEditing(null); setForm(blankAccount()); setOpen(true) }
  function openEdit(a: CashAccountFull) {
    setEditing(a)
    setForm({ name: a.name, accountType: a.accountType, openingBalance: a.openingBalance, openingDate: a.openingDate, allowNegative: a.allowNegative,
      isDefault: a.isDefault, notes: a.notes ?? "", isActive: a.isActive })
    setOpen(true)
  }
  async function save() {
    if (!form.name.trim()) return toast({ title: "Name required", variant: "destructive" })
    setSaving(true)
    try {
      await saveCashAccount({ name: form.name.trim(), accountType: form.accountType, openingBalance: form.openingBalance, openingDate: form.openingDate,
        allowNegative: form.allowNegative, isDefault: form.isDefault, isActive: editing ? form.isActive : undefined, notes: form.notes.trim() || null }, editing?.accountId)
      toast({ title: editing ? "Account updated" : "Account created" })
      setOpen(false); await load()
    } catch (e: any) { toast({ title: "Save failed", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  // One-click default account -- every farm should have a main cash box.
  async function createDefault() {
    const DEFAULT_NAME = "Main Cash Account"
    if (accounts.some((a) => a.name.trim().toLowerCase() === DEFAULT_NAME.toLowerCase())) {
      toast({ title: "Default account already exists", description: `"${DEFAULT_NAME}" is already set up.` }); return
    }
    setSaving(true)
    try {
      await saveCashAccount({ name: DEFAULT_NAME, accountType: "Cash", openingBalance: 0, openingDate: todayIso(), allowNegative: false,
        isDefault: !accounts.some((a) => a.isDefault), notes: "Default cash account" })
      toast({ title: "Default account created", description: `"${DEFAULT_NAME}" is ready to use.` })
      await load()
    } catch (e: any) { toast({ title: "Could not create default account", description: e?.message ?? String(e), variant: "destructive" }) }
    finally { setSaving(false) }
  }

  // An account nothing went through is deleted; one with history is closed so the history stays.
  async function performDelete(a: CashAccountFull) {
    if (a.hasTransactions) {
      await saveCashAccount({ name: a.name, accountType: a.accountType, openingBalance: a.openingBalance, openingDate: a.openingDate,
        allowNegative: a.allowNegative, isDefault: false, isActive: false, notes: a.notes }, a.accountId)
      toast({ title: "Cash account deactivated", description: "Money went through it, so its history is kept." })
    } else {
      await deleteCashAccount(a.accountId)
      toast({ title: "Cash account removed" })
    }
    await load()
  }

  async function viewTransactions(a: CashAccountFull) {
    setTxDlg({ open: true, acc: a, rows: null })
    try { const d = await getCashAccount(a.accountId); setTxDlg({ open: true, acc: a, rows: d.transactions }) }
    catch (e: any) { toast({ title: "Failed to load transactions", description: e?.message, variant: "destructive" }); setTxDlg({ open: true, acc: a, rows: [] }) }
  }

  async function saveTransfer() {
    if (!xferForm.fromAccountId || !xferForm.toAccountId) return toast({ title: "Choose both accounts", variant: "destructive" })
    if (xferForm.fromAccountId === xferForm.toAccountId) return toast({ title: "From and To must differ", variant: "destructive" })
    if (xferForm.amount <= 0) return toast({ title: "Amount required", variant: "destructive" })
    if (xferForm.notes === "Other" && !xferForm.notesOther.trim()) return toast({ title: "Say what happened", variant: "destructive" })
    try {
      const notes = xferForm.notes === "Other" ? xferForm.notesOther.trim() : xferForm.notes
      const { transferId } = await createTransfer({ date: todayIso(), fromAccountId: xferForm.fromAccountId, toAccountId: xferForm.toAccountId,
        amount: xferForm.amount, fee: 0, notes: notes || null, asDraft: true })
      await approveTransfer(transferId)
      toast({ title: "Transfer approved" })
      setXferDlg(false)
      setXferForm({ fromAccountId: 0, toAccountId: 0, amount: 0, notes: "", notesOther: "" })
      await load()
    } catch (e: any) { toast({ title: "Transfer failed", description: e?.message, variant: "destructive" }) }
  }
  async function approve(t: CashTransfer) {
    try { await approveTransfer(t.transferId); toast({ title: "Transfer approved" }); await load() }
    catch (e: any) { toast({ title: "Approve failed", description: e?.message, variant: "destructive" }) }
  }

  const active = accounts.filter((a) => a.isActive)
  const totalCash = active.reduce((s, a) => s + a.balance, 0)
  const recent = transfers.slice(0, 8)
  const reconciledText = (a: CashAccountFull) => {
    if (!a.lastReconciled) return <span className="text-amber-700">Never counted</span>
    const days = Math.max(0, Math.round((Date.now() - new Date(a.lastReconciled.date).getTime()) / 86400000))
    return a.lastReconciled.difference !== 0
      ? <span className="text-amber-700">{days}d ago · {a.lastReconciled.difference > 0 ? "+" : ""}{fmt(a.lastReconciled.difference)}</span>
      : <span className="text-emerald-700">{days}d ago</span>
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
              <Wallet className="h-6 w-6 text-amber-700" /> Cash Account
            </h1>
            <SetupTaskBar tasks={[
              ...(canManage ? [{ id: "new", label: "New account", icon: Plus, primary: true, onClick: openNew }] : []),
              { id: "transfer", label: "Transfer", icon: ArrowLeftRight, onClick: () => setXferDlg(true), group: "money" },
              ...(canManage ? [{ id: "adjust", label: "Record Cash Adjustment", icon: Scale, onClick: () => setAdjustDlg(true), group: "money" }] : []),
              { id: "reconcile", label: "Reconcile", icon: Scale, href: "/livestock-cash-reconciliation", group: "check" },
              { id: "report", label: "Cash Account Report", icon: FileText, href: "/livestock/reports/cash-accounts", group: "check" },
              ...(canManage ? [{ id: "default", label: "Create default account", icon: Wallet, onClick: createDefault, disabled: saving, more: true }] : []),
            ]} />
          </div>

          <button type="button" onClick={() => router.push("/livestock-cash-flow")}
            className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 hover:text-amber-800 hover:underline">
            <ArrowLeftRight className="h-4 w-4" /> See the whole farm&apos;s cash flow →
          </button>

          <div className="mb-3 grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Total cash at hand" value={fmt(totalCash)} accent="violet" />
            <StatCard label="Active accounts" value={active.length} accent="emerald" />
            <StatCard label="Pending transfers" value={transfers.filter((t) => t.status === "Draft").length} accent="amber" />
            <StatCard label="Approved transfers" value={transfers.filter((t) => t.status === "Approved").length} accent="blue" />
          </div>
          <EmployeeCreditHeldNote totalCash={totalCash} fmt={fmt} />

          <ListFilters search={search} setSearch={setSearch} searchOnly searchPlaceholder="Search account name or type" />

          <Card className="gap-0 py-0">
            <CardContent className="p-0">
              {loading ? (
                <div className="p-6 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
              ) : accounts.length === 0 ? (
                <div className="p-8 text-center text-slate-500">
                  <p>No cash accounts yet.</p>
                  {canManage && <Button className="mt-3 bg-amber-700 hover:bg-amber-800" onClick={createDefault} disabled={saving}><Wallet className="h-4 w-4 mr-1" /> Create default account</Button>}
                </div>
              ) : (
                <MobileCardList
                  defaultOpen
                  striped
                  items={pg.pageItems}
                  pagination={pg.paginationProps}
                  getKey={(a) => a.accountId}
                  primary={(a) => <>{a.name}{a.isDefault && <Badge className="ml-2 bg-amber-700">Default</Badge>}</>}
                  secondary={(a) => (
                    <>
                      <span>{ACCOUNT_TYPE_LABEL[a.accountType]}</span>
                      {a.isActive ? <Badge className="bg-green-100 text-green-700">Active</Badge> : <Badge variant="outline">Inactive</Badge>}
                    </>
                  )}
                  highlights={(a) => [
                    { label: "Opening", value: fmt(a.openingBalance), accent: "blue" },
                    { label: "Current", value: fmt(a.balance), accent: a.balance < 0 ? "rose" : "emerald" },
                  ]}
                  details={(a) => [
                    { label: "Type", value: ACCOUNT_TYPE_LABEL[a.accountType] },
                    { label: "Cleared", value: `${fmt(a.clearedBalance)}${a.unclearedCount > 0 ? ` · ${a.unclearedCount} not cleared` : ""}` },
                    { label: "Reconciled", value: reconciledText(a) },
                    { label: "Status", value: a.isActive ? "Active" : "Inactive" },
                  ]}
                  actions={(a) => (
                    <>
                      <Button size="sm" variant="outline" className="flex-1 h-10 bg-white" onClick={() => router.push(`/livestock-cash-accounts/${a.accountId}`)}><Eye className="h-4 w-4 mr-1" /> View details</Button>
                      {canManage && <Button size="sm" variant="outline" className="flex-1 h-10 bg-white" onClick={() => openEdit(a)}>Edit</Button>}
                      {canManage && a.isActive && <Button size="sm" variant="outline" className="flex-1 h-10 bg-white text-red-600 border-red-200" onClick={() => setDeleteTarget(a)}><Trash2 className="h-4 w-4 mr-1" /> Delete</Button>}
                    </>
                  )}
                  desktopTable={
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Name</TableHead>
                            <TableHead>Type</TableHead>
                            <TableHead className="text-right">Opening</TableHead>
                            <TableHead className="text-right">Current</TableHead>
                            <TableHead className="text-right">Cleared</TableHead>
                            <TableHead>Reconciled</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead className="text-right">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pg.pageItems.map((a) => (
                            <TableRow key={a.accountId}>
                              <TableCell className="font-medium">{a.name}{a.isDefault && <Badge className="ml-2 bg-amber-700">Default</Badge>}</TableCell>
                              <TableCell>{ACCOUNT_TYPE_LABEL[a.accountType]}</TableCell>
                              <TableCell className="text-right tabular-nums">{fmt(a.openingBalance)}</TableCell>
                              <TableCell className={`text-right tabular-nums font-semibold ${a.balance < 0 ? "text-rose-600" : ""}`}>{fmt(a.balance)}</TableCell>
                              <TableCell className="text-right tabular-nums text-slate-500">
                                {fmt(a.clearedBalance)}
                                {a.unclearedCount > 0 && <span className="ml-1 text-[10px] font-normal text-amber-700" title={`${a.unclearedCount} entries not yet cleared`}>{a.unclearedCount} open</span>}
                              </TableCell>
                              <TableCell className="text-xs">{reconciledText(a)}</TableCell>
                              <TableCell>{a.isActive ? <Badge className="bg-green-100 text-green-700">Active</Badge> : <Badge variant="outline">Inactive</Badge>}</TableCell>
                              <TableCell className="text-right whitespace-nowrap">
                                <Button size="sm" variant="ghost" onClick={() => router.push(`/livestock-cash-accounts/${a.accountId}`)} title="View details"><Eye className="h-4 w-4" /></Button>
                                <Button size="sm" variant="ghost" onClick={() => viewTransactions(a)} title="Quick transactions">Txns</Button>
                                <Button size="sm" variant="ghost" onClick={() => router.push(`/livestock-cash-reconciliation?accountId=${a.accountId}`)} title="Reconcile this account">Reconcile</Button>
                                {canManage && <Button size="sm" variant="ghost" onClick={() => openEdit(a)}>Edit</Button>}
                                {canManage && a.isActive && <Button size="sm" variant="ghost" onClick={() => setDeleteTarget(a)} title="Delete account"><Trash2 className="h-4 w-4 text-red-500" /></Button>}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  }
                />
              )}
            </CardContent>
          </Card>

          {recent.length > 0 && (
            <Card className="mt-4">
              <CardContent className="p-4">
                <div className="mb-2 font-medium text-slate-700">Recent transfers</div>
                <MobileCardList
                  defaultOpen
                  items={recent}
                  getKey={(t) => t.transferId}
                  primary={(t) => `${t.fromName} → ${t.toName}`}
                  secondary={(t) => (<><span>{formatDateShort(t.date)}</span><Badge variant="outline">{t.status}</Badge></>)}
                  details={(t) => [
                    { label: "Date", value: formatDateShort(t.date) },
                    { label: "From", value: t.fromName },
                    { label: "To", value: t.toName },
                    { label: "Amount", value: fmt(t.amount) },
                    { label: "Status", value: t.status },
                  ]}
                  actions={(t) => (
                    <>
                      {t.status === "Draft" && canManage && (
                        <Button size="sm" variant="outline" className="flex-1 h-10 text-green-700 border-green-200" onClick={() => approve(t)}>Approve</Button>
                      )}
                    </>
                  )}
                  desktopTable={
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow><TableHead>Date</TableHead><TableHead>From</TableHead><TableHead>To</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow>
                        </TableHeader>
                        <TableBody>
                          {recent.map((t) => (
                            <TableRow key={t.transferId}>
                              <TableCell>{formatDateShort(t.date)}</TableCell>
                              <TableCell>{t.fromName}</TableCell>
                              <TableCell>{t.toName}</TableCell>
                              <TableCell className="text-right tabular-nums">{fmt(t.amount)}</TableCell>
                              <TableCell><Badge variant="outline">{t.status}</Badge></TableCell>
                              <TableCell className="text-right">
                                {t.status === "Draft" && canManage && <Button size="sm" variant="ghost" onClick={() => approve(t)}>Approve</Button>}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  }
                />
                <div className="mt-2 text-right">
                  <Link href="/livestock-cash-transfers" className="text-sm font-medium text-amber-700 hover:underline">All transfers →</Link>
                </div>
              </CardContent>
            </Card>
          )}
        </main>
      </div>

      {/* Create / edit account */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {editing ? <Pencil className="w-5 h-5 text-amber-700" /> : <Wallet className="w-5 h-5 text-amber-700" />}
              {editing ? "Edit account" : "New cash account"}
            </DialogTitle>
            <DialogDescription>Configure where cash flows into or out of</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <FormSection title="Identity" color="indigo">
              <FormField label="Name *" full>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </FormField>
              <FormField label="Type" full>
                <Select value={form.accountType} onValueChange={(v) => setForm({ ...form, accountType: v as CashAccountType })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{ACCOUNT_TYPES.map((t) => <SelectItem key={t} value={t}>{ACCOUNT_TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Opening balance">
                <NumberInput step="0.01" value={form.openingBalance} disabled={!!editing?.hasTransactions}
                  onChange={(e) => setForm({ ...form, openingBalance: Number(e.target.value) || 0 })} />
              </FormField>
              <FormField label="As of">
                <Input type="date" max={editing?.hasTransactions ? editing.openingDate : todayIso()} value={form.openingDate}
                  onChange={(e) => setForm({ ...form, openingDate: e.target.value })} />
                {editing?.hasTransactions && <p className="text-xs text-slate-500 mt-1">You can move this earlier to record money from before the account was added.</p>}
              </FormField>
            </FormSection>

            <FormSection title="Behavior" color="amber" columns={1}>
              <FormField label="Allow negative balance">
                <div className="flex items-center justify-between rounded border p-2">
                  <span className="text-sm text-slate-700">Allow this account to go below zero</span>
                  <Switch checked={form.allowNegative} onCheckedChange={(v) => setForm({ ...form, allowNegative: v })} />
                </div>
              </FormField>
              <FormField label="Default account">
                <div className="flex items-center justify-between rounded border p-2">
                  <span className="text-sm text-slate-700">Use this account by default</span>
                  <Switch checked={form.isDefault} onCheckedChange={(v) => setForm({ ...form, isDefault: v })} />
                </div>
              </FormField>
              {editing && (
                <FormField label="Active">
                  <div className="flex items-center justify-between rounded border p-2">
                    <span className="text-sm text-slate-700">Active</span>
                    <Switch checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v })} />
                  </div>
                </FormField>
              )}
            </FormSection>

            <FormSection title="Notes" color="slate" columns={1}>
              <FormField label="Notes">
                <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </FormField>
            </FormSection>

            <div className="flex gap-3 justify-end pt-2">
              <Button type="button" onClick={() => setOpen(false)} className="bg-red-600 hover:bg-red-700 text-white">Cancel</Button>
              <Button className="bg-amber-700 hover:bg-amber-800" onClick={save} disabled={saving}>
                {saving ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving…</>) : "Save"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Transactions view */}
      <Dialog open={txDlg.open} onOpenChange={(v) => setTxDlg({ open: v, rows: null })}>
        <DialogContent className="w-[95vw] max-w-[1600px] max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Transactions — {txDlg.acc?.name}</DialogTitle></DialogHeader>
          {txDlg.rows === null ? <div className="p-4 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
            : txDlg.rows.length === 0 ? <div className="p-4 text-slate-500">No transactions yet.</div> : (
            <div className="max-h-96 overflow-auto overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Source</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Description</TableHead></TableRow></TableHeader>
                <TableBody>
                  {txDlg.rows.map((r) => (
                    <TableRow key={r.txId}>
                      <TableCell>{formatDateShort(r.date)}</TableCell>
                      <TableCell>{r.category}</TableCell>
                      <TableCell>{r.sourceType ?? "—"}</TableCell>
                      <TableCell className={`text-right tabular-nums ${r.amount < 0 ? "text-rose-600" : "text-green-700"}`}>{fmt(r.amount)}</TableCell>
                      <TableCell className="max-w-sm whitespace-normal break-words align-top">{r.description ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Transfer */}
      <Dialog open={xferDlg} onOpenChange={setXferDlg}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><ArrowLeftRight className="w-5 h-5 text-amber-700" /> Cash transfer (Draft → Approved)</DialogTitle>
            <DialogDescription>Move funds between two cash accounts</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <FormSection title="Accounts" color="indigo">
              <FormField label="From">
                <Select value={xferForm.fromAccountId ? String(xferForm.fromAccountId) : ""} onValueChange={(v) => setXferForm({ ...xferForm, fromAccountId: Number(v) })}>
                  <SelectTrigger><SelectValue placeholder="From account" /></SelectTrigger>
                  <SelectContent>{active.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="To">
                <Select value={xferForm.toAccountId ? String(xferForm.toAccountId) : ""} onValueChange={(v) => setXferForm({ ...xferForm, toAccountId: Number(v) })}>
                  <SelectTrigger><SelectValue placeholder="To account" /></SelectTrigger>
                  <SelectContent>{active.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
            </FormSection>

            <FormSection title="Amount" color="amber" columns={1}>
              <FormField label="Amount">
                <NumberInput min={0.01} step="0.01" value={xferForm.amount} onChange={(e) => setXferForm({ ...xferForm, amount: Number(e.target.value) || 0 })} />
              </FormField>
              <FormField label="Reason">
                <Select value={xferForm.notes} onValueChange={(v) => setXferForm({ ...xferForm, notes: v, notesOther: "" })}>
                  <SelectTrigger><SelectValue placeholder="Why is the money moving?" /></SelectTrigger>
                  <SelectContent>{POULTRY_CASH_TRANSFER_REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              {xferForm.notes === "Other" && (
                <FormField label="Say what happened *">
                  <Input autoFocus value={xferForm.notesOther} onChange={(e) => setXferForm({ ...xferForm, notesOther: e.target.value })}
                    placeholder="e.g. Moved to the farm safe overnight" />
                </FormField>
              )}
            </FormSection>

            <div className="flex gap-3 justify-end pt-2">
              <Button type="button" onClick={() => setXferDlg(false)} className="bg-red-600 hover:bg-red-700 text-white">Cancel</Button>
              <Button className="bg-amber-700 hover:bg-amber-800" onClick={saveTransfer}>Create &amp; approve</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <RecordCashAdjustmentDialog
        open={adjustDlg}
        onOpenChange={setAdjustDlg}
        accounts={active.map((a) => ({ accountId: a.accountId, accountName: a.name, accountType: a.accountType, isActive: a.isActive }))}
        reasons={ADJUST_REASONS}
        fmtMoney={fmt}
        reconcileHref="/livestock-cash-reconciliation"
        onSubmit={(i) => adjustCash({ accountId: i.accountId, date: todayIso(), kind: "Correction", amount: i.amount, reason: i.reason })}
        onDone={() => { void load() }}
      />

      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}
        title={`Remove ${deleteTarget?.name ?? "this account"}?`}
        description={deleteTarget?.hasTransactions
          ? "Money went through this account, so it is deactivated and its transaction history stays intact."
          : "Nothing has gone through this account, so it is deleted."}
        confirmLabel="Remove account"
        errorTitle="Could not remove account"
        onConfirm={async () => { if (deleteTarget) await performDelete(deleteTarget) }}
      />
    </div>
  )
}
