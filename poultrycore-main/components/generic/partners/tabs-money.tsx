"use client"

// Partners & Capital — money tabs: Contributions, Withdrawals, Profit
// Allocations, Distributions, Partner Loans. Every list is a view of the one
// authoritative record (Owner Money rows, approved allocations).

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { AlertTriangle, Calculator, Eye, Loader2, Plus, RefreshCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ProjectPicker } from "@/components/generic/projects/project-picker"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import {
  approveAllocation, approveDistribution, approveMovement, approvePartnerLoan, cancelAllocation, cancelMovement,
  createAllocation, createCorrection, createDistribution, createRelease, getAllocation, getDistributionCheck,
  getDriftList, getLiquidity, getPartnerSharing, getReconciliation, listAllocations, listDistributions, listPartnerLoans,
  payDistribution, previewAllocation, recalculateAllocation, reverseAllocation, reverseMovement, reversePartnerLoan,
  voidDistribution, getRecovery, setDistributionClass, getScopeSummary, type Recovery, type ScopeSummary,
  type Allocation, type AllocationCalc, type Distribution, type DistributionCheck, type Drift, type Liquidity,
  type Movement, type Partner, type PartnerLoans, type PartnerSharing, type Reconciliation,
} from "@/lib/api/generic-partners"
import { sharingModeLabel } from "./sharing-mode"
import { RecoveryActivity, RecoveryPanel, RESTRICTION_TEXT } from "./recovery"
import { KIND_LABELS } from "@/lib/generic/partner-math"
import { PartnerLoanDialog, ReasonDialog, RepayLoanDialog } from "./dialogs"
import { ImpactDialog, Kpi, PartnerSelect, StatusBadge, todayIso, useCashAccounts, usePartnerAccess, usePartnershipsEnabled, useRequestKey, yearStartIso } from "./shared"

import { companyToday } from "@/lib/regional/business-time"
const errText = (e: any) => e?.message ?? String(e)
type ReasonState = Parameters<typeof ReasonDialog>[0]["state"]

// ============================================================ contributions / withdrawals

