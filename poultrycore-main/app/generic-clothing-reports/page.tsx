"use client"

// Clothing -> Clothing reports (migration 528).
//   - Sales by: department, type, size, colour, grade, who it is for, or style (pieces, takings, profit).
//   - Sizes running out: stock at or below its alert, and sold-out sizes that sold in the period.
//   - Slow stock: in stock, nothing sold for the shop's slow-stock days.
//   - Bales: each opened bale's cost against what its pieces have brought back.
// Figures come from spgenericclothing_report / spgenericclothingbale_list; cost is the
// recorded cost of each sale (as on the P&L's Cost of goods sold line).

import { useCallback, useEffect, useMemo, useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Download, Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { ClothingShell } from "@/components/generic/clothing/clothing-shell"
import {
  getBales, getClothingReport, getClothingSettings, type Bale, type ClothingReportRow,
} from "@/lib/api/generic-clothing"
import { DEMOGRAPHICS, DEPARTMENTS, GRADES, labelOf } from "@/lib/generic/clothing"

import { companyDaysFromToday, companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { companyCurrency } from "@/lib/currency"
type Tab = "sales" | "running" | "slow" | "bales"
type GroupBy = "department" | "subtype" | "size" | "colour" | "grade" | "demographic" | "style"

const GROUPS: { value: GroupBy; label: string }[] = [
  { value: "department", label: "Department" }, { value: "subtype", label: "Type of item" },
  { value: "size", label: "Size" }, { value: "colour", label: "Colour" }, { value: "grade", label: "Grade" },
  { value: "demographic", label: "Who it is for" }, { value: "style", label: "Style" },
]

const daysSince = (s?: string | null) => (s ? Math.floor((Date.now() - new Date(s).getTime()) / 86400000) : null)

function groupLabel(r: ClothingReportRow, by: GroupBy): string {
  switch (by) {
    case "department": return labelOf(DEPARTMENTS, r.department) || "—"
    case "subtype": return r.subtype || "—"
    case "size": return r.size || "No size"
    case "colour": return r.colour || "No colour"
    case "grade": return labelOf(GRADES, r.grade) || "—"
    case "demographic": return labelOf(DEMOGRAPHICS, r.demographic) || "—"
    case "style": return r.styleName || r.productName
  }
}

function downloadCsv(name: string, head: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`
  // Amounts stay plain numbers; the Currency column says what they are in (587).
  const code = companyCurrency().code
  head = [...head, "Currency"]; rows = rows.map((r) => [...r, code])
  const blob = new Blob([[head, ...rows].map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv" })
  const a = document.createElement("a")
  a.href = URL.createObjectURL(blob); a.download = name; a.click()
  URL.revokeObjectURL(a.href)
}

export default function ClothingReportsPage() {
  const { toast } = useToast()
  const fmt = useFmt()
  const [tab, setTab] = useState<Tab>("sales")
  const [by, setBy] = useState<GroupBy>("size")
  const [from, setFrom] = useState(companyDaysFromToday(-29))
  const [to, setTo] = useState(companyToday())
  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState<ClothingReportRow[]>([])
  const [bales, setBales] = useState<Bale[]>([])
  const [slowDays, setSlowDays] = useState(60)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [r, b, s] = await Promise.all([getClothingReport(from, to), getBales(), getClothingSettings()])
      setRows(r); setBales((b?.bales ?? []).filter((x) => x.status === "Opened")); setSlowDays(s.slowDays)
    } catch (e: any) {
      toast({ title: "Could not load the report", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }, [from, to, toast])
  useEffect(() => { load() }, [load])

  const grouped = useMemo(() => {
    const m = new Map<string, { key: string; qty: number; revenue: number; cost: number; profit: number; stock: number; stockValue: number }>()
    for (const r of rows) {
      const k = groupLabel(r, by)
      const g = m.get(k) ?? { key: k, qty: 0, revenue: 0, cost: 0, profit: 0, stock: 0, stockValue: 0 }
      g.qty += r.qtySold; g.revenue += r.revenue; g.cost += r.cost; g.profit += r.profit
      g.stock += Math.max(r.currentStock, 0); g.stockValue += r.stockValue
      m.set(k, g)
    }
    return [...m.values()].sort((a, b) => b.revenue - a.revenue || a.key.localeCompare(b.key))
  }, [rows, by])
  const totals = grouped.reduce((t, g) => ({ qty: t.qty + g.qty, revenue: t.revenue + g.revenue, profit: t.profit + g.profit, stockValue: t.stockValue + g.stockValue }),
    { qty: 0, revenue: 0, profit: 0, stockValue: 0 })

  const running = useMemo(() => rows
    .filter((r) => r.currentStock <= 0 ? r.qtySold > 0 : r.currentStock <= r.minimumStockAlert)
    .sort((a, b) => a.currentStock - b.currentStock || b.qtySold - a.qtySold), [rows])
  const slow = useMemo(() => rows
    .filter((r) => r.currentStock > 0 && (daysSince(r.lastSoldAt) ?? daysSince(r.lastInAt) ?? 0) >= slowDays)
    .sort((a, b) => b.stockValue - a.stockValue), [rows, slowDays])

  const exportTab = () => {
    if (tab === "sales") downloadCsv(`clothing-sales-by-${by}.csv`, [GROUPS.find((g) => g.value === by)!.label, "Pieces sold", "Takings", "Cost", "Profit", "In stock", "Stock value"],
      grouped.map((g) => [g.key, g.qty, g.revenue.toFixed(2), g.cost.toFixed(2), g.profit.toFixed(2), g.stock, g.stockValue.toFixed(2)]))
    if (tab === "running") downloadCsv("clothing-sizes-running-out.csv", ["Item", "Size", "Colour", "In stock", "Alert at", "Sold in period"],
      running.map((r) => [r.productName, r.size ?? "", r.colour ?? "", r.currentStock, r.minimumStockAlert, r.qtySold]))
    if (tab === "slow") downloadCsv("clothing-slow-stock.csv", ["Item", "In stock", "Stock value", "Last sold", "Days"],
      slow.map((r) => [r.productName, r.currentStock, r.stockValue.toFixed(2), r.lastSoldAt?.slice(0, 10) ?? "never", daysSince(r.lastSoldAt) ?? ""]))
    if (tab === "bales") downloadCsv("clothing-bales.csv", ["Bale", "Opened", "Grade", "Cost", "Good", "Rejects", "Gone", "Left", "Brought back", "Left at price"],
      bales.map((b) => [b.baleCode, b.openedDate.slice(0, 10), b.grade, b.baleCost, b.piecesGood, b.piecesReject, b.piecesGone, b.piecesLeft, b.recovered, b.leftValue]))
  }

  const TabBtn = ({ v, label }: { v: Tab; label: string }) => (
    <button onClick={() => setTab(v)} className={`rounded-md px-3 py-1.5 text-sm ${tab === v ? "bg-indigo-600 text-white" : "bg-white border text-slate-600 hover:bg-slate-50"}`}>{label}</button>
  )

  return (
    <ClothingShell title="Clothing reports" wide subtitle="What sells, in which sizes and colours, what is running out, and what each bale brought back">
      <div className="flex flex-wrap items-end gap-2">
        <div><Label className="text-xs">From</Label><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><Label className="text-xs">To</Label><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="flex flex-wrap gap-1">
          <TabBtn v="sales" label="Sales by…" /><TabBtn v="running" label={`Running out (${running.length})`} />
          <TabBtn v="slow" label={`Slow stock (${slow.length})`} /><TabBtn v="bales" label={`Bales (${bales.length})`} />
        </div>
        <div className="flex-1" />
        <Button variant="outline" size="sm" onClick={exportTab}><Download className="h-4 w-4 mr-1" /> CSV</Button>
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
      ) : (
        <Card className="py-0"><CardContent className="p-3 overflow-x-auto">
          {tab === "sales" && (
            <>
              <div className="mb-2 flex items-center gap-2">
                <Label className="text-xs">Group by</Label>
                <Select value={by} onValueChange={(v) => setBy(v as GroupBy)}>
                  <SelectTrigger className="h-8 w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>{GROUPS.map((g) => <SelectItem key={g.value} value={g.value}>{g.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-500"><tr>
                  <th className="py-1 text-left">{GROUPS.find((g) => g.value === by)?.label}</th><th className="text-right">Pieces sold</th>
                  <th className="text-right">Takings</th><th className="text-right">Profit</th><th className="text-right">In stock</th><th className="text-right">Stock value</th>
                </tr></thead>
                <tbody>
                  {grouped.map((g) => (
                    <tr key={g.key} className="border-t">
                      <td className="py-1">{g.key}</td><td className="text-right">{g.qty}</td><td className="text-right">{fmt(g.revenue)}</td>
                      <td className={`text-right ${g.profit < 0 ? "text-rose-600" : ""}`}>{fmt(g.profit)}</td>
                      <td className="text-right">{g.stock}</td><td className="text-right">{fmt(g.stockValue)}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-semibold"><td className="py-1">Total</td><td className="text-right">{totals.qty}</td>
                    <td className="text-right">{fmt(totals.revenue)}</td><td className="text-right">{fmt(totals.profit)}</td><td /><td className="text-right">{fmt(totals.stockValue)}</td></tr>
                </tbody>
              </table>
              {rows.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No clothing items yet.</p>}
            </>
          )}

          {tab === "running" && (
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500"><tr>
                <th className="py-1 text-left">Item</th><th className="text-right">In stock</th><th className="text-right">Alert at</th><th className="text-right">Sold in period</th>
              </tr></thead>
              <tbody>
                {running.map((r) => (
                  <tr key={r.genericProductId} className="border-t">
                    <td className="py-1">{r.productName}</td>
                    <td className={`text-right font-semibold ${r.currentStock <= 0 ? "text-rose-600" : "text-amber-700"}`}>{r.currentStock}</td>
                    <td className="text-right">{r.minimumStockAlert}</td><td className="text-right">{r.qtySold}</td>
                  </tr>
                ))}
                {running.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-500">No size is running out. (Set “Low stock alert” on items to be warned earlier.)</td></tr>}
              </tbody>
            </table>
          )}

          {tab === "slow" && (
            <>
              <p className="mb-2 text-xs text-slate-500">In stock with no sale for {slowDays} days or more (change the days in Styles &amp; sizes → Shop settings). Think about a price cut.</p>
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-500"><tr>
                  <th className="py-1 text-left">Item</th><th className="text-right">In stock</th><th className="text-right">Stock value</th><th className="text-right">Last sold</th>
                </tr></thead>
                <tbody>
                  {slow.map((r) => (
                    <tr key={r.genericProductId} className="border-t">
                      <td className="py-1">{r.productName}</td><td className="text-right">{r.currentStock}</td><td className="text-right">{fmt(r.stockValue)}</td>
                      <td className="text-right">{r.lastSoldAt ? `${daysSince(r.lastSoldAt)} days ago` : "never"}</td>
                    </tr>
                  ))}
                  {slow.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-500">No slow stock.</td></tr>}
                </tbody>
              </table>
            </>
          )}

          {tab === "bales" && (
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500"><tr>
                <th className="py-1 text-left">Bale</th><th className="text-left">Grade</th><th className="text-right">Cost</th>
                <th className="text-right">Good / reject</th><th className="text-right">Gone / left</th>
                <th className="text-right">Brought back</th><th className="text-right">Left at price</th><th className="text-right">Outlook</th>
              </tr></thead>
              <tbody>
                {bales.map((b) => {
                  const outlook = b.recovered + b.leftValue - b.baleCost
                  return (
                    <tr key={b.genericClothingBaleId} className="border-t">
                      <td className="py-1">{b.baleCode}<div className="text-[11px] text-slate-500">{b.baleProductName} · {fmtBusinessDate(b.openedDate)}</div></td>
                      <td>{labelOf(GRADES, b.grade)}</td><td className="text-right">{fmt(b.baleCost)}</td>
                      <td className="text-right">{b.piecesGood} / {b.piecesReject}</td><td className="text-right">{b.piecesGone} / {b.piecesLeft}</td>
                      <td className={`text-right ${b.recovered >= b.baleCost ? "text-emerald-700 font-semibold" : ""}`}>{fmt(b.recovered)}</td>
                      <td className="text-right">{fmt(b.leftValue)}</td>
                      <td className={`text-right ${outlook < 0 ? "text-rose-600" : "text-emerald-700"}`}>{fmt(outlook)}</td>
                    </tr>
                  )
                })}
                {bales.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-slate-500">No bale opened yet.</td></tr>}
              </tbody>
            </table>
          )}
        </CardContent></Card>
      )}
    </ClothingShell>
  )
}
