"use client"

// Advanced Flock Costing -- one batch's flocks: what establishing each flock
// cost, the assumptions it is spread on, and the month-by-month schedule
// (charge, mortality write-offs, disposals). Management analysis only.

import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertTriangle, Bird, History, Loader2, Plus, Sprout } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { useToast } from "@/hooks/use-toast"
import { Kpi, Section, num, useMoney } from "@/components/egg-cost/bits"
import { CostLinesDialog } from "@/components/advanced-costing/cost-lines-dialog"
import {
  categoryLabel, getEstablishment, getFlockCostLines, saveAssumption, withdrawAssumption,
  type AdvancedCostingBatch, type AssumptionInput, type EstablishmentFlock, type EstablishmentView, type FlockCostLine,
} from "@/lib/api/advanced-costing"

/** "18 months (1.5 years)"; whole years read "24 months (2 years)", under a year just months. */
function lifeText(months: number) {
  const m = Math.round(months * 100) / 100
  const y = Math.round((m / 12) * 100) / 100
  return m >= 12 ? `${m} months (${y} ${y === 1 ? "year" : "years"})` : `${m} months`
}

const STATUS_TEXT: Record<string, string> = {
  Scheduled: "Being spread", OpeningPosition: "Spread from an opening value", BeyondProductiveLife: "Past expected productive life",
  Closed: "Closed", Rearing: "Rearing (not laying yet)", NoAssumption: "No productive life entered", NotApplicable: "Broiler",
}

export function EstablishmentPanel({ batches, canManage, today }: { batches: AdvancedCostingBatch[]; canManage: boolean; today: string }) {
  const { toast } = useToast()
  const { money } = useMoney()
  const [batchId, setBatchId] = useState<string>("")
  const [asOf, setAsOf] = useState(today)
  const [view, setView] = useState<EstablishmentView | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<EstablishmentFlock | null>(null)
  const [drill, setDrill] = useState<{ flock: EstablishmentFlock; lines: FlockCostLine[] | null } | null>(null)
  const [withdrawing, setWithdrawing] = useState<number | null>(null)

  useEffect(() => {
    if (!batchId && batches.length) setBatchId(String(batches.find((b) => b.participates)?.batchId ?? batches[0].batchId))
  }, [batches, batchId])
  useEffect(() => { if (!asOf && today) setAsOf(today) }, [today, asOf])

  const load = useCallback(async () => {
    if (!batchId || !asOf) return
    setLoading(true); setError(null)
    const r = await getEstablishment(Number(batchId), asOf)
    setLoading(false)
    if (!r.success || !r.data) { setError(r.message ?? "Could not load the batch."); setView(null); return }
    setView(r.data)
  }, [batchId, asOf])
  useEffect(() => { void load() }, [load])

  async function openDrill(f: EstablishmentFlock) {
    setDrill({ flock: f, lines: null })
    const r = await getFlockCostLines(f.flockId)
    setDrill({ flock: f, lines: r.success ? (r.data ?? []) : [] })
  }

  async function withdraw(id: number, reason: string) {
    const r = await withdrawAssumption(id, reason.trim())
    if (!r.success) { toast({ title: "Not withdrawn", description: r.message, variant: "destructive" }); return false }
    setWithdrawing(null)
    void load()
  }

  const batch = batches.find((b) => String(b.batchId) === batchId)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label className="text-xs">Batch</Label>
          <Select value={batchId} onValueChange={setBatchId}>
            <SelectTrigger className="w-56"><SelectValue placeholder="Choose a batch" /></SelectTrigger>
            <SelectContent>{batches.map((b) => <SelectItem key={b.batchId} value={String(b.batchId)}>{b.batchCode}{b.participates ? "" : " (not analysed)"}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="afc-asof" className="text-xs">As of</Label>
          <Input id="afc-asof" type="date" className="w-40" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </div>
        {loading && <Loader2 className="mb-2 h-4 w-4 animate-spin text-slate-400" />}
      </div>
      {batch && !batch.participates && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">This batch is not analysed: its figures are shown here but left out of farm-wide advanced results.</p>
      )}
      {error && <p className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><AlertTriangle className="h-4 w-4" />{error}</p>}
      {view?.flocks.length === 0 && <p className="text-sm text-slate-500">No flocks placed from this batch yet.</p>}
      {view?.flocks.map((f) => <FlockCard key={f.flockId} f={f} money={money} canManage={canManage}
        onEdit={() => setEditing(f)} onDrill={() => void openDrill(f)} onWithdraw={(id) => setWithdrawing(id)} />)}

      <PromptDialog open={withdrawing != null} onOpenChange={(o) => { if (!o) setWithdrawing(null) }}
        title="Withdraw assumption" description="The schedule is worked out again without it. Months already passed keep the figures the remaining assumptions give them."
        label="Reason" confirmLabel="Withdraw" confirmVariant="destructive"
        options={[{ value: "Entered by mistake", label: "Entered by mistake" }, { value: "Replaced by a better estimate", label: "Replaced by a better estimate" }]}
        onSubmit={(reason) => withdrawing != null ? withdraw(withdrawing, reason) : undefined} />

      <AssumptionDialog flock={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load() }} />
      <CostLinesDialog flockName={drill?.flock.name ?? null} layingStartDate={drill?.flock.layingStartDate ?? null}
        lines={drill?.lines ?? null} money={money} onClose={() => setDrill(null)} />
    </div>
  )
}

