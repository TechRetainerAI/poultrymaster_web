"use client"

// 717: the "Additional costs" view of Deferred Inventory Costing — every
// shipping / duty / clearing cost added to stock, how much of it still waits on
// stock owned, how much is recognised, what is still owed, and its full history.

import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertTriangle, Banknote, FileText, Loader2, Plus, RotateCcw, Search, Undo2, Wallet } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DateRangeFilter } from "@/components/ui/date-range-filter"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import { useBusinessDate } from "@/hooks/use-business-date"
import { formatCurrency } from "@/lib/utils/currency"
import { cn } from "@/lib/utils"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import { AddInventoryCostDialog } from "./add-inventory-cost-dialog"
import {
  ALLOCATION_METHODS, STATE_LABEL, inventoryCostsApi,
  type CostDetail, type CostList, type CostListRow, type CostState, type RelatedExpenses,
} from "@/lib/api/generic-inventory-costs"

const money = (n: number | null | undefined) => formatCurrency(Number(n || 0))
const day = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString() : "")

export function useInventoryCostAccess() {
  const p = usePermissions()
  return {
    create: p.isAdmin || p.can("generic.deferred-costs.create"),
    reverse: p.isAdmin || p.can("generic.deferred-costs.reverse"),
  }
}

const STATE_TONE: Record<CostState, string> = {
  Draft: "bg-slate-100 text-slate-700",
  Deferred: "bg-sky-100 text-sky-800",
  PartiallyRecognized: "bg-amber-100 text-amber-800",
  FullyRecognized: "bg-emerald-100 text-emerald-800",
  Adjusted: "bg-violet-100 text-violet-800",
  Credit: "bg-violet-100 text-violet-800",
  Reversed: "bg-rose-100 text-rose-700 line-through",
}

export function StateBadge({ state }: { state: CostState }) {
  return <Badge variant="secondary" className={cn("font-normal", STATE_TONE[state])}>{STATE_LABEL[state] ?? state}</Badge>
}

