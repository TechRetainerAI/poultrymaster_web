"use client"

// Livestock Cash Transfers -- poultry's page (app/poultry-cash-transfers):
// moving money between the farm's own accounts. Not income, not an expense
// (only a fee is). Numbered, with a reference; can wait as a Draft and be
// Approved (the money moves then). 585.

import { useCallback, useEffect, useMemo, useState } from "react"
import { ArrowLeftRight, CheckCircle2, Loader2, Plus, Search, Undo2 } from "lucide-react"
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
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField } from "@/components/ui/form-section"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { usePermissions } from "@/hooks/use-permissions"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { approveTransfer, createTransfer, listCashAccounts, listTransfers, reverseTransfer, type CashAccount, type CashTransfer } from "@/lib/api/livestock"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const STATUS_CLS: Record<CashTransfer["status"], string> = {
  Draft: "bg-slate-100 text-slate-700", Approved: "bg-emerald-100 text-emerald-700", Cancelled: "bg-stone-100 text-stone-500 line-through", Reversed: "bg-amber-100 text-amber-800",
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <Card><CardContent className="p-4"><p className="text-xs font-medium uppercase tracking-wider text-slate-500 truncate">{label}</p><div className="text-lg sm:text-xl font-bold text-slate-900 mt-1 truncate">{value}</div>{hint && <div className="text-xs text-slate-500 mt-0.5 truncate">{hint}</div>}</CardContent></Card>
}
const mostUsed = (names: string[]) => {
  const m = new Map<string, number>(); for (const n of names) m.set(n, (m.get(n) ?? 0) + 1)
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "—"
}

export default function LivestockCashTransfersPage() {
  const fmt = useFmt()
  const logout = useLogout()
  const { toast } = useToast()
  const { can } = usePermissions()
  const [rows, setRows] = useState<CashTransfer[] | null>(null)
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [search, setSearch] = useState("")
  const [adding, setAdding] = useState(false)
  const [reversing, setReversing] = useState<CashTransfer | null>(null)
  const canCreate = can("livestock.cash-transfers.create")
  const canApprove = can("livestock.cash-transfers.approve") || canCreate

  const load = useCallback(async () => {
    try { const [t, a] = await Promise.all([listTransfers(), listCashAccounts()]); setRows(t); setAccounts(a) } catch { setRows([]) }
  }, [])
  useEffect(() => { load(); if (new URLSearchParams(window.location.search).get("new")) setAdding(true) }, [load])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (rows ?? []).filter((t) => (!from || t.date >= from) && (!to || t.date <= to)
      && (!q || [t.transferNumber ?? "", t.fromName, t.toName, t.reference ?? "", t.notes ?? ""].some((x) => x.toLowerCase().includes(q))))
  }, [rows, from, to, search])
  const pg = usePagination(shown, 10)
  const live = (rows ?? []).filter((t) => t.status === "Approved")
  const today = todayIso()

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <div className="flex items-end justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><ArrowLeftRight className="h-6 w-6 text-amber-700" /> Cash Transfers</h1>
              <p className="text-sm text-slate-500 max-w-2xl">Moving money between the farm's own accounts — the total does not change. Only a transfer fee is an expense.</p>
            </div>
            {canCreate && <Button className="h-11 sm:h-10 bg-amber-700 hover:bg-amber-800" onClick={() => setAdding(true)}><Plus className="h-4 w-4 mr-1" /> New transfer</Button>}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Stat label="Moved today" value={fmt(live.filter((t) => t.date === today).reduce((s, t) => s + t.amount, 0))} />
            <Stat label="Moved this month" value={fmt(live.filter((t) => t.date.slice(0, 7) === today.slice(0, 7)).reduce((s, t) => s + t.amount, 0))} />
            <Stat label="Transfers on record" value={String(live.length)} hint={`${(rows ?? []).filter((t) => t.status === "Draft").length} draft(s)`} />
            <Stat label="Most used source" value={mostUsed(live.map((t) => t.fromName))} />
            <Stat label="Most used destination" value={mostUsed(live.map((t) => t.toName))} />
          </div>
          <Card><CardContent className="p-3 flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input className="pl-10" placeholder="Search number, account, reference…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Input type="date" className="w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <Input type="date" className="w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
          </CardContent></Card>
          <Card><CardContent className="p-0 overflow-x-auto">
            {!rows ? <p className="p-6 text-sm text-slate-500">Loading…</p> : shown.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">No transfers.</p> : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Date</TableHead><TableHead>Transfer #</TableHead><TableHead>From</TableHead><TableHead>To</TableHead><TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Fee</TableHead><TableHead>Reference</TableHead><TableHead>Recorded by</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {pg.pageItems.map((t) => (
                    <TableRow key={t.transferId}>
                      <TableCell className="whitespace-nowrap">{formatDateShort(t.date)}</TableCell>
                      <TableCell className="font-medium">{t.transferNumber ?? `#${t.transferId}`}</TableCell>
                      <TableCell>{t.fromName}</TableCell><TableCell>{t.toName}</TableCell>
                      <TableCell className="text-right tabular-nums font-semibold">{fmt(t.amount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{t.fee ? fmt(t.fee) : "—"}</TableCell>
                      <TableCell>{t.reference ?? "—"}{t.notes && <div className="text-xs text-slate-500">{t.notes}</div>}</TableCell>
                      <TableCell className="text-xs">{t.createdBy ?? "—"}</TableCell>
                      <TableCell><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_CLS[t.status])}>{t.status}</span></TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <ViewImpactButton type="cash-transfer" id={t.transferId} />
                        {t.status === "Draft" && canApprove && <Button size="sm" variant="ghost" title="Approve" className="text-emerald-700" onClick={async () => {
                          try { await approveTransfer(t.transferId); toast({ title: `${t.transferNumber} approved` }); load() } catch (e: any) { toast({ title: "Not approved", description: e?.message, variant: "destructive" }) }
                        }}><CheckCircle2 className="h-4 w-4" /></Button>}
                        {(t.status === "Draft" || t.status === "Approved") && canCreate && <Button size="sm" variant="ghost" title={t.status === "Draft" ? "Cancel" : "Reverse"} className="text-amber-700" onClick={() => setReversing(t)}><Undo2 className="h-4 w-4" /></Button>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {shown.length > 0 && <DataPagination {...pg.paginationProps} variant="records" />}
          </CardContent></Card>
        </main>
      </div>
      {adding && <TransferDialog accounts={accounts} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load() }} />}
      <PromptDialog open={!!reversing} onOpenChange={(o) => !o && setReversing(null)} title={reversing?.status === "Draft" ? `Cancel ${reversing?.transferNumber}?` : `Reverse ${reversing?.transferNumber}?`}
        description={reversing?.status === "Draft" ? "Nothing moved yet." : "The money moves back to where it came from; the fee is reversed too."} label="Reason" confirmLabel={reversing?.status === "Draft" ? "Cancel" : "Reverse"} confirmVariant="destructive"
        onSubmit={async (reason) => { await reverseTransfer(reversing!.transferId, reason); setReversing(null); load() }} />
    </div>
  )
}

