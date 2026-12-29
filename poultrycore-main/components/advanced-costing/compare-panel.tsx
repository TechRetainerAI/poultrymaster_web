"use client"

// Advanced Flock Costing -- Standard P&L | Advanced Farm Profitability |
// Compare both, for the same period, plus closing analysis months. The
// Standard figures are the P&L's own; the comparison explains every
// difference and never adds a balancing line.

import { Fragment, useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { AlertTriangle, Info, Lock, LockOpen, Loader2, Scale } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useToast } from "@/hooks/use-toast"
import { Kpi, Section, useMoney } from "@/components/egg-cost/bits"
import { cn } from "@/lib/utils"
import {
  closeMonth, getCompare, getPeriods, reopenMonth,
  type ClosedPeriod, type CompareLine, type CompareView,
} from "@/lib/api/advanced-costing"

export function ComparePanel({ startDate, endDate, canApprove, today }: { startDate: string; endDate: string; canApprove: boolean; today: string }) {
  const { money } = useMoney()
  const { toast } = useToast()
  const [view, setView] = useState("compare")
  const [data, setData] = useState<CompareView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [periods, setPeriods] = useState<ClosedPeriod[] | null>(null)
  const [closeTarget, setCloseTarget] = useState("")
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const [reopening, setReopening] = useState<ClosedPeriod | null>(null)

  const load = useCallback(async () => {
    if (!startDate || !endDate) return
    setLoading(true); setError(null)
    const [c, p] = await Promise.all([getCompare(startDate, endDate), getPeriods()])
    setLoading(false)
    if (!c.success || !c.data) { setError(c.message ?? "Could not compare the two views."); return }
    setData(c.data)
    if (p.success) setPeriods(p.data ?? [])
  }, [startDate, endDate])
  useEffect(() => { void load() }, [load])

  async function close() {
    // the ref stops a double click before the button is drawn as disabled
    if (!closeTarget || closingRef.current) return
    if (periods?.some((p) => p.status === "Closed" && p.month.slice(0, 7) === closeTarget)) {
      toast({ title: "Month not closed", description: "That month is already closed.", variant: "destructive" }); return
    }
    closingRef.current = true; setClosing(true)
    const r = await closeMonth(`${closeTarget}-01`)
    closingRef.current = false; setClosing(false)
    if (!r.success) { toast({ title: "Month not closed", description: r.message, variant: "destructive" }); return }
    toast({ title: "Month closed", description: "Its figures are kept. Allocations and assumptions dated in it are locked until it is reopened." })
    setCloseTarget("")
    void load()
  }

  async function reopen(reason: string) {
    if (!reopening) return false
    const r = await reopenMonth(reopening.month.slice(0, 10), reason)
    if (!r.success) { toast({ title: "Not reopened", description: r.message, variant: "destructive" }); return false }
    setReopening(null)
    void load()
  }

  if (error) return <p className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><AlertTriangle className="h-4 w-4" />{error}</p>
  if (!data) return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Comparing the two views…</p>

  // a month closed more than once has one row per closing: those in force first, the rest as history
  const closedNow = (periods ?? []).filter((p) => p.status === "Closed")
  const history = (periods ?? []).filter((p) => p.status !== "Closed")

  const diff = data.advanced.profit - data.standard.profit
  const lastMonth = today ? new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7) : ""

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Standard P&L profit" value={money(data.standard.profit)} tone={data.standard.profit < 0 ? "rose" : "sky"} sub="As recorded" />
        <Kpi label="Advanced management profit" value={money(data.advanced.profit)} tone={data.advanced.profit < 0 ? "rose" : "emerald"} emphasis sub="Management analysis" />
        <Kpi label="Difference" value={money(diff)} tone="violet" sub="Explained line by line below" />
        <Kpi label="Coverage" value={`${data.coverage.analysed} / ${data.coverage.batches}`} tone={data.coverage.analysed < data.coverage.batches ? "amber" : "slate"} sub="batches analysed" />
      </div>
      {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}

      {data.limitations.length > 0 && (
        <ul className="space-y-1">
          {data.limitations.map((l) => (
            <li key={l.code} className={cn("flex items-start gap-2 rounded-md border px-3 py-2 text-sm",
              l.severity === "warning" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900")}>
              {l.severity === "warning" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <Info className="mt-0.5 h-4 w-4 shrink-0" />}{l.message}
            </li>
          ))}
        </ul>
      )}

      <Tabs value={view} onValueChange={setView}>
        <TabsList>
          <TabsTrigger value="standard">Standard P&amp;L</TabsTrigger>
          <TabsTrigger value="advanced">Advanced Farm Profitability</TabsTrigger>
          <TabsTrigger value="compare">Compare both</TabsTrigger>
        </TabsList>

        <TabsContent value="standard" className="pt-3">
          <Section title="Standard P&L" icon={Scale} description={data.standard.basis}
            actions={<Link href="/poultry-profit-loss" className="text-xs text-sky-700 underline">Open the full Profit &amp; Loss</Link>}>
            <Statement rows={[
              ...data.standard.lines.filter((l) => !l.isinformational && l.section === "Revenue").map((l) => ({ key: `r-${l.linekey}`, label: l.linelabel, amount: l.amount })),
              ...data.standard.lines.filter((l) => !l.isinformational && l.section !== "Revenue").map((l) => ({ key: `e-${l.linekey}`, label: l.linelabel, amount: -l.amount })),
            ]} total={{ label: "Profit", amount: data.standard.profit }} money={money} />
          </Section>
        </TabsContent>

        <TabsContent value="advanced" className="pt-3">
          <Section title="Advanced Farm Profitability" icon={Scale} description={data.advanced.basis}>
            <Statement rows={data.advanced.lines} total={{ label: "Management profit", amount: data.advanced.profit }} money={money} />
          </Section>
        </TabsContent>

        <TabsContent value="compare" className="pt-3">
          <Section title="From Standard profit to advanced profit" icon={Scale}
            description="Each line is worked out from the records for the same period. Nothing is added to make the two agree.">
            <Statement rows={data.reconciliation.filter((r) => r.key !== "AdvancedProfit")}
              total={{ label: "Advanced management profit", amount: data.advanced.profit }} money={money} hideZero />
          </Section>
        </TabsContent>
      </Tabs>
      <p className="text-xs text-slate-500">{data.disclaimer}</p>

      <Section title="Closed analysis months" icon={Lock}
        description="Closing a month keeps its figures and locks allocations and assumptions dated in it. The Standard P&L is not affected."
        actions={canApprove ? (
          <div className="flex items-end gap-2">
            <div className="space-y-1"><Label htmlFor="afc-close" className="text-xs">Month</Label>
              <Input id="afc-close" type="month" className="h-8 w-40 text-xs" max={lastMonth} value={closeTarget} onChange={(e) => setCloseTarget(e.target.value)} /></div>
            <Button size="sm" className="h-8 text-xs" disabled={!closeTarget || closing} onClick={() => void close()}>{closing ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Lock className="mr-1 h-3.5 w-3.5" />}Close</Button>
          </div>
        ) : undefined}>
        {!periods || periods.length === 0 ? <p className="text-sm text-slate-500">No month closed yet.</p> : (
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr><th className="py-1.5 pr-3 font-medium">Month</th><th className="py-1.5 pr-3 font-medium">Status</th><th className="py-1.5 pr-3 text-right font-medium">Standard</th><th className="py-1.5 pr-3 text-right font-medium">Advanced (as closed)</th><th className="py-1.5 pr-3 text-right font-medium">Advanced today</th><th className="py-1.5" /></tr>
            </thead>
            <tbody>
              {closedNow.length === 0 && <tr className="border-t border-slate-100"><td colSpan={6} className="py-1.5 text-slate-500">No month is closed now.</td></tr>}
              {[...closedNow, ...history].map((p, i) => {
                const drift = p.status === "Closed" && p.currentAdvancedProfit != null && p.advancedProfit != null && Math.abs(p.currentAdvancedProfit - p.advancedProfit) > 0.01
                return (
                  <Fragment key={p.periodId}>
                  {i === closedNow.length && (
                    <tr className="border-t border-slate-200 bg-slate-50"><td colSpan={6} className="px-1 py-1.5 text-xs text-slate-600">
                      <b>Earlier closings (history).</b> These were reopened. The figures are the ones each was closed with, so a month can appear more than once.
                    </td></tr>
                  )}
                  <tr className={cn("border-t border-slate-100", p.status !== "Closed" && "text-slate-600")}>
                    <td className="py-1.5 pr-3">{p.month.slice(0, 7)}</td>
                    <td className="py-1.5 pr-3">
                      <Badge variant="outline" className={p.status === "Closed" ? "border-slate-300" : "text-slate-500"}>{p.status}</Badge>
                      <span className="block text-[11px] text-slate-500">{p.status === "Closed" ? `${p.closedBy ?? ""} ${p.closedAt.slice(0, 10)}` : `Closed ${p.closedAt.slice(0, 10)}, reopened ${p.reopenedAt?.slice(0, 10) ?? ""} by ${p.reopenedBy ?? "someone"}: ${p.reopenReason ?? ""}`}</span>
                    </td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{money(p.standardProfit)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{money(p.advancedProfit)}</td>
                    <td className={cn("py-1.5 pr-3 text-right tabular-nums", drift && "text-amber-800")}>
                      {p.status === "Closed" ? money(p.currentAdvancedProfit) : "—"}
                      {drift && <span className="block text-[11px]">records changed since closing</span>}
                    </td>
                    <td className="py-1.5 text-right">{canApprove && p.status === "Closed" && (
                      <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setReopening(p)}><LockOpen className="mr-1 h-3.5 w-3.5" />Reopen</Button>
                    )}</td>
                  </tr>
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        )}
      </Section>

      <PromptDialog open={reopening != null} onOpenChange={(o) => { if (!o) setReopening(null) }}
        title={`Reopen ${reopening?.month.slice(0, 7) ?? ""}`} description="Allocations and assumptions dated in this month can be changed again. The figures it was closed with stay in the history."
        label="Reason" confirmLabel="Reopen"
        options={[{ value: "A source record was corrected", label: "A source record was corrected" }, { value: "An allocation was wrong", label: "An allocation was wrong" }]}
        onSubmit={(reason) => reopen(reason)} />
    </div>
  )
}

function Statement({ rows, total, money, hideZero }: {
  rows: CompareLine[]; total: { label: string; amount: number }
  money: (n: number | null | undefined, dp?: number) => string; hideZero?: boolean
}) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {rows.filter((r) => !hideZero || Math.abs(r.amount) >= 0.005).map((r) => (
          <tr key={r.key} className="border-t border-slate-100">
            <td className="py-1.5 pr-3">{r.label}</td>
            <td className={cn("py-1.5 text-right tabular-nums", r.amount < 0 && "text-rose-700")}>{money(r.amount)}</td>
          </tr>
        ))}
        <tr className="border-t-2 border-slate-300 font-semibold">
          <td className="py-2 pr-3">{total.label}</td>
          <td className={cn("py-2 text-right tabular-nums", total.amount < 0 && "text-rose-700")}>{money(total.amount)}</td>
        </tr>
      </tbody>
    </table>
  )
}
