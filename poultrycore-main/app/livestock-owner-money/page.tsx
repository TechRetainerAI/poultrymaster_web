"use client"

// Livestock Owner Money -- poultry's page (app/poultry-owner-money): money the
// owner puts into the farm (contribution) and takes out (draw). Neither is
// income or an expense; both move cash. Numbered, with the owner's name, how
// and a reference; totals all-time and in the chosen dates (600).

import { useCallback, useEffect, useMemo, useState } from "react"
import { ArrowDownCircle, ArrowUpCircle, Loader2, Search, Undo2, Wallet } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField } from "@/components/ui/form-section"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { useNameFilter } from "@/components/ui/name-filter"
import { usePermissions } from "@/hooks/use-permissions"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { getOwnerMoney, listCashAccounts, recordOwnerMoney, reverseOwnerMoney, type CashAccount, type OwnerMoney, type OwnerMoneyEntry } from "@/lib/api/livestock"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const METHODS = ["Cash", "MoMo", "Bank Transfer", "Cheque", "Other"]

function Stat({ label, value, hint, accent = "slate" }: { label: string; value: string; hint?: string; accent?: "slate" | "emerald" | "orange" | "rose" }) {
  const colour = { slate: "text-slate-900", emerald: "text-emerald-700", orange: "text-orange-700", rose: "text-rose-600" }[accent]
  return (
    <Card><CardContent className="p-4">
      <p className="text-xs font-medium text-slate-500 uppercase tracking-wider truncate">{label}</p>
      <div className={`text-lg sm:text-xl font-bold mt-1 truncate ${colour}`}>{value}</div>
      {hint && <div className="text-xs text-slate-500 mt-0.5 truncate">{hint}</div>}
    </CardContent></Card>
  )
}