export function AdditionalCostsPanel({ reloadKey = 0 }: { reloadKey?: number }) {
  const access = useInventoryCostAccess()
  const [data, setData] = useState<CostList | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [state, setState] = useState("all")
  const [payment, setPayment] = useState("all")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [openId, setOpenId] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setData(await inventoryCostsApi.list({
        search: search.trim() || undefined, state: state === "all" ? undefined : state,
        payment: payment === "all" ? undefined : payment, from: from || undefined, to: to || undefined,
      }))
      setError(null)
    } catch (e) {
      setData(null)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [search, state, payment, from, to])

  useEffect(() => {
    const h = setTimeout(() => void load(), 250)
    return () => clearTimeout(h)
  }, [load, reloadKey])

  const s = data?.summary
  return (
    <div className="space-y-4">
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="Added to stock" value={money(s?.allocated)} hint={`${s?.count ?? 0} cost${s?.count === 1 ? "" : "s"}`} />
        <Stat label="Still deferred" value={money(s?.remainingDeferred)} hint="On stock you still own" tone="sky" />
        <Stat label="Recognised" value={money(s?.recognized)} hint="On stock gone, or expensed when bought" tone="amber" />
        <Stat label="Still owed to suppliers" value={money(s?.unpaid)} hint="Pay in Supplier Balances" />
      </div>

      <Card>
        <CardContent className="p-3 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number, invoice, supplier, item, VIN…" />
            </div>
            <div className="w-44">
              <Label className="text-xs">Status</Label>
              <Select value={state} onValueChange={setState}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="Open">Still deferred (any)</SelectItem>
                  {(Object.keys(STATE_LABEL) as CostState[]).map((k) => <SelectItem key={k} value={k}>{STATE_LABEL[k]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="w-36">
              <Label className="text-xs">Payment</Label>
              <Select value={payment} onValueChange={setPayment}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="Unpaid">Still owed</SelectItem>
                  <SelectItem value="Paid">Paid</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DateRangeFilter from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} />
            {access.create && (
              <Button onClick={() => setAdding(true)} className="ml-auto"><Plus className="mr-1 h-4 w-4" /> Add inventory cost</Button>
            )}
          </div>

          {error ? (
            <div className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              <AlertTriangle className="h-4 w-4" /> Could not load additional costs: {error}
              <Button size="sm" variant="outline" className="ml-auto" onClick={() => void load()}>Try again</Button>
            </div>
          ) : loading && !data ? (
            <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : (data?.rows.length ?? 0) === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              No additional costs yet. Use <span className="font-medium">Add inventory cost</span> when a shipping, duty or clearing invoice arrives for stock you bought.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Cost</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Supplier</TableHead>
                    <TableHead>Stock</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="text-right">Still deferred</TableHead>
                    <TableHead className="text-right">Recognised</TableHead>
                    <TableHead className="text-right">Owed</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data!.rows.map((r) => <CostRow key={r.costId} r={r} onOpen={() => setOpenId(r.costId)} />)}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <CostDetailDialog costId={openId} onOpenChange={(o) => !o && setOpenId(null)} onChanged={() => void load()} onOpenCost={setOpenId} />
      <AddInventoryCostDialog open={adding} onOpenChange={setAdding} onDone={(c) => { void load(); setOpenId(c.costId) }} />
    </div>
  )
}

function CostRow({ r, onOpen }: { r: CostListRow; onOpen: () => void }) {
  return (
    <TableRow className="cursor-pointer" onClick={onOpen}>
      <TableCell className="font-medium whitespace-nowrap">
        {r.number ?? "Draft"}
        {r.reference && <div className="text-xs text-muted-foreground">{r.reference}</div>}
      </TableCell>
      <TableCell className="whitespace-nowrap">{day(r.costDate)}</TableCell>
      <TableCell>{r.kind === "Credit" ? "Supplier credit" : r.category}{r.sourceKind === "ExistingExpense" && <div className="text-xs text-muted-foreground">from an expense</div>}</TableCell>
      <TableCell>{r.supplier ?? "—"}</TableCell>
      <TableCell className="max-w-[260px]">
        <div className="truncate">{r.products}</div>
        <div className="truncate text-xs text-muted-foreground">{r.lineCount} line{r.lineCount === 1 ? "" : "s"} · {ALLOCATION_METHODS.find((m) => m.value === r.allocationMethod)?.label}</div>
      </TableCell>
      <TableCell className={cn("text-right tabular-nums", r.capital < 0 && "text-violet-700")}>{money(r.capital)}</TableCell>
      <TableCell className="text-right tabular-nums">{money(r.remainingDeferred)}</TableCell>
      <TableCell className="text-right tabular-nums">{money(r.recognized)}</TableCell>
      <TableCell className={cn("text-right tabular-nums", r.balance > 0 && "text-amber-700")}>{r.balance > 0 ? money(r.balance) : "—"}</TableCell>
      <TableCell><StateBadge state={r.state} /></TableCell>
    </TableRow>
  )
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "sky" | "amber" }) {
  return (
    <Card className={cn(tone === "sky" && "border-sky-200", tone === "amber" && "border-amber-200")}>
      <CardContent className="p-3">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-lg font-semibold tabular-nums">{value}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </CardContent>
    </Card>
  )
}

// ------------------------------------------------------------------ detail ---

export function CostDetailDialog({ costId, onOpenChange, onChanged, onOpenCost }: {
  costId: number | null
  onOpenChange: (open: boolean) => void
  onChanged?: () => void
  onOpenCost?: (id: number) => void
}) {
  const access = useInventoryCostAccess()
  const { toast } = useToast()
  const [c, setC] = useState<CostDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [mode, setMode] = useState<null | "reverse" | "credit">(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!costId) return
    setLoading(true)
    try { setC(await inventoryCostsApi.get(costId)) }
    catch (e) { toast({ title: "Could not open the cost", description: String((e as Error)?.message ?? e), variant: "destructive" }) }
    finally { setLoading(false) }
  }, [costId, toast])

  useEffect(() => { setC(null); setMode(null); void load() }, [load])

  async function recordDraft() {
    if (!c) return
    setBusy(true)
    try { setC(await inventoryCostsApi.postDraft(c.costId)); onChanged?.(); toast({ title: "Cost recorded" }) }
    catch (e) { toast({ title: "Not recorded", description: String((e as Error)?.message ?? e), variant: "destructive" }) }
    finally { setBusy(false) }
  }
  async function deleteDraft() {
    if (!c) return
    setBusy(true)
    try { await inventoryCostsApi.deleteDraft(c.costId); onChanged?.(); onOpenChange(false); toast({ title: "Draft deleted" }) }
    catch (e) { toast({ title: "Not deleted", description: String((e as Error)?.message ?? e), variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open={costId != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {c?.kind === "Credit" ? "Supplier credit" : "Inventory cost"} {c?.number ?? (c ? "(draft)" : "")}
            {c && <StateBadge state={c.state} />}
          </DialogTitle>
          {c && (
            <DialogDescription>
              {c.category}{c.supplier ? ` · ${c.supplier}` : ""}{c.reference ? ` · ${c.reference}` : ""} · {day(c.costDate)}
              {c.parentNumber && <> · credit on <button className="underline" onClick={() => c.parentCostId && onOpenCost?.(c.parentCostId)}>{c.parentNumber}</button></>}
            </DialogDescription>
          )}
        </DialogHeader>

        {loading || !c ? (
          <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Mini label="Stock cost" value={money(c.kind === "Credit" ? -c.capital : c.capital)} />
              <Mini label="Still deferred" value={money(c.remainingDeferred)} />
              <Mini label="Recognised" value={money(c.recognized)} />
              {c.kind === "Cost" && c.sourceKind === "New"
                ? <Mini label="Owed to supplier" value={money(c.balance)} sub={`of ${money(c.total)} · paid ${money(c.amountPaid)}`} />
                : <Mini label={c.kind === "Credit" ? "Credit" : "From expense"} value={c.kind === "Credit" ? money(c.capital) : `#${c.sourceExpenseId}`} />}
            </div>
            {c.tax > 0 && (
              <p className="text-xs text-muted-foreground">
                Invoice {money(c.total)} = {money(c.net)} + tax {money(c.tax)}; {money(c.recoverable)} can be claimed back, {money(c.nonRecoverable)} is part of the stock cost.
              </p>
            )}
            {c.description && <p className="text-sm">{c.description}</p>}

            <div>
              <div className="mb-2 text-sm font-medium">How it was shared ({ALLOCATION_METHODS.find((m) => m.value === c.allocationMethod)?.label})</div>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1.5 text-left font-medium">Stock</th>
                      <th className="px-2 py-1.5 text-right font-medium">Share</th>
                      <th className="px-2 py-1.5 text-right font-medium">When recorded: left / gone</th>
                      <th className="px-2 py-1.5 text-right font-medium">Still deferred</th>
                      <th className="px-2 py-1.5 text-right font-medium">Left now</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {c.lines.map((l) => (
                      <tr key={l.lineId}>
                        <td className="px-2 py-1.5">{l.label}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{money(l.amount)}{l.sharePercent != null && <div className="text-xs text-muted-foreground">{Number(l.sharePercent).toFixed(2)}%</div>}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-xs">{Number(l.onHandAtApproval || 0)} / {Number(l.goneAtApproval || 0)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{money(l.remainingDeferred)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{Number(l.onHandNow || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-2 text-sm font-medium">History</div>
                <ol className="space-y-2 text-sm">
                  {c.events.length === 0 && <li className="text-muted-foreground">Not recorded yet.</li>}
                  {c.events.map((e) => (
                    <li key={e.eventId} className="rounded-md border p-2">
                      <div className="flex justify-between"><span className="font-medium">{eventLabel(e.type)}</span><span className="text-xs text-muted-foreground">{day(e.date)}{e.by ? ` · ${e.by}` : ""}</span></div>
                      <div className="text-xs text-muted-foreground">To stock {money(e.deferred)} · recognised {money(e.recognized)}</div>
                      {e.expenses.filter((x) => Number(x.amount) !== 0).map((x) => (
                        <div key={x.expenseId} className="text-xs text-muted-foreground">↳ {x.description}: {money(x.amount)}</div>
                      ))}
                    </li>
                  ))}
                  {c.reversalReason && <li className="text-xs text-rose-700">Reversed {day(c.reversalDate)}: {c.reversalReason}</li>}
                </ol>
              </div>
              <div className="space-y-4">
                {c.payments.length > 0 && (
                  <div>
                    <div className="mb-2 text-sm font-medium">Payments</div>
                    <ul className="space-y-1 text-sm">
                      {c.payments.map((p, i) => (
                        <li key={i} className="flex justify-between gap-2">
                          <span>{day(p.date)} · {p.fromCredit ? "supplier credit" : p.method ?? "payment"}{p.status !== "Posted" ? ` (${p.status.toLowerCase()})` : ""}</span>
                          <span className="tabular-nums">{money(p.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {c.credits.length > 0 && (
                  <div>
                    <div className="mb-2 text-sm font-medium">Supplier credits</div>
                    <ul className="space-y-1 text-sm">
                      {c.credits.map((x) => (
                        <li key={x.costId} className="flex justify-between gap-2">
                          <button className="underline" onClick={() => onOpenCost?.(x.costId)}>{x.number}</button>
                          <span className="text-muted-foreground">{x.reason}</span>
                          <span className={cn("tabular-nums", x.status === "Reversed" && "line-through")}>{money(x.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {c.receipts.length > 0 && (
                  <div>
                    <div className="mb-2 text-sm font-medium">Documents</div>
                    <ul className="space-y-1 text-sm">
                      {c.receipts.map((r, i) => (
                        <li key={i}><a className="inline-flex items-center gap-1 underline" href={r.url} target="_blank" rel="noreferrer"><FileText className="h-3.5 w-3.5" />{r.fileName ?? `Document ${i + 1}`}</a></li>
                      ))}
                    </ul>
                  </div>
                )}
                {c.notes && <div className="text-sm"><div className="mb-1 font-medium">Notes</div><p className="text-muted-foreground">{c.notes}</p></div>}
              </div>
            </div>

            {mode === "reverse" && <ReverseForm c={c} busy={busy} setBusy={setBusy} onCancel={() => setMode(null)} onDone={(d) => { setC(d); setMode(null); onChanged?.() }} />}
            {mode === "credit" && <CreditForm c={c} busy={busy} setBusy={setBusy} onCancel={() => setMode(null)} onDone={(d) => { setMode(null); onChanged?.(); void load(); onOpenCost?.(d.costId) }} />}
          </div>
        )}

        {c && !mode && (
          <DialogFooter className="gap-2">
            {c.status === "Draft" && access.create && (
              <>
                <Button variant="outline" onClick={deleteDraft} disabled={busy}>Delete draft</Button>
                <Button onClick={recordDraft} disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Record cost</Button>
              </>
            )}
            {c.status === "Approved" && c.kind === "Cost" && c.sourceKind === "New" && access.create && (
              <Button variant="outline" onClick={() => setMode("credit")}><Wallet className="mr-1 h-4 w-4" /> Supplier credit</Button>
            )}
            {c.status === "Approved" && access.reverse && (
              <Button variant="outline" className="text-rose-700" onClick={() => setMode("reverse")}><Undo2 className="mr-1 h-4 w-4" /> Reverse</Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

function eventLabel(t: string) {
  switch (t) {
    case "Approve": return "Recorded"
    case "Reverse": return "Reversed"
    case "Restore": return "Stock came back (return / reversal)"
    case "Retire": return "Stock left without a sale"
    default: return t
  }
}

function Mini({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md border p-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  )
}

function useAccounts() {
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  useEffect(() => { getCashAccounts().then((a) => setAccounts((a as GenericCashAccount[]).filter((x) => x.isActive))).catch(() => {}) }, [])
  return accounts
}

function HandlingPicker({ value, onChange, account, onAccount }: {
  value: "KeepAsCredit" | "Refund"; onChange: (v: "KeepAsCredit" | "Refund") => void; account: string; onAccount: (v: string) => void
}) {
  const accounts = useAccounts()
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" onClick={() => onChange("KeepAsCredit")}
          className={cn("flex items-start gap-2 rounded-md border p-2.5 text-left text-sm", value === "KeepAsCredit" ? "border-primary bg-primary/5" : "hover:bg-muted/50")}>
          <Wallet className="mt-0.5 h-4 w-4" /><span><span className="font-medium">Keep as supplier credit</span><span className="block text-xs text-muted-foreground">Use it on their next bill.</span></span>
        </button>
        <button type="button" onClick={() => onChange("Refund")}
          className={cn("flex items-start gap-2 rounded-md border p-2.5 text-left text-sm", value === "Refund" ? "border-primary bg-primary/5" : "hover:bg-muted/50")}>
          <Banknote className="mt-0.5 h-4 w-4" /><span><span className="font-medium">Money came back</span><span className="block text-xs text-muted-foreground">Record the refund into an account.</span></span>
        </button>
      </div>
      {value === "Refund" && (
        <Select value={account} onValueChange={onAccount}>
          <SelectTrigger><SelectValue placeholder="Refund came into…" /></SelectTrigger>
          <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent>
        </Select>
      )}
    </div>
  )
}

function ReverseForm({ c, busy, setBusy, onCancel, onDone }: {
  c: CostDetail; busy: boolean; setBusy: (b: boolean) => void; onCancel: () => void; onDone: (d: CostDetail) => void
}) {
  const { toast } = useToast()
  const { businessDate } = useBusinessDate()
  const [reason, setReason] = useState("")
  const [date, setDate] = useState(businessDate)
  const [handling, setHandling] = useState<"KeepAsCredit" | "Refund">("KeepAsCredit")
  const [account, setAccount] = useState("")
  const paid = c.kind === "Cost" && c.sourceKind === "New" && c.amountPaid > 0
  async function go() {
    setBusy(true)
    try {
      onDone(await inventoryCostsApi.reverse(c.costId, { reason, date, handling, refundAccountId: account ? Number(account) : null }))
      toast({ title: `${c.number} reversed` })
    } catch (e) { toast({ title: "Not reversed", description: String((e as Error)?.message ?? e), variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <div className="space-y-3 rounded-md border border-rose-200 bg-rose-50/50 p-3">
      <div className="flex items-center gap-2 font-medium"><RotateCcw className="h-4 w-4" /> Reverse {c.number}</div>
      <p className="text-xs text-muted-foreground">
        The stock cost goes back to what it was, and what was recognised on stock already sold is taken back, on the reversal date.
        {c.kind === "Cost" && c.sourceKind === "New" && " Nothing is owed to the supplier any more."}
        {c.sourceKind === "ExistingExpense" && " The expense becomes a running cost again."}
      </p>
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        <div><Label className="text-xs">Reversal date</Label><Input type="date" value={date} max={businessDate} onChange={(e) => setDate(e.target.value)} /></div>
        <div><Label className="text-xs">Why</Label><Textarea rows={1} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong invoice, charged to the wrong shipment" /></div>
      </div>
      {paid && (
        <div className="space-y-1.5">
          <Label className="text-xs">{money(c.amountPaid)} was paid on it</Label>
          <HandlingPicker value={handling} onChange={setHandling} account={account} onAccount={setAccount} />
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="destructive" onClick={go} disabled={busy || !reason.trim() || (paid && handling === "Refund" && !account)}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Reverse
        </Button>
      </div>
    </div>
  )
}

function CreditForm({ c, busy, setBusy, onCancel, onDone }: {
  c: CostDetail; busy: boolean; setBusy: (b: boolean) => void; onCancel: () => void; onDone: (d: CostDetail) => void
}) {
  const { toast } = useToast()
  const { businessDate } = useBusinessDate()
  const [amount, setAmount] = useState(0)
  const [taxAmount, setTaxAmount] = useState(0)
  const [reason, setReason] = useState("")
  const [reference, setReference] = useState("")
  const [date, setDate] = useState(businessDate)
  const [handling, setHandling] = useState<"KeepAsCredit" | "Refund">("KeepAsCredit")
  const [account, setAccount] = useState("")
  const [prev, setPrev] = useState<Awaited<ReturnType<typeof inventoryCostsApi.creditPreview>> | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const body = useMemo(() => ({ amount, taxAmount: c.tax > 0 ? taxAmount : 0, reason: reason || "credit", date, handling, refundAccountId: account ? Number(account) : null }),
    [amount, taxAmount, c.tax, reason, date, handling, account])

  useEffect(() => {
    if (!(amount > 0)) { setPrev(null); setErr(null); return }
    const h = setTimeout(() => {
      inventoryCostsApi.creditPreview(c.costId, body).then((p) => { setPrev(p); setErr(null) })
        .catch((e) => { setPrev(null); setErr(String((e as Error)?.message ?? e)) })
    }, 350)
    return () => clearTimeout(h)
  }, [c.costId, body, amount])

  async function go() {
    setBusy(true)
    try {
      const d = await inventoryCostsApi.credit(c.costId, { ...body, reason, reference: reference || undefined })
      toast({ title: `${d.number} recorded` })
      onDone(d)
    } catch (e) { toast({ title: "Credit not recorded", description: String((e as Error)?.message ?? e), variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <div className="space-y-3 rounded-md border border-violet-200 bg-violet-50/40 p-3">
      <div className="flex items-center gap-2 font-medium"><Wallet className="h-4 w-4" /> Supplier credit on {c.number}</div>
      <p className="text-xs text-muted-foreground">
        The supplier gave money back or reduced the bill. The credit is shared over the same stock as the cost; on stock already sold it reduces what was recognised.
      </p>
      <div className={cn("grid gap-3", c.tax > 0 ? "sm:grid-cols-4" : "sm:grid-cols-3")}>
        <div><Label className="text-xs">{c.tax > 0 ? "Credit before tax" : "Credit amount"}</Label><NumberInput min={0} step="0.01" value={amount || ""} onChange={(e) => setAmount(Number(e.target.value) || 0)} /></div>
        {c.tax > 0 && (
          <div><Label className="text-xs">Tax on the credit</Label><NumberInput min={0} step="0.01" value={taxAmount || ""} onChange={(e) => setTaxAmount(Number(e.target.value) || 0)} /></div>
        )}
        <div><Label className="text-xs">Date</Label><Input type="date" value={date} max={businessDate} onChange={(e) => setDate(e.target.value)} /></div>
        <div><Label className="text-xs">Credit note no. (optional)</Label><Input value={reference} onChange={(e) => setReference(e.target.value)} /></div>
      </div>
      <div><Label className="text-xs">Why</Label><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Overcharged on freight" /></div>
      {err && <div className="flex gap-2 text-sm text-amber-800"><AlertTriangle className="mt-0.5 h-4 w-4" />{err}</div>}
      {prev && (
        <div className="space-y-2 text-sm">
          {prev.tax > 0 && (
            <p className="text-xs text-muted-foreground">
              Credit {money(prev.amount)} = {money(prev.net)} + tax {money(prev.tax)}. Stock cost goes down by {money(prev.stockCost)}
              {prev.taxRecoverable > 0 ? `; the tax you claim back goes down by ${money(prev.taxRecoverable)}` : ""}.
            </p>
          )}
          <div className="grid grid-cols-3 gap-2">
            <Mini label="Off what is owed" value={money(prev.offOwed)} />
            <Mini label={handling === "Refund" ? "Refunded" : "Kept as credit"} value={money(handling === "Refund" ? prev.refund : prev.credit)} />
            <Mini label="Still free to credit" value={money(prev.free)} />
          </div>
          {prev.amount - prev.offOwed > 0 && <HandlingPicker value={handling} onChange={setHandling} account={account} onAccount={setAccount} />}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button onClick={go} disabled={busy || !prev || !reason.trim() || (handling === "Refund" && (prev?.refund ?? 0) > 0 && !account)}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Record credit
        </Button>
      </div>
    </div>
  )
}

// ------------------------------------------------- on a batch or an item ---

/** The additional costs on one batch or item, with "Add cost" for it. */
export function AdditionalCostsFor({ target, productId, onChanged }: {
  target: { type: "Batch"; batchId: number; label: string } | { type: "Unit"; unitId: number; label: string }
  productId: number
  onChanged?: () => void
}) {
  const access = useInventoryCostAccess()
  const [rows, setRows] = useState<CostListRow[] | null>(null)
  const [related, setRelated] = useState<RelatedExpenses | null>(null)
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const filter = target.type === "Batch" ? { batchId: target.batchId } : { unitId: target.unitId }
  const key = target.type === "Batch" ? `b${target.batchId}` : `u${target.unitId}`
  const load = useCallback(() => {
    inventoryCostsApi.list(filter).then((r) => setRows(r.rows)).catch(() => setRows([]))
    inventoryCostsApi.relatedExpenses(productId, filter).then(setRelated).catch(() => setRelated(null))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useEffect(() => { load() }, [load])
  const live = (rows ?? []).filter((r) => r.status === "Approved")
  const relatedRows = related?.rows ?? []
  if (!access.create && live.length === 0 && relatedRows.length === 0) return null
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium">Additional costs</div>
        {access.create && <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus className="mr-1 h-3.5 w-3.5" /> Add cost</Button>}
      </div>
      {rows === null ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        : live.length === 0 ? <p className="text-xs text-muted-foreground">None. Shipping, duty or preparation paid for this stock can be added here.</p>
        : (
          <ul className="divide-y rounded-md border text-sm">
            {live.map((r) => (
              <li key={r.costId}>
                <button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted/50" onClick={() => setOpenId(r.costId)}>
                  <span>{r.number} · {r.kind === "Credit" ? "Supplier credit" : r.category}<span className="ml-2 text-xs text-muted-foreground">{day(r.costDate)}</span></span>
                  <StateBadge state={r.state} />
                </button>
              </li>
            ))}
          </ul>
        )}
      {relatedRows.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-sm font-medium">Related expenses <span className="font-normal text-muted-foreground">(not part of the stock cost)</span></div>
          <ul className="divide-y rounded-md border text-sm">
            {relatedRows.map((x) => (
              <li key={x.expenseId} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 truncate">{x.description || `Expense #${x.expenseId}`}<span className="ml-2 text-xs text-muted-foreground">{day(x.date)}{x.category ? ` · ${x.category}` : ""}{x.share < 100 ? ` · ${Number(x.share)}%` : ""}</span></span>
                <span className="tabular-nums">{money(x.amount)}</span>
              </li>
            ))}
            <li className="flex justify-between px-3 py-2 font-medium"><span>Total related</span><span className="tabular-nums">{money(related?.total)}</span></li>
          </ul>
          <p className="text-xs text-muted-foreground">Already in the P&amp;L as running costs. Shown here so you can see the full picture of what this stock cost you.</p>
        </div>
      )}
      <AddInventoryCostDialog open={adding} onOpenChange={setAdding} initialProductId={productId}
        initialTargets={[target.type === "Batch" ? { type: "Batch", batchId: target.batchId, label: target.label } : { type: "Unit", unitId: target.unitId, label: target.label }]}
        onDone={() => { load(); onChanged?.() }} />
      <CostDetailDialog costId={openId} onOpenChange={(o) => !o && setOpenId(null)} onChanged={() => { load(); onChanged?.() }} onOpenCost={setOpenId} />
    </div>
  )
}