export function MovementsTab({ rows, direction, onChanged, onRecord }: {
  rows: Movement[]; direction: "in" | "out"; onChanged: () => void; onRecord: () => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [reason, setReason] = useState<ReasonState>(null)
  const [impact, setImpact] = useState<{ type: string; id: number; title?: string } | null>(null)
  const [status, setStatus] = useState("all")
  const shown = rows.filter((r) => status === "all" || r.status === status)
  const posted = shown.filter((r) => r.status === "Posted")
  const approve = async (r: Movement) => {
    try { await approveMovement(r.entryId, r.excessReason ?? undefined); toast({ title: "Approved and posted" }); onChanged() }
    catch (e) { toast({ title: "Could not approve", description: errText(e), variant: "destructive" }) }
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="flex items-center gap-2">
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>{["all", "Draft", "Posted", "Reversed", "Cancelled"].map((s) => <SelectItem key={s} value={s}>{s === "all" ? "All statuses" : s}</SelectItem>)}</SelectContent>
          </Select>
          <span className="text-sm text-slate-600">Posted total: <b className="tabular-nums">{fmt(posted.reduce((s, r) => s + r.scopeAmount, 0))}</b></span>
        </div>
        {access.recordCapital && <Button onClick={onRecord}><Plus className="h-4 w-4 mr-1" />{direction === "in" ? "Record contribution" : "Record withdrawal / distribution"}</Button>}
      </div>
      <div className="rounded border bg-white overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead><TableHead>Partner</TableHead><TableHead>Type</TableHead><TableHead>Project</TableHead>
              <TableHead>Cash account</TableHead><TableHead>Reference</TableHead><TableHead className="text-right">Amount</TableHead>
              <TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-slate-500 py-6">Nothing recorded for this filter.</TableCell></TableRow>}
            {shown.map((r) => (
              <TableRow key={r.entryId}>
                <TableCell className="whitespace-nowrap">{r.date}</TableCell>
                <TableCell><Link className="hover:underline" href={`/generic-partners/${r.partnerId}`}>{r.partnerName}</Link></TableCell>
                <TableCell>{KIND_LABELS[r.movement] ?? r.movement}{r.excessReason ? <span title={r.excessReason} className="ml-1 text-amber-700">*</span> : null}</TableCell>
                <TableCell className="text-xs">{r.projects.length ? r.projects.map((p) => `${p.label}${p.share < 0.9999 ? ` (${Math.round(p.share * 100)}%)` : ""}`).join(", ") : "General"}</TableCell>
                <TableCell>{r.cashAccount}</TableCell>
                <TableCell className="text-xs">{r.reference ?? `OM-${r.entryId}`}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(r.amount)}{r.scopeAmount !== r.amount && r.status === "Posted" ? <div className="text-[11px] text-slate-500">{fmt(r.scopeAmount)} in filter</div> : null}</TableCell>
                <TableCell><StatusBadge status={r.status} /></TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  <Button variant="ghost" size="sm" onClick={() => setImpact({ type: "OwnerEntry", id: r.entryId, title: `OM-${r.entryId}` })}><Eye className="h-4 w-4" /></Button>
                  {r.status === "Draft" && access.approveCapital && <Button variant="ghost" size="sm" onClick={() => approve(r)}>Approve</Button>}
                  {r.status === "Draft" && <Button variant="ghost" size="sm" onClick={() => setReason({ title: "Cancel this draft?", confirm: "Cancel draft", run: async (x) => { await cancelMovement(r.entryId, x); onChanged() } })}>Cancel</Button>}
                  {r.status === "Posted" && access.reverseCapital && !r.partnerLoanId && (
                    <Button variant="ghost" size="sm" className="text-rose-700" onClick={() => setReason({
                      title: `Reverse ${fmt(r.amount)} for ${r.partnerName}?`, destructive: true, confirm: "Reverse",
                      description: "The cash and the partner account move back exactly once. The original record is kept.",
                      run: async (x) => { await reverseMovement(r.entryId, x); toast({ title: "Reversed" }); onChanged() },
                    })}>Reverse</Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ReasonDialog state={reason} onOpenChange={(o) => !o && setReason(null)} />
      <ImpactDialog source={impact} onOpenChange={(o) => !o && setImpact(null)} />
    </div>
  )
}

// ============================================================ allocations

export function AllocationsTab({ scope, onChanged }: { scope: string; onChanged: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [rows, setRows] = useState<Allocation[]>([])
  const [drift, setDrift] = useState<Drift[]>([])
  const [wizard, setWizard] = useState(false)
  const [release, setRelease] = useState(false)
  const [open, setOpen] = useState<Allocation | null>(null)
  const [recon, setRecon] = useState(false)
  const load = async () => {
    try {
      const [a, d] = await Promise.all([listAllocations(scope), getDriftList().catch(() => [])])
      setRows(a); setDrift(d)
    } catch (e) { toast({ title: "Could not load allocations", description: errText(e), variant: "destructive" }) }
  }
  useEffect(() => { load() }, [scope]) // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => { load(); onChanged() }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <p className="text-sm text-slate-600 max-w-2xl">
          Allocation shares a result the P&amp;L already shows — it moves no money and adds no expense. The same days of the same project are never shared twice.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setRecon(true)}>Reconciliation</Button>
          {access.calculate && <Button variant="outline" onClick={() => setRelease(true)}>Release retained profit</Button>}
          {access.calculate && <Button onClick={() => setWizard(true)}><Calculator className="h-4 w-4 mr-1" />Calculate allocation</Button>}
        </div>
      </div>
      {drift.length > 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 space-y-1">
          <div className="font-medium flex items-center gap-1"><AlertTriangle className="h-4 w-4" />Figures changed after approval</div>
          {drift.map((d) => (
            <div key={d.allocationId} className="flex flex-wrap items-center gap-2">
              {d.allocationNumber} ({d.from} – {d.to}): the result moved by <b>{fmt(d.total)}</b>. The approved allocation is kept as it was.
              {access.calculate && <Button size="sm" variant="outline" onClick={async () => {
                try { const r = await createCorrection(d.allocationId); toast({ title: "Correction calculated", description: "Review and approve it below." }); refresh(); setOpen(await getAllocation(r.allocationId)) }
                catch (e) { toast({ title: "Could not calculate", description: errText(e), variant: "destructive" }) }
              }}>Calculate correction</Button>}
            </div>
          ))}
        </div>
      )}
      <div className="rounded border bg-white overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Number</TableHead><TableHead>Kind</TableHead><TableHead>Scope</TableHead><TableHead>Period</TableHead>
              <TableHead className="text-right">Result</TableHead><TableHead className="text-right">Retained</TableHead>
              <TableHead className="text-right">To partners</TableHead><TableHead>Status</TableHead><TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-slate-500 py-6">No allocations yet. Use “Calculate allocation” once an agreement is approved.</TableCell></TableRow>}
            {rows.map((a) => (
              <TableRow key={a.allocationId} className="cursor-pointer hover:bg-slate-50" onClick={async () => setOpen(await getAllocation(a.allocationId))}>
                <TableCell>{a.allocationNumber}</TableCell>
                <TableCell>{a.kind === "Period" ? "Period" : a.kind === "Adjustment" ? `Correction of ${a.adjustsNumber}` : "Retained released"}</TableCell>
                <TableCell>{a.scope === "Company" ? "Whole company" : a.projectLabel}</TableCell>
                <TableCell className="whitespace-nowrap">{a.from} – {a.to}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(a.recognised)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(a.retained)}</TableCell>
                <TableCell className={`text-right tabular-nums ${a.scopeAmount < 0 ? "text-rose-700" : ""}`}>{fmt(a.scopeAmount)}</TableCell>
                <TableCell><StatusBadge status={a.status} /></TableCell>
                <TableCell className="text-right text-xs text-slate-500">Open</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <AllocationWizard open={wizard} onOpenChange={setWizard} pageScope={scope} onSaved={async (id) => { refresh(); setOpen(await getAllocation(id)) }} />
      <ReleaseDialog open={release} onOpenChange={setRelease} onSaved={async (id) => { refresh(); setOpen(await getAllocation(id)) }} />
      <AllocationDetail allocation={open} onOpenChange={(o) => !o && setOpen(null)} onChanged={async () => { refresh(); if (open) setOpen(await getAllocation(open.allocationId).catch(() => null)) }} />
      <ReconciliationDialog open={recon} onOpenChange={setRecon} />
    </div>
  )
}

/**
 * 586: under Automatic sharing the allocation workflow is hidden; approved runs
 * from a Formal period stay readable here (History tab). Corrections and
 * reversals of those historical runs remain available from their detail.
 */
export function HistoricalAllocations({ scope }: { scope: string }) {
  const fmt = useFmt()
  const [rows, setRows] = useState<Allocation[]>([])
  const [open, setOpen] = useState<Allocation | null>(null)
  useEffect(() => { listAllocations(scope).then((a) => setRows(a.filter((x) => x.status === "Approved"))).catch(() => setRows([])) }, [scope])
  if (rows.length === 0) return null
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Historical approved allocations</CardTitle>
        <p className="text-xs text-slate-500">Approved while Formal profit allocation was on. Automatic sharing is on now, so no new allocations are made; these records are kept unchanged, and profit already paid never becomes eligible again.</p>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Kind</TableHead><TableHead>Scope</TableHead><TableHead>Period</TableHead><TableHead className="text-right">Result</TableHead><TableHead className="text-right">To partners</TableHead></TableRow></TableHeader>
          <TableBody>{rows.map((a) => (
            <TableRow key={a.allocationId} className="cursor-pointer hover:bg-slate-50" onClick={async () => setOpen(await getAllocation(a.allocationId))}>
              <TableCell>{a.allocationNumber}</TableCell>
              <TableCell>{a.kind === "Period" ? "Period" : a.kind === "Adjustment" ? `Correction of ${a.adjustsNumber}` : "Retained released"}</TableCell>
              <TableCell>{a.scope === "Company" ? "All projects + general" : a.projectLabel}</TableCell>
              <TableCell className="whitespace-nowrap">{a.from} – {a.to}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(a.recognised)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(a.scopeAmount)}</TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
      </CardContent>
      <AllocationDetail allocation={open} onOpenChange={(o) => !o && setOpen(null)} onChanged={async () => { if (open) setOpen(await getAllocation(open.allocationId).catch(() => null)) }} />
    </Card>
  )
}

function AllocationWizard({ open, onOpenChange, onSaved, pageScope }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: (id: number) => void; pageScope?: string }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const { projectsEnabled } = usePartnershipsEnabled()
  const [scope, setScope] = useState<"Company" | "Project">("Company")
  const [project, setProject] = useState<number | null>(null)
  const [period, setPeriod] = useState("year")
  const [from, setFrom] = useState(yearStartIso())
  const [to, setTo] = useState(todayIso())
  const [retained, setRetained] = useState("")
  const [notes, setNotes] = useState("")
  const [calc, setCalc] = useState<AllocationCalc | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRequestKey([open])
  // 586: the page's project filter carries into the dialog (the dialog's own choice wins after that)
  useEffect(() => {
    if (!open) return
    setCalc(null); setRetained(""); setNotes("")
    if (pageScope && /^\d+$/.test(pageScope)) { setScope("Project"); setProject(Number(pageScope)) }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const setPreset = (p: string) => {
    setPeriod(p)
    // The company's calendar (its time zone), not the browser's.
    const t = companyToday(), y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7)) - 1
    const iso = (x: Date) => x.toISOString().slice(0, 10)
    if (p === "month") { setFrom(iso(new Date(Date.UTC(y, m - 1, 1)))); setTo(iso(new Date(Date.UTC(y, m, 0)))) }
    if (p === "quarter") { const q = Math.floor(m / 3) - 1; const qs = q < 0 ? new Date(Date.UTC(y - 1, 9, 1)) : new Date(Date.UTC(y, q * 3, 1)); setFrom(iso(qs)); setTo(iso(new Date(Date.UTC(qs.getUTCFullYear(), qs.getUTCMonth() + 3, 0)))) }
    if (p === "year") { setFrom(`${y}-01-01`); setTo(todayIso()) }
    if (p === "lastyear") { setFrom(`${y - 1}-01-01`); setTo(`${y - 1}-12-31`) }
  }
  const input = { scope, projectId: scope === "Project" ? project : null, from, to, retained: Number(retained) || 0, notes, requestKey: key }
  const preview = async () => {
    setBusy(true)
    try { setCalc(await previewAllocation(input)) } catch (e) { setCalc(null); toast({ title: "Could not calculate", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  const save = async () => {
    setBusy(true)
    try { const r = await createAllocation(input); toast({ title: "Saved for approval", description: "Nothing is in any partner account until it is approved." }); onOpenChange(false); onSaved(r.allocationId) }
    catch (e) { toast({ title: "Could not save", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Calculate a profit allocation</DialogTitle>
          <DialogDescription>The result comes from the existing P&amp;L (split by project the same way as the project P&amp;L). Each scope is netted on its own and shared by its own agreement; a chosen contract uses only that contract's result, never the company's. Days already shared are left out automatically. An allocation moves no money.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Share the profit of</Label>
            <Select value={scope} onValueChange={(v) => { setScope(v as any); setCalc(null) }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="Company">All projects and general activities (each scope on its own)</SelectItem>{projectsEnabled && <SelectItem value="Project">One project / contract (its own P&amp;L only)</SelectItem>}</SelectContent>
            </Select>
          </div>
          {scope === "Project" && <div className="space-y-1 sm:col-span-3"><Label className="text-xs">Project</Label><ProjectPicker value={project} onChange={(v) => { setProject(v); setCalc(null) }} includeClosed /></div>}
          <div className="space-y-1">
            <Label className="text-xs">Period</Label>
            <Select value={period} onValueChange={(v) => { setPreset(v); setCalc(null) }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="month">Last month</SelectItem><SelectItem value="quarter">Last quarter</SelectItem>
                <SelectItem value="year">This year to date</SelectItem><SelectItem value="lastyear">Last financial year</SelectItem>
                <SelectItem value="custom">Custom / project dates</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPeriod("custom"); setCalc(null) }} /></div>
          <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPeriod("custom"); setCalc(null) }} /></div>
          <div className="space-y-1"><Label className="text-xs">Keep in the company (retained)</Label><NumberInput value={retained} onChange={(e) => { setRetained(e.target.value); setCalc(null) }} /></div>
        </div>
        <Button variant="outline" onClick={preview} disabled={busy || (scope === "Project" && !project)}>{busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <RefreshCcw className="h-4 w-4 mr-1" />}Preview</Button>
        {calc && <CalcView calc={calc} />}
        <div className="space-y-1"><Label className="text-xs">Notes</Label><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={save} disabled={busy || !calc || calc.groups.length === 0}>Save for approval</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The full working of an allocation: result lines, groups (slice × agreement), partner totals. */
export function CalcView({ calc }: { calc: AllocationCalc }) {
  const fmt = useFmt()
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Kpi label="Unshared result" value={fmt(calc.recognised)} tone={calc.recognised < 0 ? "bad" : "good"} hint="Profit (or loss) of the days in this period not yet shared." />
        <Kpi label="Already shared" value={fmt(calc.alreadyAllocated)} tone="muted" hint="Days in this period already covered by earlier approved allocations. Left out so nothing is shared twice." />
        <Kpi label="Retained" value={fmt(calc.retained)} hint="Kept in the company; can be released to partners later." />
        <Kpi label="To partners" value={fmt(calc.allocated)} />
      </div>
      {calc.warnings.length > 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 p-2 text-xs space-y-1">
          {calc.warnings.map((w) => <div key={w.code} className="flex gap-1"><AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />{w.message}</div>)}
        </div>
      )}
      {calc.breakdown.length > 0 && (
        <details className="rounded border bg-white p-2 text-sm">
          <summary className="cursor-pointer text-slate-700">How the result is made up</summary>
          <Table>
            <TableBody>{calc.breakdown.map((b, i) => (
              <TableRow key={i} className={b.counted ? "" : "text-slate-400 line-through"}>
                <TableCell className="capitalize">{b.section}</TableCell><TableCell>{b.line}{b.counted ? "" : " (not counted)"}</TableCell>
                <TableCell className="text-right tabular-nums">{b.section === "revenue" ? "" : "−"}{fmt(b.amount)}</TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        </details>
      )}
      {calc.groups.map((g, i) => (
        <div key={i} className="rounded border bg-white">
          <div className="flex flex-wrap justify-between gap-2 border-b px-3 py-2 text-sm">
            <span className="font-medium">{g.projectLabel}</span>
            <span className="text-slate-600">{g.agreementNumber} · {g.from} – {g.to} · {g.basis === "Profit" ? "profit shares" : "loss shares"}</span>
            <span className="tabular-nums">Result {fmt(g.result)}{g.retained ? ` · retained ${fmt(g.retained)}` : ""}</span>
          </div>
          <Table>
            <TableBody>{g.lines.map((l) => (
              <TableRow key={l.partnerId}><TableCell>{l.partnerName}</TableCell>
                <TableCell className="text-right tabular-nums text-slate-600">{(l.share * 100).toFixed(2)}%</TableCell>
                <TableCell className={`text-right tabular-nums ${l.amount < 0 ? "text-rose-700" : ""}`}>{fmt(l.amount)}</TableCell></TableRow>
            ))}</TableBody>
          </Table>
        </div>
      ))}
      {calc.partners.length > 1 && (
        <Table>
          <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead className="text-right">Profit</TableHead><TableHead className="text-right">Loss</TableHead><TableHead className="text-right">Net</TableHead></TableRow></TableHeader>
          <TableBody>{calc.partners.map((p) => (
            <TableRow key={p.partnerId}><TableCell>{p.partnerName}</TableCell><TableCell className="text-right tabular-nums">{fmt(p.profit)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(p.loss)}</TableCell><TableCell className="text-right tabular-nums font-medium">{fmt(p.net)}</TableCell></TableRow>
          ))}</TableBody>
          <TableFooter><TableRow><TableCell>Total</TableCell><TableCell /><TableCell /><TableCell className="text-right tabular-nums">{fmt(calc.partners.reduce((s, p) => s + p.net, 0))}</TableCell></TableRow></TableFooter>
        </Table>
      )}
    </div>
  )
}

function AllocationDetail({ allocation: a, onOpenChange, onChanged }: { allocation: Allocation | null; onOpenChange: (o: boolean) => void; onChanged: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [reason, setReason] = useState<ReasonState>(null)
  const [busy, setBusy] = useState(false)
  const [impact, setImpact] = useState<{ type: string; id: number } | null>(null)
  if (!a) return null
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    try { await fn(); toast({ title: ok }); onChanged() } catch (e) { toast({ title: "Could not complete", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  return (
    <Dialog open={!!a} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{a.allocationNumber} <StatusBadge status={a.status} /></DialogTitle>
          <DialogDescription>
            {a.scope === "Company" ? "Whole company" : a.projectLabel} · {a.from} – {a.to}
            {a.approvedBy && ` · approved by ${a.approvedBy}`}{a.reversalReason && ` · ${a.reversalReason}`}
          </DialogDescription>
        </DialogHeader>
        {a.calc && <CalcView calc={a.calc} />}
        {a.drift && a.drift.total !== 0 && <p className="text-sm text-amber-800">Since approval the result of these days moved by {fmt(a.drift.total)}. Use “Calculate correction” on the Profit Allocations tab.</p>}
        {a.reversalCheck && (a.reversalCheck.distributions.length > 0 || a.reversalCheck.corrections.length > 0) && (
          <p className="text-xs text-slate-600">Linked: {[...a.reversalCheck.corrections, ...a.reversalCheck.distributions].join(", ")} — paid distributions are never taken back automatically.</p>
        )}
        <DialogFooter className="flex-wrap gap-2">
          <Button variant="outline" onClick={() => setImpact({ type: "Allocation", id: a.allocationId })}><Eye className="h-4 w-4 mr-1" />Impact</Button>
          {a.status === "Draft" && access.calculate && a.kind === "Period" && <Button variant="outline" disabled={busy} onClick={() => act(() => recalculateAllocation(a.allocationId), "Recalculated")}>Recalculate</Button>}
          {a.status === "Draft" && <Button variant="outline" disabled={busy} onClick={() => setReason({ title: "Cancel this draft allocation?", confirm: "Cancel", run: async (r) => { await cancelAllocation(a.allocationId, r); onChanged() } })}>Cancel draft</Button>}
          {a.status === "Approved" && access.reverseAllocations && <Button variant="outline" className="text-rose-700" disabled={busy} onClick={() => setReason({
            title: `Reverse ${a.allocationNumber}?`, destructive: true, confirm: "Reverse",
            description: "The partner entitlements are removed and the days become unshared again. Refused if profit from it has been paid out.",
            run: async (r) => { await reverseAllocation(a.allocationId, r); toast({ title: "Reversed" }); onChanged() },
          })}>Reverse</Button>}
          {a.status === "Draft" && access.approveAllocations && <Button disabled={busy} onClick={() => act(() => approveAllocation(a.allocationId, a.hash), "Approved — partner accounts updated")}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Approve</Button>}
        </DialogFooter>
        <ReasonDialog state={reason} onOpenChange={(o) => !o && setReason(null)} />
        <ImpactDialog source={impact} onOpenChange={(o) => !o && setImpact(null)} />
      </DialogContent>
    </Dialog>
  )
}

function ReleaseDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: (id: number) => void }) {
  const { toast } = useToast()
  const { projectsEnabled } = usePartnershipsEnabled()
  const [scope, setScope] = useState<"Company" | "Project">("Company")
  const [project, setProject] = useState<number | null>(null)
  const [amount, setAmount] = useState("")
  const [date, setDate] = useState(todayIso())
  const save = async () => {
    try { const r = await createRelease({ scope, projectId: project, amount: Number(amount), date }); onOpenChange(false); onSaved(r.allocationId) }
    catch (e) { toast({ title: "Could not calculate", description: errText(e), variant: "destructive" }) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Release retained profit</DialogTitle><DialogDescription>Shares profit kept earlier, under the agreement in force on the date. It is saved for approval like any allocation.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          {projectsEnabled && (
            <Select value={scope} onValueChange={(v) => setScope(v as any)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="Company">Company retained profit</SelectItem><SelectItem value="Project">One project's retained profit</SelectItem></SelectContent>
            </Select>
          )}
          {scope === "Project" && <ProjectPicker value={project} onChange={setProject} includeClosed />}
          <div className="space-y-1"><Label className="text-xs">Amount</Label><NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
          <div className="space-y-1"><Label className="text-xs">Date</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button><Button onClick={save} disabled={!Number(amount)}>Calculate</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ReconciliationView({ from, to }: { from: string; to: string }) {
  const fmt = useFmt()
  const [r, setR] = useState<Reconciliation | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setR(null); setErr(null); getReconciliation(from, to).then(setR).catch((e) => setErr(errText(e))) }, [from, to])
  if (err) return <p className="text-sm text-rose-700">{err}</p>
  if (!r) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
  const t = r.totals
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Kpi label="Company result" value={fmt(t.result)} sub={`Projects ${fmt(t.projectResult)} · General ${fmt(t.generalResult)}`} />
        <Kpi label="Shared in project runs" value={fmt(t.sharedInProjectRuns)} />
        <Kpi label="Shared in company runs" value={fmt(t.sharedInCompanyRuns)} />
        <Kpi label="Shared automatically" value={fmt(t.unshared)} tone="muted" hint="Profit not in an approved run is shared to partners automatically by the agreement ratios." />
        <Kpi label="Allocated to partners" value={fmt(t.allocatedToPartners)} />
        <Kpi label="Retained" value={fmt(t.retained)} sub={`Released ${fmt(t.released)} · available ${fmt(t.retainedAvailable)}`} />
      </div>
      <Table>
        <TableHeader><TableRow><TableHead>Slice</TableHead><TableHead className="text-right">Result</TableHead><TableHead className="text-right">Project runs</TableHead><TableHead className="text-right">Company runs</TableHead><TableHead className="text-right">Shared automatically</TableHead><TableHead className="text-right">To partners</TableHead><TableHead className="text-right">Retained</TableHead></TableRow></TableHeader>
        <TableBody>{r.rows.map((x, i) => (
          <TableRow key={i}><TableCell>{x.label}</TableCell><TableCell className="text-right tabular-nums">{fmt(x.result)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmt(x.sharedInProjectRuns)}</TableCell><TableCell className="text-right tabular-nums">{fmt(x.sharedInCompanyRuns)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmt(x.unshared)}</TableCell><TableCell className="text-right tabular-nums">{fmt(x.allocatedToPartners)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmt(x.retained)}</TableCell></TableRow>
        ))}</TableBody>
      </Table>
      <p className="text-xs text-slate-500">Result = shared in project runs + shared in company runs + shared automatically. To partners + retained = what was shared (corrections included).</p>
    </div>
  )
}

function ReconciliationDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [from, setFrom] = useState(yearStartIso())
  const [to, setTo] = useState(todayIso())
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Profit allocation reconciliation</DialogTitle><DialogDescription>Company profit against what was shared in project and company runs, retained, or is still unshared.</DialogDescription></DialogHeader>
        <div className="flex gap-2"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></div>
        {open && <ReconciliationView from={from} to={to} />}
      </DialogContent>
    </Dialog>
  )
}

// ============================================================ distributions

export function DistributionsTab({ scope, partners, onChanged }: { scope: string; partners: Partner[]; onChanged: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [rows, setRows] = useState<Distribution[]>([])
  const [create, setCreate] = useState(false)
  const [open, setOpen] = useState<Distribution | null>(null)
  // 567: distributions are checked company-wide against each partner's ELIGIBLE profit
  const [sharing, setSharing] = useState<PartnerSharing | null>(null)
  const load = () => {
    listDistributions(scope).then(setRows).catch((e) => toast({ title: "Could not load distributions", description: errText(e), variant: "destructive" }))
    getPartnerSharing({ project: "all" }).then(setSharing).catch(() => setSharing(null))
  }
  useEffect(() => { load() }, [scope]) // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => { load(); onChanged() }
  const formal = sharing?.mode === "FORMAL"
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <p className="text-sm text-slate-600 max-w-2xl">
          {formal
            ? "Formal profit allocation is on: only APPROVED profit can be distributed. Allocate profit first, then pay it here."
            : "Automatic profit sharing is on: partners can be paid their share of the profit as the P&L earns it — no allocation run is needed."}
          {" "}Approving declares a distribution; paying moves the cash — once per partner. To pay ahead of profit, record a Drawing (advance) on Withdrawals.
        </p>
        {access.prepareDistributions && <Button onClick={() => setCreate(true)}><Plus className="h-4 w-4 mr-1" />Prepare distribution</Button>}
      </div>
      {/* 580: per scope (General / each project); the company-wide table stays below for reference */}
      <RecoveryPanel scope={scope} partners={partners} onChanged={refresh} title="What can be paid, scope by scope" />
      {sharing && <EligibilityTable sharing={sharing} />}
      <div className="rounded border bg-white overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Pay date</TableHead><TableHead>Partners</TableHead><TableHead>From allocation</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Paid</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-slate-500 py-6">No distributions yet.</TableCell></TableRow>}
            {rows.map((d) => (
              <TableRow key={d.distributionId} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(d)}>
                <TableCell>{d.distributionNumber}</TableCell><TableCell>{d.payDate}</TableCell>
                <TableCell className="text-xs">{d.lines.map((l) => l.partnerName).join(", ")}</TableCell>
                <TableCell>{d.allocationNumber ?? "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(d.total)}</TableCell><TableCell className="text-right tabular-nums">{fmt(d.paid)}</TableCell>
                <TableCell><StatusBadge status={d.status} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <RecoveryActivity scope={scope} partners={partners} onChanged={refresh} />
      <DistributionCreate open={create} onOpenChange={setCreate} partners={partners} sharing={sharing} pageScope={scope} onSaved={(d) => { refresh(); setOpen(d) }} />
      <DistributionDetail distribution={open} onOpenChange={(o) => !o && setOpen(null)} onChanged={async () => {
        refresh(); if (open) { const all = await listDistributions(scope).catch(() => []); setOpen(all.find((x) => x.distributionId === open.distributionId) ?? null) }
      }} />
    </div>
  )
}

/** 567: who can be paid what now (company-wide, the server's own figures). */
function EligibilityTable({ sharing }: { sharing: PartnerSharing }) {
  const fmt = useFmt()
  const formal = sharing.mode === "FORMAL"
  const rows = sharing.partners.filter((p) => p.estimated !== 0 || p.approved !== 0 || p.distributed !== 0 || p.committed !== 0)
  if (rows.length === 0) return null
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Eligible profit · {sharingModeLabel(sharing.mode)}</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto p-0">
        <Table className="text-sm">
          <TableHeader><TableRow>
            <TableHead>Partner</TableHead><TableHead className="text-right">Estimated share</TableHead>
            {formal && <TableHead className="text-right">Approved</TableHead>}
            <TableHead className="text-right">Already paid</TableHead><TableHead className="text-right">Approved, awaiting payment</TableHead>
            <TableHead className="text-right">Remaining eligible</TableHead>
          </TableRow></TableHeader>
          <TableBody>{rows.map((r) => (
            <TableRow key={r.partnerId}>
              <TableCell>{r.name}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(r.estimated)}</TableCell>
              {formal && <TableCell className="text-right tabular-nums">{fmt(r.approved)}</TableCell>}
              <TableCell className="text-right tabular-nums">{fmt(r.distributed)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(r.committed)}</TableCell>
              <TableCell className={`text-right font-semibold tabular-nums ${r.eligible < 0 ? "text-rose-700" : "text-emerald-700"}`}>{fmt(r.eligible)}</TableCell>
            </TableRow>
          ))}</TableBody>
          <TableFooter><TableRow className="font-semibold">
            <TableCell>Total</TableCell><TableCell className="text-right tabular-nums">{fmt(sharing.totals.estimated)}</TableCell>
            {formal && <TableCell className="text-right tabular-nums">{fmt(sharing.totals.approved)}</TableCell>}
            <TableCell className="text-right tabular-nums">{fmt(sharing.totals.distributed)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmt(sharing.totals.committed)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmt(sharing.totals.eligible)}</TableCell>
          </TableRow></TableFooter>
        </Table>
        {formal && sharing.totals.eligible <= 0 && (
          <div className="border-t px-4 py-2 text-xs text-indigo-900">
            Nothing approved is waiting to be paid. <Link className="underline" href="/generic-partners?tab=allocations">Approve a profit allocation</Link> to make profit distributable.
          </div>
        )}
        {sharing.totals.drift < 0 && (
          <div className="border-t px-4 py-2 text-xs text-amber-900">
            Approved allocations are {fmt(-sharing.totals.drift)} above the current P&amp;L{formal ? "; that part is held back until it is corrected on Profit Allocations." : "."}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function LiquidityBox({ l, total }: { l: Liquidity; total: number }) {
  const fmt = useFmt()
  const short = l.cash < total
  return (
    <div className={`rounded border p-2 text-xs grid grid-cols-2 md:grid-cols-4 gap-1 ${short ? "border-amber-300 bg-amber-50" : "bg-slate-50"}`}>
      <div>Cash in all accounts: <b>{fmt(l.cash)}</b></div>
      <div>Customers owe: <b>{fmt(l.receivables)}</b></div>
      <div>Owed to suppliers: <b>{fmt(l.payables)}</b></div>
      <div>Payroll not yet paid: <b>{fmt(l.payrollDue)}</b></div>
      <div>Undistributed profit: <b>{fmt(l.undistributedProfit)}</b></div>
      <div>Approved, not paid: <b>{fmt(l.approvedUnpaid)}</b></div>
      {short && <div className="col-span-2 md:col-span-4 text-amber-900 flex gap-1"><AlertTriangle className="h-3.5 w-3.5" />This payout is more than the cash the company holds. Profit is not all available as cash.</div>}
    </div>
  )
}

function DistributionCreate({ open, onOpenChange, partners, sharing, onSaved, pageScope }: { open: boolean; onOpenChange: (o: boolean) => void; partners: Partner[]; sharing: PartnerSharing | null; onSaved: (d: Distribution) => void; pageScope?: string }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const { projectsEnabled } = usePartnershipsEnabled()
  const accounts = useCashAccounts()
  const [allocs, setAllocs] = useState<Allocation[]>([])
  const [allocId, setAllocId] = useState<string>("none")
  const [project, setProject] = useState<number | null>(null)
  const [acct, setAcct] = useState("")
  const [date, setDate] = useState(todayIso())
  const [method, setMethod] = useState("BankTransfer")
  const [reference, setReference] = useState("")
  const [amounts, setAmounts] = useState<Record<number, string>>({})
  const [liq, setLiq] = useState<Liquidity | null>(null)
  const [busy, setBusy] = useState(false)
  // 580: each scope (General / a project) is checked on its own figures
  const [recovery, setRecovery] = useState<Recovery | null>(null)
  const [klass, setKlass] = useState<"Interim" | "Final">("Interim")
  // 586: the scope's own net P&L (and the company capacity) for the breakdown
  const [summary, setSummary] = useState<ScopeSummary | null>(null)
  const [showWork, setShowWork] = useState(false)
  const key = useRequestKey([open])
  useEffect(() => {
    if (!open) return
    // the page's project filter carries in; "all" / "general" start on General activities
    setAmounts({}); setAllocId("none"); setProject(pageScope && /^\d+$/.test(pageScope) ? Number(pageScope) : null); setReference(""); setKlass("Interim")
    getRecovery({ project: "all" }).then(setRecovery).catch(() => setRecovery(null))
    getScopeSummary().then(setSummary).catch(() => setSummary(null))
    listAllocations("all").then((a) => setAllocs(a.filter((x) => x.status === "Approved"))).catch(() => setAllocs([]))
    getLiquidity().then(setLiq).catch(() => setLiq(null))
  }, [open])
  useEffect(() => { if (open && !acct && accounts[0]) setAcct(String(accounts[0].genericCashAccountId)) }, [open, accounts, acct])
  const alloc = allocs.find((a) => String(a.allocationId) === allocId)
  const fillFromAllocation = () => {
    if (!alloc) return
    const next: Record<number, string> = {}
    for (const p of alloc.partners) if (p.amount > 0) next[p.partnerId] = String(Math.max(Math.min(p.amount, eligibleOf(p.partnerId)), 0))
    setAmounts(next)
    if (alloc.scope === "Project") setProject(alloc.projectId ?? null)
  }
  const lines = Object.entries(amounts).map(([pid, a]) => ({ partnerId: Number(pid), amount: Number(a) || 0 })).filter((l) => l.amount > 0)
  const total = lines.reduce((s, l) => s + l.amount, 0)
  // the run's own scope: the chosen project, or General when none is chosen
  const scopeRow = (pid: number) => recovery?.rows.find((x) => x.partnerId === pid && (x.projectId ?? null) === project)
  const eligibleOf = (pid: number) => recovery ? (scopeRow(pid)?.eligible ?? 0) : (sharing?.partners.find((x) => x.partnerId === pid)?.eligible ?? 0)
  const scopeReviewed = recovery?.rows.some((x) => (x.projectId ?? null) === project && x.reviewed) ?? false
  const overAny = lines.some((l) => l.amount > Math.max(eligibleOf(l.partnerId), 0) + 0.004)
  const consolidated = recovery?.policy.basis === "CONSOLIDATED"
  const companyCap = recovery?.companyCapacity ?? summary?.company.companyCapacity ?? null
  // 586: under Consolidated one company-wide capacity is shared by every partner in the run
  const overCompany = consolidated && companyCap != null && total > companyCap + 0.004
  const scopeSum = summary?.scopes.find((x) => (x.projectId ?? null) === project)
  const scopeName = scopeSum?.label ?? (project == null ? "General company activities" : `Project ${project}`)
  const account = accounts.find((a) => String(a.genericCashAccountId) === acct)
  const cashShort = !!account && account.currentBalance != null && account.currentBalance < total
  const save = async () => {
    setBusy(true)
    try {
      const r = await createDistribution({ allocationId: alloc?.allocationId ?? null, projectId: project, payDate: date, cashAccountId: Number(acct), paymentMethod: method, reference, requestKey: key, lines })
      if (klass === "Final") await setDistributionClass(r.distributionId, "Final")
      const all = await listDistributions("all")
      toast({ title: "Distribution prepared", description: "Approve it to declare it; pay it to move the money." })
      onOpenChange(false); const d = all.find((x) => x.distributionId === r.distributionId); if (d) onSaved(d)
    } catch (e) { toast({ title: "Could not save", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  const active = partners.filter((p) => p.status !== "Exited" || eligibleOf(p.partnerId) > 0)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Prepare a profit distribution</DialogTitle><DialogDescription>Pay some or all of each partner's eligible profit ({sharingModeLabel(sharing?.mode)}). Each partner's payment becomes one Owner Money record.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">From an approved allocation (optional)</Label>
            <div className="flex gap-2">
              <Select value={allocId} onValueChange={setAllocId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not linked to one allocation</SelectItem>
                  {allocs.map((a) => <SelectItem key={a.allocationId} value={String(a.allocationId)}>{a.allocationNumber} · {a.scope === "Company" ? "Company" : a.projectLabel} · {a.from} – {a.to}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button variant="outline" disabled={!alloc} onClick={fillFromAllocation}>Fill</Button>
            </div>
          </div>
          <div className="space-y-1"><Label className="text-xs">Pay date</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="space-y-1">
            <Label className="text-xs">Pay from</Label>
            <Select value={acct} onValueChange={setAcct}>
              <SelectTrigger><SelectValue placeholder="Cash account" /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}{a.currentBalance != null ? ` · ${fmt(a.currentBalance)}` : ""}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Method</Label>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{["Cash", "BankTransfer", "MoMo", "Cheque", "Other"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label className="text-xs">Reference</Label><Input value={reference} onChange={(e) => setReference(e.target.value)} /></div>
          {projectsEnabled && <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Project the payment belongs to (none = General company activities)</Label><ProjectPicker value={project} onChange={setProject} includeClosed /></div>}
          <div className="space-y-1">
            <Label className="text-xs">Distribution type</Label>
            <Select value={klass} onValueChange={(v) => setKlass(v as "Interim" | "Final")}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Interim">Interim — profit so far</SelectItem>
                <SelectItem value="Final">Final — after the financial review</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        {klass === "Final" && !scopeReviewed && (
          <div className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
            A Final distribution needs the scope's financial review first. Review it from the project's Partners tab (or Distributions → Review General activities), then approve this run.
          </div>
        )}
        <div className="rounded border bg-slate-50 p-2 text-xs text-slate-700 space-y-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>Scope: <b>{scopeName}</b></span>
            {scopeSum && <span>Scope net P&amp;L <b className={scopeSum.netPnl < 0 ? "text-rose-700" : ""}>{fmt(scopeSum.netPnl)}</b></span>}
            {summary && <span>Company net P&amp;L <b className={summary.company.netPnl < 0 ? "text-rose-700" : ""}>{fmt(summary.company.netPnl)}</b></span>}
            <span>Basis: <b>{consolidated ? "Consolidated" : "Independent"}</b></span>
            {consolidated && companyCap != null && <span>Company capacity (shared by all partners) <b>{fmt(companyCap)}</b></span>}
            <button className="ml-auto text-sky-700 hover:underline" onClick={() => setShowWork((v) => !v)}>{showWork ? "Hide" : "Show"} the working</button>
          </div>
          {!consolidated && summary && summary.company.netPnl < 0 && (scopeSum?.netPnl ?? 0) > 0 && (
            <div>The company as a whole is at a loss, but under the Independent basis this scope's own profit can still be distributed.</div>
          )}
        </div>
        {showWork && (
          <div className="overflow-x-auto rounded border bg-white">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Partner</TableHead><TableHead className="text-right">Share of scope P&amp;L</TableHead>
                {sharing?.mode === "FORMAL" && <TableHead className="text-right">Approved</TableHead>}
                <TableHead className="text-right">Already distributed</TableHead><TableHead className="text-right">Retained</TableHead>
                <TableHead className="text-right">Committed</TableHead><TableHead className="text-right">Reserve / obligations</TableHead>
                <TableHead className="text-right">Scope eligible</TableHead>
                {consolidated && <TableHead className="text-right">Company limit</TableHead>}
                <TableHead className="text-right">Final eligible</TableHead>
              </TableRow></TableHeader>
              <TableBody>{active.map((p) => {
                const sr = scopeRow(p.partnerId)
                if (!sr) return <TableRow key={p.partnerId}><TableCell>{p.name}</TableCell><TableCell colSpan={9} className="text-slate-500">Not in an agreement for this scope.</TableCell></TableRow>
                return (
                  <TableRow key={p.partnerId}>
                    <TableCell>{p.name}</TableCell>
                    <TableCell className={`text-right tabular-nums ${sr.calculated < 0 ? "text-rose-700" : ""}`}>{fmt(sr.calculated)}</TableCell>
                    {sharing?.mode === "FORMAL" && <TableCell className="text-right tabular-nums">{fmt(sr.approved)}</TableCell>}
                    <TableCell className="text-right tabular-nums">{fmt(sr.netDistributed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(sr.retained)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(sr.committed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(sr.reserveShortfall + sr.obligation)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(sr.localEligible)}</TableCell>
                    {consolidated && <TableCell className="text-right tabular-nums">{companyCap != null ? fmt(Math.min(sr.capacity, companyCap)) : fmt(sr.capacity)}</TableCell>}
                    <TableCell className="text-right tabular-nums font-medium">{fmt(sr.eligible)}</TableCell>
                  </TableRow>
                )
              })}</TableBody>
            </Table>
            <p className="p-2 text-[11px] text-slate-500">
              Share of scope P&amp;L = this scope's net result to date × the agreement's profit (or loss) percentage. Final eligible = the smallest of the scope eligible{consolidated ? ", the partner's company-wide position and the company capacity (shared)" : ""}.
            </p>
          </div>
        )}
        <Table>
          <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead className="text-right">Eligible in this scope</TableHead><TableHead className="w-40">Pay now</TableHead></TableRow></TableHeader>
          <TableBody>{active.map((p) => {
            const el = eligibleOf(p.partnerId)
            const sr = scopeRow(p.partnerId)
            const v = Number(amounts[p.partnerId] || 0), over = v > Math.max(el, 0) + 0.004
            return (
              <TableRow key={p.partnerId}>
                <TableCell>{p.name}{sr?.restriction && <div className="text-[11px] text-amber-700">{RESTRICTION_TEXT[sr.restriction] ?? sr.restriction}{sr.overdistributed > 0 ? ` · ${fmt(sr.overdistributed)} overdistributed` : ""}</div>}</TableCell>
                <TableCell className={`text-right tabular-nums ${el < 0 ? "text-rose-700" : ""}`}>{fmt(el)}</TableCell>
                <TableCell>
                  <Input inputMode="decimal" value={amounts[p.partnerId] ?? ""} onChange={(e) => setAmounts((a) => ({ ...a, [p.partnerId]: e.target.value }))} className={over ? "border-rose-400" : ""} />
                  {over && <div className="text-[11px] text-rose-700">Above eligible profit — it cannot be distributed. Pay the rest as a Drawing (advance).</div>}
                </TableCell>
              </TableRow>
            )
          })}</TableBody>
          <TableFooter><TableRow><TableCell>Total</TableCell><TableCell /><TableCell className="tabular-nums">{fmt(total)}</TableCell></TableRow></TableFooter>
        </Table>
        {account && total > 0 && (
          <div className={`rounded border p-2 text-xs ${cashShort ? "border-amber-300 bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-700"}`}>
            {account.accountName} holds <b>{fmt(account.currentBalance ?? 0)}</b>; this payout is <b>{fmt(total)}</b>.
            {cashShort && (account.allowNegativeBalance ? " The account will go below zero (allowed for this account)." : " Paying will be refused unless more cash is put in this account first.")}
            {" "}Eligible profit is not cash.
          </div>
        )}
        {sharing?.mode === "FORMAL" && (sharing.totals.eligible ?? 0) <= 0 && (
          <div className="rounded border border-indigo-200 bg-indigo-50 p-2 text-xs text-indigo-900">
            No approved profit is waiting to be paid. <Link className="underline" href="/generic-partners?tab=allocations">Approve a profit allocation</Link> first.
          </div>
        )}
        {overCompany && (
          <div className="rounded border border-rose-300 bg-rose-50 p-2 text-xs text-rose-900">
            This run pays {fmt(total)}, but the company as a whole can distribute only {fmt(companyCap ?? 0)} more, shared by all partners (Consolidated basis). Reduce the amounts.
          </div>
        )}
        {liq && <LiquidityBox l={liq} total={total} />}
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button><Button onClick={save} disabled={busy || total <= 0 || !acct || overAny || overCompany}>Save draft</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DistributionDetail({ distribution: d, onOpenChange, onChanged }: { distribution: Distribution | null; onOpenChange: (o: boolean) => void; onChanged: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [check, setCheck] = useState<DistributionCheck | null>(null)
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [payNow, setPayNow] = useState(true)
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState<ReasonState>(null)
  const [impact, setImpact] = useState<{ type: string; id: number } | null>(null)
  useEffect(() => { setCheck(null); setReasons({}); if (d && d.status !== "Cancelled" && d.status !== "Paid") getDistributionCheck(d.distributionId).then(setCheck).catch(() => {}) }, [d])
  if (!d) return null
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    try { await fn(); toast({ title: ok }); onChanged() } catch (e) { toast({ title: "Could not complete", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  const over = (check?.lines ?? []).filter((l) => l.excess > 0)
  return (
    <Dialog open={!!d} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{d.distributionNumber} <StatusBadge status={d.status} /></DialogTitle>
          <DialogDescription>Pay date {d.payDate} · from {d.cashAccount}{d.allocationNumber ? ` · allocation ${d.allocationNumber}` : ""}{d.projectLabel ? ` · ${d.projectLabel}` : ""}</DialogDescription>
        </DialogHeader>
        <Table>
          <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>{d.lines.map((l) => (
            <TableRow key={l.lineId}>
              <TableCell>{l.partnerName}{l.excessReason && <div className="text-[11px] text-amber-700">Paid ahead: {l.excessReason}</div>}
                {check?.lines.find((c) => c.lineId === l.lineId)?.eligible != null && d.status === "Draft" && (
                  <div className="text-[11px] text-slate-500">Eligible now {fmt(check!.lines.find((c) => c.lineId === l.lineId)!.eligible!)}</div>
                )}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(l.amount)}</TableCell>
              <TableCell><StatusBadge status={l.status} /></TableCell>
              <TableCell className="text-right">{l.ownerEntryId && <Button variant="ghost" size="sm" onClick={() => setImpact({ type: "OwnerEntry", id: l.ownerEntryId! })}><Eye className="h-4 w-4" /></Button>}</TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
        {check && <LiquidityBox l={check.liquidity} total={check.total ?? 0} />}
        {d.status === "Draft" && over.length > 0 && (
          <div className="space-y-1 rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-900">
            {over.map((l) => (
              <div key={l.partnerId}>{l.partnerName}: {fmt(l.excess)} more than the profit eligible for distribution ({fmt(l.eligible ?? 0)}).</div>
            ))}
            <div>
              {over[0]?.mode === "FORMAL"
                ? <>Approve a <Link className="underline" href="/generic-partners?tab=allocations">profit allocation</Link> first, lower the amounts, or pay ahead as a Drawing (advance) on Withdrawals.</>
                : "Lower the amounts, or pay ahead as a Drawing (advance) on Withdrawals."}
            </div>
          </div>
        )}
        <DialogFooter className="flex-wrap gap-2">
          {(d.status === "Draft" || d.status === "Approved" || d.status === "PartPaid") && access.voidDistributions && (
            <Button variant="outline" disabled={busy} onClick={() => setReason({ title: "Cancel the unpaid part?", confirm: "Cancel unpaid", description: "Payments already made are kept; reverse them on Withdrawals if needed.", run: async (r) => { await voidDistribution(d.distributionId, r); onChanged() } })}>Cancel unpaid</Button>
          )}
          {d.status === "Draft" && access.approveDistributions && (
            <>
              <label className="flex items-center gap-2 text-sm"><Switch checked={payNow} onCheckedChange={setPayNow} />Pay now</label>
              <Button disabled={busy || over.length > 0}
                onClick={() => run(() => approveDistribution(d.distributionId, { excessReasons: reasons, payNow }), payNow ? "Approved and paid" : "Approved — awaiting payment")}>
                {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}{payNow ? "Approve & pay" : "Approve"}
              </Button>
            </>
          )}
          {(d.status === "Approved" || d.status === "PartPaid") && access.approveDistributions && (
            <Button disabled={busy} onClick={() => run(() => payDistribution(d.distributionId), "Paid")}>Pay all unpaid</Button>
          )}
        </DialogFooter>
        <ReasonDialog state={reason} onOpenChange={(o) => !o && setReason(null)} />
        <ImpactDialog source={impact} onOpenChange={(o) => !o && setImpact(null)} />
      </DialogContent>
    </Dialog>
  )
}

// ============================================================ loans

export function LoansTab({ partners, partnerId, onChanged }: { partners: Partner[]; partnerId?: number; onChanged: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [data, setData] = useState<PartnerLoans | null>(null)
  const [create, setCreate] = useState(false)
  const [repay, setRepay] = useState<PartnerLoans["toPartners"][number] | null>(null)
  const [reason, setReason] = useState<ReasonState>(null)
  const load = () => listPartnerLoans(partnerId).then(setData).catch((e) => toast({ title: "Could not load loans", description: errText(e), variant: "destructive" }))
  useEffect(() => { load() }, [partnerId]) // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => { load(); onChanged() }
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">Loans are never capital: they don't change ownership or profit shares, and loan money is not revenue. Repaying principal is not an expense.</p>
      <Card>
        <CardHeader className="pb-2 flex-row items-center justify-between">
          <CardTitle className="text-base">Borrowed from partners</CardTitle>
          <Button asChild variant="outline" size="sm"><Link href="/generic-loans">Record on Loans (Financing)</Link></Button>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Loan</TableHead><TableHead>Partner</TableHead><TableHead>Date</TableHead><TableHead className="text-right">Principal</TableHead><TableHead className="text-right">Interest paid</TableHead><TableHead className="text-right">Outstanding</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {(data?.fromPartners ?? []).length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-slate-500 py-4">None. On Loans (Financing), choose the partner as the lender.</TableCell></TableRow>}
              {(data?.fromPartners ?? []).map((l) => (
                <TableRow key={l.loanId}><TableCell>{l.loanNumber ?? `#${l.loanId}`}</TableCell><TableCell>{l.partnerName}</TableCell><TableCell>{l.loanDate?.slice(0, 10)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(l.principal)}</TableCell><TableCell className="text-right tabular-nums">{fmt(l.interestPaid)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(l.outstanding)}</TableCell><TableCell><StatusBadge status={l.status} /></TableCell></TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2 flex-row items-center justify-between">
          <CardTitle className="text-base">Lent to partners</CardTitle>
          {access.loans && <Button size="sm" onClick={() => setCreate(true)}><Plus className="h-4 w-4 mr-1" />Lend to a partner</Button>}
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Loan</TableHead><TableHead>Partner</TableHead><TableHead>Date</TableHead><TableHead>Due</TableHead><TableHead className="text-right">Lent</TableHead><TableHead className="text-right">Outstanding</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {(data?.toPartners ?? []).length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-slate-500 py-4">None.</TableCell></TableRow>}
              {(data?.toPartners ?? []).map((l) => (
                <TableRow key={l.loanId}>
                  <TableCell>{l.loanNumber}</TableCell><TableCell>{l.partnerName}</TableCell><TableCell>{l.loanDate}</TableCell><TableCell>{l.dueDate ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(l.principal)}</TableCell><TableCell className="text-right tabular-nums">{fmt(l.outstanding)}</TableCell>
                  <TableCell><StatusBadge status={l.status} /></TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {l.status === "Draft" && access.approveLoans && <Button variant="ghost" size="sm" onClick={async () => { try { await approvePartnerLoan(l.loanId); toast({ title: "Paid out" }); refresh() } catch (e) { toast({ title: "Could not approve", description: errText(e), variant: "destructive" }) } }}>Approve</Button>}
                    {l.status === "Active" && access.loans && <Button variant="ghost" size="sm" onClick={() => setRepay(l)}>Repayment</Button>}
                    {(l.status === "Draft" || l.status === "Active") && access.reverseLoans && <Button variant="ghost" size="sm" className="text-rose-700" onClick={() => setReason({ title: l.status === "Draft" ? "Cancel this draft loan?" : `Reverse ${l.loanNumber}?`, destructive: true, confirm: l.status === "Draft" ? "Cancel" : "Reverse", description: l.status === "Active" ? "Only a loan with no repayments can be reversed; its payout comes back to the cash account once." : undefined, run: async (r) => { await reversePartnerLoan(l.loanId, r); refresh() } })}>{l.status === "Draft" ? "Cancel" : "Reverse"}</Button>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <PartnerLoanDialog open={create} onOpenChange={setCreate} partners={partners} partnerId={partnerId} onSaved={refresh} />
      <RepayLoanDialog loan={repay} onOpenChange={(o) => !o && setRepay(null)} onSaved={refresh} />
      <ReasonDialog state={reason} onOpenChange={(o) => !o && setReason(null)} />
    </div>
  )
}
