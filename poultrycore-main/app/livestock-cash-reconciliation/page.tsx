"use client"

// Livestock Reconciliation -- poultry's page (app/poultry-cash-reconciliation):
// count what is really in an account, compare it with the books, and post the
// difference. A count is saved as a Draft (nothing moves), then Posted (the
// difference is written and the entries ticked are marked cleared), and a
// posted count can be Reversed. Uses poultry's shared CashCountForm. 585.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Calculator, CheckCircle2, ExternalLink, Trash2, Undo2 } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { CashCountForm } from "@/components/cash/cash-count-form"
import { cashAccountVocabulary } from "@/components/cash/cash-account-vocabulary"
import { usePermissions } from "@/hooks/use-permissions"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { POULTRY_CASH_REASONS } from "@/lib/api/poultry-finance"
import {
  deleteReconDraft, listCashAccountsFull, listReconciliations, listUncleared, postRecon, reverseRecon, saveReconDraft,
  type CashAccountFull, type Reconciliation,
} from "@/lib/api/livestock"

const STATUS_CLS: Record<Reconciliation["status"], string> = { Draft: "bg-slate-100 text-slate-700", Posted: "bg-emerald-100 text-emerald-700", Reversed: "bg-amber-100 text-amber-800" }

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <Card><CardContent className="p-4"><p className="text-xs font-medium uppercase tracking-wider text-slate-500 truncate">{label}</p><div className="text-lg sm:text-xl font-bold mt-1 text-slate-900">{value}</div>{hint && <p className="text-xs text-slate-500">{hint}</p>}</CardContent></Card>
}