function Preview({ label, before, after }: { label: string; before: number; after: number }) {
  const fmt = useFmt()
  return <div className="rounded-md border bg-white p-2 text-xs"><p className="text-slate-500">{label}</p><p className="font-medium">{fmt(before)} → <span className={after < 0 ? "text-rose-600" : "text-slate-900"}>{fmt(after)}</span></p></div>
}

function TransferDialog({ accounts, onClose, onDone }: { accounts: CashAccount[]; onClose: () => void; onDone: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [date, setDate] = useState(todayIso())
  const [amount, setAmount] = useState("")
  const [fee, setFee] = useState("")
  const [fromId, setFromId] = useState<number | null>(accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [toId, setToId] = useState<number | null>(null)
  const [reference, setReference] = useState("")
  const [notes, setNotes] = useState("")
  const [draft, setDraft] = useState(false)
  const [saving, setSaving] = useState(false)
  const amt = Number(amount) || 0
  const f = Number(fee) || 0
  const src = accounts.find((a) => a.accountId === fromId)
  const dst = accounts.find((a) => a.accountId === toId)
  const short = !draft && !!src && !src.allowNegative && amt + f > src.balance
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
        <DialogHeader><FormDialogTitle icon={ArrowLeftRight} color="amber">New transfer</FormDialogTitle>
          <DialogDescription>Money moves from one of the farm's accounts to another.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Transfer date"><Input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
            <FormField label="Amount *"><Input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="From *"><Select value={fromId ? String(fromId) : ""} onValueChange={(v) => setFromId(Number(v))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent></Select></FormField>
            <FormField label="To *"><Select value={toId ? String(toId) : ""} onValueChange={(v) => setToId(Number(v))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>{accounts.filter((a) => a.accountId !== fromId).map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent></Select></FormField>
          </div>
          {src && dst && amt > 0 && (
            <div className="grid grid-cols-2 gap-2">
              <Preview label={src.name} before={src.balance} after={src.balance - amt - f} />
              <Preview label={dst.name} before={dst.balance} after={dst.balance + amt} />
            </div>
          )}
          {short && <p className="text-xs text-rose-700">{src!.name} holds only {fmt(src!.balance)}.</p>}
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Fee (if charged)"><Input type="number" min={0} step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} /></FormField>
            <FormField label="Reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></FormField>
          </div>
          <FormField label="Notes"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
          <div className="flex items-center gap-2"><Checkbox id="tr-draft" checked={draft} onCheckedChange={(v) => setDraft(!!v)} /><Label htmlFor="tr-draft" className="text-sm">Save as draft — approve it later</Label></div>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={saving || amt <= 0 || !fromId || !toId || fromId === toId || short} className="bg-amber-700 text-white hover:bg-amber-800" onClick={async () => {
            setSaving(true)
            try { await createTransfer({ date, fromAccountId: fromId!, toAccountId: toId!, amount: amt, fee: f, notes: notes.trim() || null, reference: reference.trim() || null, asDraft: draft }); toast({ title: draft ? "Saved as draft" : "Money moved" }); onDone() }
            catch (e: any) { toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{draft ? "Save draft" : `Move ${fmt(amt)}`}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