function FlockCard({ f, money, canManage, onEdit, onDrill, onWithdraw }: {
  f: EstablishmentFlock
  money: (n: number | null | undefined, dp?: number) => string
  canManage: boolean
  onEdit: () => void
  onDrill: () => void
  onWithdraw: (id: number) => void
}) {
  const pool = f.schedule.find((s) => s.month == null)
  const months = f.schedule.filter((s) => s.month != null)
  const last = months[months.length - 1]
  const tot = useMemo(() => months.reduce((t, m) => ({
    charge: t.charge + (m.charge ?? 0), wo: t.wo + (m.abnormalwriteoff ?? 0), dc: t.dc + (m.disposalcarrying ?? 0),
    dp: t.dp + (m.disposalproceeds ?? 0), cw: t.cw + (m.closurewriteoff ?? 0),
  }), { charge: 0, wo: 0, dc: 0, dp: 0, cw: 0 }), [months])
  const eligible = f.establishment.filter((e) => e.stage === "Establishment")
  const notEligible = f.establishment.filter((e) => e.stage === "RearingNotEligible")
  const establishmentTotal = eligible.reduce((s, e) => s + e.amount, 0)
  const status = last?.status ?? pool?.status ?? f.schedule[0]?.status ?? "NoAssumption"
  const active = f.assumptions.filter((a) => a.status === "Active")

  return (
    <Section title={`${f.name}${f.flockType === "Broiler" ? " (broiler)" : ""}`} icon={f.flockType === "Broiler" ? Bird : Sprout}
      description={`Placed ${f.startDate?.slice(0, 10)} · laying ${f.layingStartDate ? `from ${f.layingStartDate.slice(0, 10)}` : "not started"}${f.closedDate ? ` · closed ${f.closedDate.slice(0, 10)}` : ""}`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={status === "NoAssumption" ? "border-amber-200 bg-amber-50 text-amber-900" : ""}>{STATUS_TEXT[status] ?? status}</Badge>
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={onDrill}>Sources</Button>
          {canManage && f.flockType !== "Broiler" && <Button size="sm" variant="outline" className="h-8 text-xs" onClick={onEdit}><Plus className="mr-1 h-3.5 w-3.5" />Assumption</Button>}
        </div>
      }>
      {f.flockType === "Broiler" ? <p className="text-sm text-slate-500">Broilers have no laying life: their costs are production costs of the grow-out.</p> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Kpi label="Establishment cost" value={money(pool?.cvopen ?? establishmentTotal)} tone="sky" emphasis
              hint="Eligible costs up to the laying start (or an opening position)." />
            <Kpi label="Spread so far" value={money(tot.charge)} tone="emerald" />
            <Kpi label="Abnormal mortality" value={money(tot.wo)} tone={tot.wo > 0 ? "rose" : "slate"} />
            <Kpi label="Disposal gain / loss" value={money(tot.dp - tot.dc)} tone={tot.dp - tot.dc < 0 ? "rose" : "emerald"}
              sub={tot.dc ? `${money(tot.dp)} proceeds − ${money(tot.dc)} carried` : undefined} />
            <Kpi label="Still carried" value={money(last?.cvclose ?? pool?.cvclose)} tone="amber" sub={last?.residualclose != null ? `residual ${money(last.residualclose)}` : undefined} />
            <Kpi label="Live birds (schedule)" value={num(last?.birdsclose ?? pool?.birdsclose)} tone="slate" />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Establishment cost</p>
              {eligible.length === 0 ? <p className="text-sm text-slate-500">No eligible cost recorded before laying.</p> : (
                <ul className="space-y-0.5 text-sm">
                  {eligible.map((e) => (
                    <li key={e.category} className="flex justify-between gap-3">
                      <span>{categoryLabel(e.category)} <span className="text-xs text-slate-400">({e.entries})</span>{e.estimated ? <span className="ml-1 text-xs text-violet-700">incl. {money(e.estimated)} estimated</span> : null}</span>
                      <span className="tabular-nums">{money(e.amount)}</span>
                    </li>
                  ))}
                  <li className="flex justify-between gap-3 border-t border-slate-100 pt-1 font-medium"><span>Total</span><span className="tabular-nums">{money(establishmentTotal)}</span></li>
                </ul>
              )}
              {notEligible.length > 0 && (
                <p className="mt-2 text-xs text-slate-500">
                  Rearing costs your policy leaves out: {notEligible.map((e) => `${categoryLabel(e.category)} ${money(e.amount)}`).join(", ")}. They stay ordinary period costs.
                </p>
              )}
            </div>
            <div>
              <p className="mb-1 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500"><History className="h-3.5 w-3.5" />Assumptions</p>
              {active.length === 0 ? <p className="text-sm text-amber-800">None yet. Enter the expected productive life so the cost can be spread.</p> : (
                <ul className="space-y-1 text-sm">
                  {active.map((a) => (
                    <li key={a.assumptionid} className="rounded border border-slate-100 px-2 py-1">
                      <div className="flex justify-between gap-2">
                        <span className="font-medium">{a.kind === "OpeningPosition" ? `Opening value ${money(a.openingcarryingvalue)}` : "Assumption"} from {a.effectivefrom.slice(0, 10)}</span>
                        {canManage && <button type="button" className="text-xs text-sky-700 underline" onClick={() => onWithdraw(a.assumptionid)}>withdraw</button>}
                      </div>
                      <span className="text-xs text-slate-600">
                        {a.productivelifemonths != null && `${lifeText(a.productivelifemonths)} laying · `}
                        {a.residualmethod === "Stated" ? `residual ${money(a.residualvalue)}` : a.residualmethod === "PerBird" ? `residual ${money(a.residualperbird)} a surviving bird less ${a.sellingcostpct ?? 0}% selling cost` : "no residual"}
                        {a.expectedmortalitypct != null && ` · ${a.expectedmortalitypct}% expected mortality`}
                        {a.expectedlifetimeeggs != null && ` · ${num(a.expectedlifetimeeggs)} lifetime eggs`}
                        {a.isestimate && " · estimate"}{a.reason ? ` · ${a.reason}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {months.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="py-1 pr-2 font-medium">Month</th>
                    <th className="py-1 pr-2 text-right font-medium">Opening</th>
                    <th className="py-1 pr-2 text-right font-medium">Charge</th>
                    <th className="py-1 pr-2 text-right font-medium">Deaths (normal / abnormal)</th>
                    <th className="py-1 pr-2 text-right font-medium">Written off</th>
                    <th className="py-1 pr-2 text-right font-medium">Sold: carried → proceeds</th>
                    <th className="py-1 pr-2 text-right font-medium">Closing</th>
                    <th className="py-1 text-right font-medium">Birds</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((m) => (
                    <tr key={m.month} className="border-t border-slate-100">
                      <td className="py-1 pr-2">{m.month!.slice(0, 7)}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{money(m.cvopen)}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{money(m.charge)}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{m.normaldeaths || m.abnormalbirds ? `${m.normaldeaths ?? 0} / ${m.abnormalbirds ?? 0}` : "—"}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{(m.abnormalwriteoff ?? 0) + (m.closurewriteoff ?? 0) ? money((m.abnormalwriteoff ?? 0) + (m.closurewriteoff ?? 0)) : "—"}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{m.disposedbirds ? `${num(m.disposedbirds)}: ${money(m.disposalcarrying)} → ${money(m.disposalproceeds)}` : "—"}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{money(m.cvclose)}</td>
                      <td className="py-1 text-right tabular-nums">{num(m.birdsclose)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(last?.note || pool?.note) && <p className="text-xs text-slate-500">{last?.note ?? pool?.note}</p>}
          <p className="text-xs text-slate-500">
            Management analysis: the Standard P&amp;L expensed these costs when your settings say so. The charge above is not an expense and moves no cash.
          </p>
        </div>
      )}
    </Section>
  )
}

function AssumptionDialog({ flock, onClose, onSaved }: { flock: EstablishmentFlock | null; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast()
  const [a, setA] = useState<AssumptionInput>({})
  const [saving, setSaving] = useState(false)
  const [lastId, setLastId] = useState<number | null>(null)
  // laying life: a Months box and a Years box that fill each other; saved as months
  const [lifeMonths, setLifeMonths] = useState("")
  const [lifeYears, setLifeYears] = useState("")
  if (flock && flock.flockId !== lastId) {
    setLastId(flock.flockId)
    const curLife = flock.assumptions.find((x) => x.status === "Active" && x.kind === "Assumption")?.productivelifemonths ?? null
    setLifeMonths(curLife == null ? "" : String(curLife))
    setLifeYears(curLife == null ? "" : String(Math.round((curLife / 12) * 100) / 100))
    const cur = flock.assumptions.find((x) => x.status === "Active" && x.kind === "Assumption")
    setA({
      kind: "Assumption", effectiveFrom: (flock.layingStartDate ?? flock.startDate)?.slice(0, 10) ?? null,
      productiveLifeMonths: cur?.productivelifemonths ?? null, residualMethod: cur?.residualmethod ?? "None",
      residualValue: cur?.residualvalue ?? null, residualPerBird: cur?.residualperbird ?? null, sellingCostPct: cur?.sellingcostpct ?? null,
      expectedMortalityPct: cur?.expectedmortalitypct ?? null, expectedLifetimeEggs: cur?.expectedlifetimeeggs ?? null,
      isEstimate: true, reason: "",
    })
  }
  const n = (v: string) => (v === "" ? null : Number(v))
  const set = (k: keyof AssumptionInput, v: unknown) => setA({ ...a, [k]: v })
  const round2 = (x: number) => Math.round(x * 100) / 100
  function typeLife(text: string, unit: "months" | "years") {
    const v = n(text)
    const ok = v != null && !Number.isNaN(v)
    const months = ok ? round2(unit === "years" ? v * 12 : v) : null
    if (unit === "months") { setLifeMonths(text); setLifeYears(ok ? String(round2(v / 12)) : "") }
    else { setLifeYears(text); setLifeMonths(ok ? String(months) : "") }
    set("productiveLifeMonths", months)
  }

  async function save() {
    if (!flock) return
    setSaving(true)
    const r = await saveAssumption(flock.flockId, a)
    setSaving(false)
    if (!r.success) { toast({ title: "Not saved", description: r.message, variant: "destructive" }); return }
    toast({ title: "Assumption saved", description: "It applies from its date onwards; earlier months keep their figures." })
    onSaved()
  }

  return (
    <Dialog open={flock != null} onOpenChange={(o) => { if (!o) { setLastId(null); onClose() } }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Costing assumption · {flock?.name}</DialogTitle>
          <DialogDescription>
            Applies from the date you choose. A change never re-spreads months already passed: only the value still carried is spread over the new remaining life.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">Type</Label>
            <Select value={a.kind ?? "Assumption"} onValueChange={(v) => set("kind", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Assumption">Productive life and residual</SelectItem>
                <SelectItem value="OpeningPosition">Opening position (flock already laying when costing began)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label className="text-xs">Applies from</Label><Input type="date" value={a.effectiveFrom ?? ""} onChange={(e) => set("effectiveFrom", e.target.value)} /></div>
          <div className="space-y-1">
            <Label className="text-xs">Productive (laying) life</Label>
            <div className="grid grid-cols-2 gap-2">
              <div className="relative">
                <Input aria-label="Productive life in months" type="number" min={0} step="0.5" className="pr-16"
                  value={lifeMonths} onChange={(e) => typeLife(e.target.value, "months")} />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate-500">months</span>
              </div>
              <div className="relative">
                <Input aria-label="Productive life in years" type="number" min={0} step="0.25" className="pr-14"
                  value={lifeYears} onChange={(e) => typeLife(e.target.value, "years")} />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate-500">years</span>
              </div>
            </div>
            <p className="text-[11px] text-slate-500">Type in either box; the other fills in.</p>
          </div>
          {a.kind === "OpeningPosition" && (
            <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Carrying value on that date</Label><Input type="number" step="0.01" value={a.openingCarryingValue ?? ""} onChange={(e) => set("openingCarryingValue", n(e.target.value))} /></div>
          )}
          <div className="space-y-1">
            <Label className="text-xs">Residual (spent-layer) value</Label>
            <Select value={a.residualMethod ?? "None"} onValueChange={(v) => set("residualMethod", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="None">None</SelectItem>
                <SelectItem value="Stated">A total amount</SelectItem>
                <SelectItem value="PerBird">Price per surviving bird</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {a.residualMethod === "Stated" && <div className="space-y-1"><Label className="text-xs">Expected net proceeds</Label><Input type="number" step="0.01" value={a.residualValue ?? ""} onChange={(e) => set("residualValue", n(e.target.value))} /></div>}
          {a.residualMethod === "PerBird" && (
            <>
              <div className="space-y-1"><Label className="text-xs">Price per bird</Label><Input type="number" step="0.01" value={a.residualPerBird ?? ""} onChange={(e) => set("residualPerBird", n(e.target.value))} /></div>
              <div className="space-y-1"><Label className="text-xs">Selling costs %</Label><Input type="number" step="0.5" value={a.sellingCostPct ?? ""} onChange={(e) => set("sellingCostPct", n(e.target.value))} /></div>
            </>
          )}
          <div className="space-y-1"><Label className="text-xs">Expected mortality over the laying life, %</Label><Input type="number" step="0.5" value={a.expectedMortalityPct ?? ""} onChange={(e) => set("expectedMortalityPct", n(e.target.value))} /></div>
          <div className="space-y-1"><Label className="text-xs">Expected lifetime saleable eggs (for spreading by eggs)</Label><Input type="number" value={a.expectedLifetimeEggs ?? ""} onChange={(e) => set("expectedLifetimeEggs", n(e.target.value))} /></div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><Checkbox checked={a.isEstimate ?? true} onCheckedChange={(v) => set("isEstimate", v === true)} />These are estimates</label>
          <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Basis / reason{a.kind === "OpeningPosition" ? " (required)" : ""}</Label><Textarea rows={2} value={a.reason ?? ""} onChange={(e) => set("reason", e.target.value)} /></div>
        </div>
        <p className="text-xs text-slate-500">Residual per bird uses the birds expected to survive (after the expected mortality), less selling costs.</p>
        <DialogFooter><Button disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