export default function LivestockReconciliationPage() {
  const fmt = useFmt()
  const logout = useLogout()
  const { toast } = useToast()
  const { can } = usePermissions()
  const [accounts, setAccounts] = useState<CashAccountFull[]>([])
  const [accountId, setAccountId] = useState<number | null>(null)
  const [history, setHistory] = useState<Reconciliation[]>([])
  const [uncleared, setUncleared] = useState<{ txId: number; date: string; amount: number; category: string; description: string | null }[]>([])
  const [ticked, setTicked] = useState<Set<number>>(new Set())
  const [reversing, setReversing] = useState<Reconciliation | null>(null)
  const [resetKey, setResetKey] = useState(0)
  const canCount = can("livestock.cash-reconciliation.create")

  const load = useCallback(async () => {
    const a = await listCashAccountsFull().catch(() => [] as CashAccountFull[])
    setAccounts(a)
    setAccountId((cur) => cur ?? (Number(new URLSearchParams(window.location.search).get("accountId")) || a.find((x) => x.isDefault)?.accountId || a[0]?.accountId || null))
  }, [])
  const loadAccount = useCallback(async () => {
    if (!accountId) return
    const [h, u] = await Promise.all([listReconciliations(accountId), listUncleared(accountId)]).catch(() => [[], []] as any)
    setHistory(h); setUncleared(u)
    const draft = (h as Reconciliation[]).find((r) => r.status === "Draft")
    setTicked(new Set(draft?.clearedTxIds ?? []))
    setResetKey((k) => k + 1)
  }, [accountId])
  useEffect(() => { load() }, [load])
  useEffect(() => { loadAccount() }, [loadAccount])

  const account = accounts.find((a) => a.accountId === accountId) ?? null
  const draft = history.find((r) => r.status === "Draft") ?? null
  const lastPosted = history.find((r) => r.status === "Posted") ?? null
  const vocab = useMemo(() => cashAccountVocabulary(account?.accountType ?? null), [account])
  const reloadAll = async () => { await load(); await loadAccount() }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <div className="flex items-end justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><Calculator className="h-6 w-6 text-amber-700" /> Reconciliation</h1>
              <p className="text-sm text-slate-500 max-w-2xl">Count what is really in an account and compare it with the books. Save the count as a draft, then post it — only posting changes the balance.</p>
            </div>
            <div className="flex gap-2 items-center">
              <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}>
                <SelectTrigger className="w-[220px]"><SelectValue placeholder="Choose an account" /></SelectTrigger>
                <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent>
              </Select>
              {account && <Button asChild variant="outline"><Link href={`/livestock-cash-accounts/${account.accountId}`}><ExternalLink className="h-4 w-4 mr-1" /> Open account</Link></Button>}
            </div>
          </div>

          {account && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Stat label="System balance" value={fmt(account.balance)} />
                <Stat label="Last counted" value={lastPosted ? formatDateShort(lastPosted.date) : "Never"} />
                <Stat label="Counted then" value={lastPosted ? fmt(lastPosted.counted) : "—"} hint={lastPosted && lastPosted.difference !== 0 ? `${lastPosted.difference > 0 ? "+" : ""}${fmt(lastPosted.difference)} difference` : undefined} />
                <Stat label="Uncleared entries" value={String(uncleared.length)} />
              </div>

              {draft && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
                  <span>Draft count <strong>{draft.reference}</strong> on {formatDateShort(draft.date)}: counted {fmt(draft.counted)}, books {fmt(draft.booked)},
                    difference <strong className={draft.difference < 0 ? "text-rose-600" : draft.difference > 0 ? "text-emerald-700" : ""}>{fmt(draft.difference)}</strong>. Nothing has moved yet.</span>
                  <div className="flex gap-2">
                    {canCount && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={async () => {
                      try { const r = await postRecon(draft.reconId); toast({ title: "Count posted", description: r.difference ? `${fmt(r.difference)} written to the books.` : "It balanced." }); reloadAll() }
                      catch (e: any) { toast({ title: "Not posted", description: e?.message ?? String(e), variant: "destructive" }) }
                    }}><CheckCircle2 className="h-4 w-4 mr-1" /> Post</Button>}
                    {canCount && <Button size="sm" variant="outline" className="text-red-600" onClick={async () => { await deleteReconDraft(draft.reconId); reloadAll() }}><Trash2 className="h-4 w-4 mr-1" /> Delete draft</Button>}
                  </div>
                </div>
              )}

              {canCount && (
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">{draft ? "Change the draft count" : `Count ${account.name}`}</CardTitle></CardHeader>
                  <CardContent className="space-y-3">
                    <CashCountForm
                      systemBalance={account.balance}
                      reasons={POULTRY_CASH_REASONS}
                      fmtMoney={fmt}
                      vocab={vocab}
                      resetKey={`${accountId}-${resetKey}`}
                      initial={draft ? { actualBalance: draft.counted, reason: draft.reason, notes: draft.notes, reconciliationDate: draft.date } : null}
                      intent="draft"
                      horizontal
                      onSubmit={async (i) => {
                        await saveReconDraft({ accountId: account.accountId, date: i.reconciliationDate, counted: i.actualBalance, reason: i.reason, notes: i.notes, clearedTxIds: [...ticked] })
                        return null
                      }}
                      onDone={reloadAll}
                    />
                    {uncleared.length > 0 && (
                      <div className="rounded-md border">
                        <p className="px-3 py-2 text-xs font-medium text-slate-600 border-b bg-slate-50">Tick the entries this count found (they show on the statement). They are marked cleared when the count is posted.</p>
                        <div className="max-h-64 overflow-y-auto divide-y">
                          {uncleared.map((u) => (
                            <label key={u.txId} className="flex items-center gap-3 px-3 py-1.5 text-sm cursor-pointer hover:bg-slate-50">
                              <Checkbox checked={ticked.has(u.txId)} onCheckedChange={(v) => setTicked((s) => { const n = new Set(s); v ? n.add(u.txId) : n.delete(u.txId); return n })} />
                              <span className="w-24 text-slate-500">{formatDateShort(u.date)}</span>
                              <span className="flex-1 truncate">{u.description ?? u.category}</span>
                              <span className={cn("tabular-nums", u.amount < 0 ? "text-rose-600" : "text-emerald-700")}>{fmt(u.amount)}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-base">Reconciliation History</CardTitle></CardHeader>
                <CardContent className="p-0 overflow-x-auto">
                  {history.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">No counts yet.</p> : (
                    <Table>
                      <TableHeader><TableRow>
                        <TableHead>Reference</TableHead><TableHead>Date</TableHead><TableHead className="text-right">System</TableHead><TableHead className="text-right">Actual balance</TableHead>
                        <TableHead className="text-right">Difference</TableHead><TableHead>Reason</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
                      </TableRow></TableHeader>
                      <TableBody>
                        {history.map((r) => (
                          <TableRow key={r.reconId}>
                            <TableCell className="font-medium">{r.reference ?? `#${r.reconId}`}</TableCell>
                            <TableCell>{formatDateShort(r.date)}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmt(r.booked)}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmt(r.counted)}</TableCell>
                            <TableCell className={cn("text-right tabular-nums font-medium", r.difference < 0 ? "text-rose-600" : r.difference > 0 ? "text-emerald-700" : "")}>{fmt(r.difference)}</TableCell>
                            <TableCell>{r.reason ?? "—"}{r.notes && <div className="text-xs text-slate-500">{r.notes}</div>}</TableCell>
                            <TableCell><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_CLS[r.status])}>{r.status}</span></TableCell>
                            <TableCell className="text-right">{r.status === "Posted" && canCount && <Button size="sm" variant="ghost" className="text-amber-700" title="Reverse" onClick={() => setReversing(r)}><Undo2 className="h-4 w-4" /></Button>}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </main>
      </div>
      <PromptDialog open={!!reversing} onOpenChange={(o) => !o && setReversing(null)} title={`Reverse ${reversing?.reference}?`}
        description="The difference it wrote is taken back out of the books." label="Reason" confirmLabel="Reverse" confirmVariant="destructive"
        onSubmit={async (reason) => { await reverseRecon(reversing!.reconId, reason); setReversing(null); reloadAll() }} />
    </div>
  )
}