export default function LivestockOwnerMoneyPage() {
  const fmt = useFmt()
  const logout = useLogout()
  const { can } = usePermissions()
  const [data, setData] = useState<OwnerMoney | null>(null)
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [type, setType] = useState<"all" | "In" | "Out">("all")
  const [search, setSearch] = useState("")
  const [recording, setRecording] = useState<"In" | "Out" | null>(null)
  const [reversing, setReversing] = useState<OwnerMoneyEntry | null>(null)
  const canCreate = can("livestock.owner-money.create")

  const load = useCallback(async () => {
    try { setData(await getOwnerMoney({ from, to, direction: type === "all" ? undefined : type })) } catch { setData(null) }
  }, [from, to, type])
  useEffect(() => { load() }, [load])
  useEffect(() => { listCashAccounts().then(setAccounts).catch(() => {}) }, [])

  const entries = useMemo(() => data?.entries ?? [], [data])
  const ownerFilter = useNameFilter(entries, (e) => e.ownerName, { label: "Owner", allLabel: "All owners", className: "w-full sm:w-[180px]" })
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return ownerFilter.apply(entries).filter((e) => !q || [e.entryNumber ?? "", e.ownerName ?? "", e.reference ?? "", e.notes ?? ""].some((x) => x.toLowerCase().includes(q)))
  }, [entries, search, ownerFilter.apply])
  const pg = usePagination(shown, 10)
  const net = (data?.putIn ?? 0) - (data?.tookOut ?? 0)

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-end justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><Wallet className="h-6 w-6 text-amber-700" /> Owner Money</h1>
              <p className="text-sm text-slate-500 max-w-2xl">
                Money the owner puts into the farm and takes out of it. A contribution is <strong>not income</strong> and a draw is <strong>not an expense</strong> — both move cash, neither touches profit.
              </p>
            </div>
            {canCreate && (
              <div className="flex gap-2 flex-wrap">
                <Button onClick={() => setRecording("In")} className="h-11 sm:h-10 bg-amber-700 hover:bg-amber-800"><ArrowDownCircle className="h-4 w-4 mr-1" /> Record contribution</Button>
                <Button onClick={() => setRecording("Out")} variant="outline" className="h-11 sm:h-10"><ArrowUpCircle className="h-4 w-4 mr-1" /> Record draw</Button>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
            <Stat label="Total contributions" value={fmt(data?.putIn ?? 0)} hint={`${data?.contributionCount ?? 0} record(s)`} accent="emerald" />
            <Stat label="Total draws" value={fmt(data?.tookOut ?? 0)} hint={`${data?.drawCount ?? 0} record(s)`} accent="orange" />
            <Stat label="Net owner funding" value={fmt(net)} hint="Contributions less draws" accent={net >= 0 ? "emerald" : "rose"} />
            <Stat label="Contributions in range" value={fmt(data?.periodIn ?? 0)} />
            <Stat label="Draws in range" value={fmt(data?.periodOut ?? 0)} />
          </div>
          <Card className="mb-4"><CardContent className="p-3 flex flex-wrap items-end gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input className="pl-10" placeholder="Search number, owner, reference…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            {ownerFilter.control}
            <Input type="date" className="w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <Input type="date" className="w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
            <Select value={type} onValueChange={(v) => setType(v as typeof type)}><SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All types</SelectItem><SelectItem value="In">Contributions</SelectItem><SelectItem value="Out">Draws</SelectItem></SelectContent></Select>
          </CardContent></Card>
          <Card><CardContent className="p-0 overflow-x-auto">
            {!data ? <p className="p-6 text-sm text-slate-500">Loading…</p> : shown.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">No owner money recorded.</p> : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Date</TableHead><TableHead>Number</TableHead><TableHead>Owner</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Amount</TableHead>
                  <TableHead>Cash account</TableHead><TableHead>Method</TableHead><TableHead>Reference</TableHead><TableHead>Status</TableHead><TableHead />
                </TableRow></TableHeader>
                <TableBody>
                  {pg.pageItems.map((e) => (
                    <TableRow key={e.entryId} className={e.status === "Reversed" ? "opacity-60" : ""}>
                      <TableCell className="whitespace-nowrap">{formatDateShort(e.date)}</TableCell>
                      <TableCell className="font-medium">{e.entryNumber ?? `#${e.entryId}`}</TableCell>
                      <TableCell>{e.ownerName ?? "—"}</TableCell>
                      <TableCell><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", e.direction === "In" ? "bg-emerald-100 text-emerald-700" : "bg-orange-100 text-orange-700")}>{e.direction === "In" ? "Contribution" : "Draw"}</span></TableCell>
                      <TableCell className="text-right tabular-nums font-semibold">{fmt(e.amount)}</TableCell>
                      <TableCell>{e.accountName}</TableCell>
                      <TableCell>{e.method ?? "—"}</TableCell>
                      <TableCell>{e.reference ?? "—"}{e.notes && <div className="text-xs text-slate-500">{e.notes}</div>}</TableCell>
                      <TableCell>{e.status}</TableCell>
                      <TableCell className="text-right whitespace-nowrap"><ViewImpactButton type="owner-money" id={e.entryId} />{e.status === "Posted" && canCreate && <Button size="sm" variant="ghost" className="text-amber-700" title="Reverse" onClick={() => setReversing(e)}><Undo2 className="h-4 w-4" /></Button>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {shown.length > 0 && <DataPagination {...pg.paginationProps} variant="records" />}
          </CardContent></Card>
        </main>
      </div>
      {recording && <RecordDialog direction={recording} accounts={accounts} onClose={() => setRecording(null)} onDone={() => { setRecording(null); load() }} />}
      <PromptDialog open={!!reversing} onOpenChange={(o) => !o && setReversing(null)} title={`Reverse ${reversing?.entryNumber ?? "this entry"}?`}
        description="The money moves back the other way in the same account. The entry stays, marked Reversed." label="Reason" confirmLabel="Reverse" confirmVariant="destructive"
        onSubmit={async (reason) => { await reverseOwnerMoney(reversing!.entryId, reason); setReversing(null); load() }} />
    </div>
  )
}

function RecordDialog({ direction, accounts, onClose, onDone }: { direction: "In" | "Out"; accounts: CashAccount[]; onClose: () => void; onDone: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [date, setDate] = useState(todayIso())
  const [amount, setAmount] = useState("")
  const [accountId, setAccountId] = useState<number | null>(accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [ownerName, setOwnerName] = useState("")
  const [method, setMethod] = useState("Cash")
  const [reference, setReference] = useState("")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)
  const amt = Number(amount) || 0
  const acct = accounts.find((a) => a.accountId === accountId)
  const short = direction === "Out" && !!acct && !acct.allowNegative && amt > acct.balance
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader>
          <FormDialogTitle icon={direction === "In" ? ArrowDownCircle : ArrowUpCircle} color={direction === "In" ? "emerald" : "orange"}>{direction === "In" ? "Record contribution" : "Record draw"}</FormDialogTitle>
          <DialogDescription>{direction === "In" ? "The owner puts money into the farm. Not income." : "The owner takes money out of the farm. Not an expense."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Date"><Input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
            <FormField label="Amount *"><Input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
          </div>
          <FormField label="Cash account *">
            <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} · {fmt(a.balance)}</SelectItem>)}</SelectContent></Select>
            {short && <p className="mt-1 text-xs text-rose-700">{acct!.name} holds only {fmt(acct!.balance)}.</p>}
          </FormField>
          <FormField label="Owner"><Input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Who put in / took out" /></FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Method"><Select value={method} onValueChange={setMethod}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select></FormField>
            <FormField label="Reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></FormField>
          </div>
          <FormField label="Notes"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={saving || amt <= 0 || !accountId || short} className={direction === "In" ? FORM_DIALOG_PRIMARY.emerald : FORM_DIALOG_PRIMARY.orange} onClick={async () => {
            setSaving(true)
            try {
              await recordOwnerMoney({ date, direction, amount: amt, accountId: accountId!, notes: notes.trim() || null, ownerName: ownerName.trim() || null, method, reference: reference.trim() || null })
              toast({ title: direction === "In" ? "Contribution recorded" : "Draw recorded" }); onDone()
            } catch (e: any) { toast({ title: "Not recorded", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Record · {fmt(amt)}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
