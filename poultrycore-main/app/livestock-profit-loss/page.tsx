"use client"

// Livestock Profit & Loss -- poultry's statement (components/poultry-reports/
// poultry-profit-loss-view): total revenue, expenses, gross / operating / net
// profit with margins; four section cards (Revenue, Direct production costs,
// Operating expenses, Depreciation & financing) whose every line opens the
// entries behind it; the three sections that are NOT profit (owner money,
// loans, capital investments); CSV / PDF; and livestock's own by-group view.
// Migration 586.

import { useCallback, useEffect, useMemo, useState } from "react"
import { Banknote, Building2, Download, FileText, HandCoins, Loader2, TrendingUp } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PlInfoSection } from "@/components/reports/pl-info-section"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useAuthStore } from "@/lib/store/auth-store"
import { useFmt } from "@/lib/currency"
import { defaultReportRange } from "@/lib/date-ranges"
import { PoultryReportFilter } from "@/components/poultry-reports/poultry-report-filter"
import { cn, formatDateShort } from "@/lib/utils"
import { exportTableToPdf } from "@/lib/utils/pdf-export"
import {
  getPlDetail, getPlStatement, getProfitByGroup, listGroups,
  type GroupProfit, type LivestockGroup, type PlDetailRow, type PlLine, type PlSection, type PlStatement,
} from "@/lib/api/livestock"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const SECTIONS: { key: PlSection; title: string; tone: string }[] = [
  { key: "Revenue", title: "Revenue", tone: "border-emerald-200" },
  { key: "Direct", title: "Direct Production Costs", tone: "border-amber-200" },
  { key: "Operating", title: "Operating Expenses", tone: "border-orange-200" },
  { key: "Financing", title: "Depreciation & Financing", tone: "border-rose-200" },
]
type InfoLine = { lineKey: string; lineLabel: string; amount: number }

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "good" | "bad" }) {
  return (
    <Card><CardContent className="p-4">
      <p className="text-xs font-medium uppercase tracking-wider text-slate-500 truncate">{label}</p>
      <div className={cn("text-lg sm:text-xl font-bold mt-1 truncate", tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-rose-600" : "text-slate-900")}>{value}</div>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </CardContent></Card>
  )
}

export default function LivestockProfitLossPage() {
  const fmt = useFmt()
  const logout = useLogout()
  const { toast } = useToast()
  const farmName = useAuthStore((s) => s.activeFarmName) ?? ""
  // Poultry's default: the last 30 days.
  const [from, setFrom] = useState(() => defaultReportRange().from)
  const [to, setTo] = useState(() => defaultReportRange().to)
  const [groupId, setGroupId] = useState("all")
  const [groups, setGroups] = useState<LivestockGroup[]>([])
  const [pl, setPl] = useState<PlStatement | null>(null)
  const [byGroup, setByGroup] = useState<GroupProfit[]>([])
  const [drill, setDrill] = useState<{ line: InfoLine; rows: PlDetailRow[] | null } | null>(null)

  useEffect(() => { listGroups(true).then(setGroups).catch(() => setGroups([])) }, [])
  const gid = groupId === "all" ? undefined : Number(groupId)
  const load = useCallback(async () => {
    setPl(null)
    try { const [p, g] = await Promise.all([getPlStatement(from, to, gid), getProfitByGroup(from, to)]); setPl(p); setByGroup(g) }
    catch (e: any) { toast({ title: "Could not load", description: e?.message ?? String(e), variant: "destructive" }) }
  }, [from, to, gid, toast])
  useEffect(() => { load() }, [load])

  const open = async (line: InfoLine) => {
    setDrill({ line, rows: null })
    try { setDrill({ line, rows: await getPlDetail(from, to, line.lineKey, gid) }) } catch { setDrill({ line, rows: [] }) }
  }
  const section = (k: PlSection) => (pl?.lines ?? []).filter((l) => l.section === k)
  const total = (k: PlSection) => k === "Revenue" ? pl?.totalRevenue ?? 0 : k === "Direct" ? pl?.totalDirect ?? 0 : k === "Operating" ? pl?.totalOperating ?? 0 : pl?.totalFinancing ?? 0
  const pct = (n: number | null | undefined) => (n == null ? "—" : `${n}%`)

  const ownerLines = useMemo<InfoLine[]>(() => pl ? [
    { lineKey: "ownerContributions", lineLabel: "Owner contributions", amount: pl.ownerContributions },
    { lineKey: "ownerDraws", lineLabel: "Owner draws", amount: -pl.ownerDraws },
  ] : [], [pl])
  const loanLines = useMemo<InfoLine[]>(() => pl ? [
    { lineKey: "loansReceived", lineLabel: "Loans received", amount: pl.loansReceived },
    { lineKey: "loansPrincipalRepaid", lineLabel: "Principal repaid", amount: -pl.loansPrincipalRepaid },
  ] : [], [pl])
  const capitalLines = useMemo<InfoLine[]>(() => pl ? [{ lineKey: "totalCapitalInvestments", lineLabel: "Capital investments", amount: pl.totalCapitalInvestments }] : [], [pl])

  const tableRows = () => {
    const out: (string | number)[][] = []
    for (const s of SECTIONS) {
      for (const l of section(s.key)) out.push([s.title, l.lineLabel, fmt(l.amount)])
      out.push([s.title, `Total ${s.title.toLowerCase()}`, fmt(total(s.key))])
    }
    out.push(["", "Gross profit", fmt(pl?.grossProfit ?? 0)], ["", "Operating profit", fmt(pl?.operatingProfit ?? 0)], ["", "Net profit / loss", fmt(pl?.netProfit ?? 0)])
    return out
  }
  const exportCsv = () => {
    const csv = [["Section", "Line", "Amount"], ...tableRows()].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n")
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `livestock-profit-loss-${from}-${to}.csv`; a.click()
  }
  const exportPdf = async () => {
    try {
      await exportTableToPdf({ title: "Profit & Loss", filename: `livestock-profit-loss-${from}-${to}`, farmName, fromDate: from, toDate: to,
        columns: [{ header: "Section" }, { header: "Line" }, { header: "Amount", align: "right" }], rows: tableRows(), headFillColor: [180, 83, 9] })
    } catch { toast({ title: "PDF export failed", variant: "destructive" }) }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100"><TrendingUp className="h-5 w-5 text-amber-700" /></div>
              <div><h1 className="text-xl font-bold text-slate-900 sm:text-2xl">Profit & Loss</h1>
                <p className="text-sm text-slate-600">What the farm earned and what it cost to earn it{pl?.groupName ? ` · ${pl.groupName}` : ""}</p></div>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={exportCsv}><Download className="h-4 w-4 mr-1" /> CSV</Button>
              <Button variant="outline" onClick={exportPdf}><FileText className="h-4 w-4 mr-1" /> PDF</Button>
            </div>
          </div>

          {/* Poultry's report filter: Period (Last 30 days, This month, ...) and From / To. */}
          <PoultryReportFilter
            value={{ fromDate: from, toDate: to }}
            onChange={(v) => { setFrom(v.fromDate); setTo(v.toDate) }}
            onReset={() => { const r = defaultReportRange(); setFrom(r.from); setTo(r.to); setGroupId("all") }}
            show={{}}
            flocks={[]}
            customers={[]}
          />
          <div className="flex items-center gap-2">
            <span className="text-sm text-slate-600">Group</span>
            <Select value={groupId} onValueChange={setGroupId}><SelectTrigger className="w-56 bg-white"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">Whole farm</SelectItem>{groups.map((g) => <SelectItem key={g.groupId} value={String(g.groupId)}>{g.name}</SelectItem>)}</SelectContent></Select>
          </div>

          {!pl ? <div className="flex items-center gap-2 text-sm text-slate-500 py-6"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div> : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <Kpi label="Total revenue" value={fmt(pl.totalRevenue)} tone="good" />
                <Kpi label="Total expenses" value={fmt(pl.totalExpenses)} tone="bad" />
                <Kpi label="Gross profit" value={fmt(pl.grossProfit)} hint={`Margin ${pct(pl.grossMargin)}`} tone={pl.grossProfit >= 0 ? "good" : "bad"} />
                <Kpi label="Operating profit" value={fmt(pl.operatingProfit)} hint={`Margin ${pct(pl.operatingMargin)}`} tone={pl.operatingProfit >= 0 ? "good" : "bad"} />
                <Kpi label={pl.netProfit >= 0 ? "Net profit" : "Net loss"} value={fmt(pl.netProfit)} hint={`Margin ${pct(pl.netMargin)}`} tone={pl.netProfit >= 0 ? "good" : "bad"} />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                {SECTIONS.map((s) => (
                  <Card key={s.key} className={cn("border-t-4", s.tone)}>
                    <CardHeader className="pb-2"><CardTitle className="text-base">{s.title}</CardTitle></CardHeader>
                    <CardContent className="text-sm space-y-1">
                      {section(s.key).length === 0 ? <p className="text-slate-500">Nothing in these dates.</p> : section(s.key).map((l: PlLine) => (
                        <button key={l.lineKey} className="flex w-full justify-between gap-2 rounded px-1 py-1 text-left hover:bg-amber-50" onClick={() => open(l)}>
                          <span className="text-slate-700">{l.lineLabel}</span><span className="tabular-nums">{fmt(l.amount)}</span>
                        </button>
                      ))}
                      <div className="flex justify-between border-t pt-2 font-semibold"><span>Total</span><span className="tabular-nums">{fmt(total(s.key))}</span></div>
                    </CardContent>
                  </Card>
                ))}
              </div>
              {pl.producesNotByGroup && <p className="text-xs text-slate-500">Eggs and milk sold, staff pay, interest, depreciation and other farm-wide costs are counted for the whole farm, not one group.</p>}

              {!gid && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <PlInfoSection icon={<Banknote className="w-4 h-4" />} title="Owner Contributions & Draws" subtitle="Excluded from profit"
                    note="Money the owner put in or took out. It changes the cash, never what the farm earned." lines={ownerLines} onOpen={open} gh={fmt}
                    links={[{ href: "/livestock-owner-money", label: "Owner Money" }]} />
                  <PlInfoSection icon={<HandCoins className="w-4 h-4" />} title="Loans (Financing)" subtitle="Excluded from profit"
                    note="Borrowing and repaying the principal move cash, not profit. Interest and fees are in Depreciation & Financing." lines={loanLines} onOpen={open} gh={fmt}
                    links={[{ href: "/livestock-loans", label: "Loans" }]} />
                  <PlInfoSection icon={<Building2 className="w-4 h-4" />} title="Capital Investments" subtitle="Excluded from profit"
                    note="Assets bought are not expenses; they reach profit as depreciation over their useful life." lines={capitalLines} onOpen={open} gh={fmt}
                    links={[{ href: "/livestock-assets", label: "Capital Investments/Assets" }]} />
                </div>
              )}

              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-base">Profit vs cash</CardTitle></CardHeader>
                <CardContent className="text-sm text-slate-600 space-y-1">
                  <p>Profit counts a sale when it is made and a cost when the stock is used, whether or not the money has moved. Cash Flow counts money as it moves.</p>
                  <p>So feed bought this month but used next month is cash out now and a cost next month; a sale on credit is profit now and cash when the customer pays.</p>
                </CardContent>
              </Card>

              {!gid && byGroup.length > 0 && (
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">By group</CardTitle></CardHeader>
                  <CardContent className="p-0 overflow-x-auto">
                    <Table>
                      <TableHeader><TableRow><TableHead>Group</TableHead><TableHead>Animal</TableHead><TableHead className="text-right">Head</TableHead>
                        <TableHead className="text-right">Income</TableHead><TableHead className="text-right">Costs</TableHead><TableHead className="text-right">Profit</TableHead></TableRow></TableHeader>
                      <TableBody>
                        {byGroup.map((g) => (
                          <TableRow key={g.groupId} className="cursor-pointer hover:bg-amber-50/60" onClick={() => setGroupId(String(g.groupId))}>
                            <TableCell className="font-medium">{g.name}</TableCell><TableCell>{g.speciesName}</TableCell>
                            <TableCell className="text-right">{g.head}</TableCell><TableCell className="text-right tabular-nums">{fmt(g.income)}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmt(g.costs)}</TableCell>
                            <TableCell className={cn("text-right tabular-nums font-semibold", g.profit < 0 ? "text-rose-600" : "text-emerald-700")}>{fmt(g.profit)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </main>
      </div>

      <Dialog open={!!drill} onOpenChange={(o) => { if (!o) setDrill(null) }}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{drill?.line.lineLabel}</DialogTitle>
            <DialogDescription>{formatDateShort(from)} to {formatDateShort(to)} · {fmt(drill?.line.amount ?? 0)}</DialogDescription></DialogHeader>
          {!drill?.rows ? <div className="flex items-center gap-2 text-sm text-slate-500 py-6"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div> : drill.rows.length === 0 ? <p className="text-sm text-slate-500">No entries.</p> : (
            <Table>
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Detail</TableHead><TableHead>Source</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
              <TableBody>
                {drill.rows.map((r, i) => (
                  <TableRow key={i}><TableCell className="whitespace-nowrap">{formatDateShort(r.date)}</TableCell><TableCell>{r.detail}</TableCell>
                    <TableCell className="text-xs text-slate-500">{r.source}</TableCell><TableCell className="text-right tabular-nums">{fmt(r.amount)}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
