"use client"

// Livestock trackers -- poultry's trackers (app/egg-tracker, components/poultry/
// feed-stock-tracker): a running ledger, not a month grid.
//
//   * the "Estimated ... inventory" card: eight tiles (on hand, the main way in,
//     the main way out, last movement, adjustments in / out, total in / out) and
//     Add adjustment (stock trackers) or Count animals (Animals tracker);
//   * Breakdown: in by source and out by use (FlowBreakdownCard), each opening
//     the rows behind it;
//   * the ledger: type / description / date filters, phone cards that open, a
//     sortable table with a running balance, paging; an adjustment can be
//     reversed from its row (every other row belongs to the record that made it).
//
// Stock trackers read item movements (Feed, Medication, Eggs, Milk); the Animals
// and Dead animals trackers read each group's head movements. Nothing new on the
// server: the same ledgers the item and group pages show.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { BarChart3, ChevronDown, ChevronUp, Loader2, Plus, RefreshCw, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DataPagination, TRACKER_PAGE_SIZE_DEFAULT, TRACKER_PAGE_SIZE_OPTIONS } from "@/components/ui/data-pagination"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { SortableHeader, sortData, toggleSort, type SortDirection } from "@/components/ui/sortable-header"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { FlowBreakdownCard } from "@/components/cash/flow-breakdown-card"
import type { FlowBucket } from "@/lib/cash/cash-flow"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useIsMobile } from "@/hooks/use-mobile"
import { usePagination } from "@/hooks/use-pagination"
import { usePermissions } from "@/hooks/use-permissions"
import { cn, formatDateShort } from "@/lib/utils"
import {
  changeStock, getGroup, getItem, listGroups, listItems, reverseStockChange,
  type HeadMovement, type ItemCategory, type LivestockItem, type MovementType, type StockMovement,
} from "@/lib/api/livestock"

export type LivestockTrackerKind = "Feed" | "Medication" | "Eggs" | "Milk" | "Animals" | "Deaths"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const n0 = (n: number) => (Math.round(n * 100) / 100).toLocaleString()

interface Spec {
  title: string
  description: string
  noun: string // "Feed", "Eggs", "Animals"...
  /** Stock trackers: item categories read, and which of those items belong. */
  categories?: ItemCategory[]
  match?: (i: LivestockItem) => boolean
  /** Tile names for the main way in and out. */
  mainIn: string
  mainOut: string
  empty: string
}
const isEgg = (i: LivestockItem) => /egg/i.test(i.name) || /egg/i.test(i.unit)
const isMilk = (i: LivestockItem) => /milk/i.test(i.name) || /^(l|ltr|litre|liter|litres|liters)$/i.test(i.unit.trim())

const SPECS: Record<LivestockTrackerKind, Spec> = {
  Feed: { title: "Feed tracker", description: "Ledger of feed bought, made, collected and fed to the animals, and stock corrections.",
    noun: "Feed", categories: ["Feed"], mainIn: "Feed bought / made", mainOut: "Feed used", empty: "No feed movements yet. Buy or make feed, then record it on daily records." },
  Medication: { title: "Medication tracker", description: "Ledger of medicine and vaccines bought and given, and stock corrections.",
    noun: "Medicine", categories: ["Medication", "Vaccine"], mainIn: "Bought", mainOut: "Given / used", empty: "No medicine movements yet." },
  Eggs: { title: "Egg tracker", description: "Ledger of eggs from daily records, egg sales and stock corrections.",
    noun: "Eggs", categories: ["Produce"], match: isEgg, mainIn: "Eggs produced", mainOut: "Egg sales / used", empty: "No egg movements yet. Record eggs on daily records." },
  Milk: { title: "Milk tracker", description: "Ledger of milk from daily records, milk sales and stock corrections.",
    noun: "Milk", categories: ["Produce"], match: isMilk, mainIn: "Milk produced", mainOut: "Milk sales / used", empty: "No milk movements yet. Record milk on daily records." },
  Animals: { title: "Animals tracker", description: "Ledger of animals in every group: bought, born, moved, died, culled and sold.",
    noun: "Animals", mainIn: "Bought in", mainOut: "Sold", empty: "No animal movements yet. Buy animals or open a group." },
  Deaths: { title: "Dead animals tracker", description: "Every death and cull, by group, with a running total.",
    noun: "Dead animals", mainIn: "Died", mainOut: "Culled", empty: "No deaths or culls recorded." },
}

const STOCK_LABEL: Record<string, string> = {
  Opening: "Opening stock", StockIn: "Stock in", Purchase: "Purchase", Usage: "Used", Adjustment: "Adjustment", Produced: "Produced",
  Loss: "Lost / damaged", Collected: "Collected", InternalUse: "Internal use", Sale: "Sale",
}
const HEAD_LABEL: Record<MovementType, string> = {
  Opening: "Opening count", Intake: "Bought in", Birth: "Born", TransferIn: "Moved in", Death: "Died", Cull: "Culled",
  Sale: "Sold", TransferOut: "Moved out", Correction: "Count correction",
}

interface Row {
  key: string
  date: string
  order: number
  type: string
  description: string
  where: string // item or group
  in: number
  out: number
  balance: number
  movementId: number | null
  adjustable: boolean
}

export function LivestockTracker({ kind }: { kind: LivestockTrackerKind }) {
  const spec = SPECS[kind]
  const stock = !!spec.categories
  const logout = useLogout()
  const { toast } = useToast()
  const isMobile = useIsMobile()
  const { can } = usePermissions()
  const canAdjust = can("livestock.items.edit") || can("livestock.items.create")

  const [items, setItems] = useState<LivestockItem[]>([])
  const [raw, setRaw] = useState<{ where: string; whereId: number; unit: string; factor: number; m: StockMovement | HeadMovement }[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [whereId, setWhereId] = useState("ALL")
  const [places, setPlaces] = useState<{ id: number; name: string; unit: string }[]>([])

  // Ledger filters
  const [typeFilter, setTypeFilter] = useState("ALL")
  const [descFilter, setDescFilter] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [sortKey, setSortKey] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<SortDirection>(null)
  const [showTableMobile, setShowTableMobile] = useState(false)
  const [drill, setDrill] = useState<{ bucket: FlowBucket; direction: "in" | "out" } | null>(null)

  // Adjustment
  const [adjOpen, setAdjOpen] = useState(false)
  const [adj, setAdj] = useState({ itemId: "", date: todayIso(), change: "", description: "" })
  const [adjSaving, setAdjSaving] = useState(false)
  const [reversing, setReversing] = useState<Row | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      if (stock) {
        const lists = await Promise.all(spec.categories!.map((c) => listItems(c, true)))
        const its = lists.flat().filter((i) => !spec.match || spec.match(i))
        const details = await Promise.all(its.map((i) => getItem(i.itemId)))
        // Feed is read in kg when the item says how many kg a unit holds, so
        // bags and kilos add up; everything else stays in its own unit.
        const factorOf = (i: LivestockItem) => (kind === "Feed" && i.kgPerUnit && !/^kg$/i.test(i.unit.trim()) ? i.kgPerUnit : 1)
        const unitOf = (i: LivestockItem) => (factorOf(i) !== 1 || kind === "Feed" && /^kg$/i.test(i.unit.trim()) ? "kg" : i.unit)
        setItems(its)
        setPlaces(its.map((i) => ({ id: i.itemId, name: i.name, unit: unitOf(i) })))
        setRaw(details.flatMap((d, k) => d.movements.filter((m) => !m.reversedAt)
          .map((m) => ({ where: its[k].name, whereId: its[k].itemId, unit: unitOf(its[k]), factor: factorOf(its[k]), m }))))
      } else {
        const groups = await listGroups(true)
        const details = await Promise.all(groups.map((g) => getGroup(g.groupId)))
        setPlaces(groups.map((g) => ({ id: g.groupId, name: g.name, unit: "head" })))
        setRaw(details.flatMap((d, k) => d.movements.filter((m) => !m.reversedAt)
          .filter((m) => kind !== "Deaths" || m.type === "Death" || m.type === "Cull")
          .map((m) => ({ where: groups[k].name, whereId: groups[k].groupId, unit: "head", factor: 1, m }))))
      }
    } catch (e: any) { setError(e?.message ?? String(e)) }
    finally { setLoading(false); setRefreshing(false) }
  }, [kind, stock, spec])
  useEffect(() => { setLoading(true); void load() }, [load])

  // One unit across the selection, or a balance would add kilos to litres.
  const selected = whereId === "ALL" ? places : places.filter((p) => String(p.id) === whereId)
  const units = [...new Set(selected.map((p) => p.unit))]
  const unit = units.length === 1 ? units[0] : null
  useEffect(() => {
    if (whereId === "ALL" && places.length > 0 && new Set(places.map((p) => p.unit)).size > 1) setWhereId(String(places[0].id))
  }, [places, whereId])

  // The whole ledger for the selection, oldest first, with its running balance.
  const allRows = useMemo<Row[]>(() => {
    const picked = raw.filter((r) => whereId === "ALL" || String(r.whereId) === whereId)
    const out: Row[] = picked.map((r) => {
      const m = r.m as any
      const qty = (Number(m.quantity) || 0) * r.factor
      const type = stock
        ? (m.type === "Usage" && m.sourceType === "Sale" ? STOCK_LABEL.Sale : STOCK_LABEL[m.type] ?? m.type)
        : HEAD_LABEL[m.type as MovementType] ?? m.type
      const parts = stock
        ? [m.groupName ? `for ${m.groupName}` : null, m.sourceType && m.sourceType !== "Sale" ? m.sourceType.replace(/([a-z])([A-Z])/g, "$1 $2") : null, m.notes]
        : [m.batchCode ? `batch ${m.batchCode}` : null, m.tagNumber ? `tag ${m.tagNumber}` : null, m.notes]
      const isOut = kind === "Deaths" ? false : qty < 0
      return {
        key: `${r.whereId}-${m.movementId}`, date: String(m.date).slice(0, 10), order: m.movementId, type,
        description: parts.filter(Boolean).join(" · ") || "—", where: r.where,
        in: kind === "Deaths" ? Math.abs(qty) : isOut ? 0 : qty, out: isOut ? -qty : 0, balance: 0,
        movementId: m.movementId, adjustable: stock && m.type === "Adjustment",
      }
    })
    out.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)
    let run = 0
    for (const r of out) { run += r.in - r.out; r.balance = run }
    return out
  }, [raw, whereId, stock, kind])

  const totals = useMemo(() => {
    const sum = (f: (r: Row) => boolean, side: "in" | "out") => allRows.filter(f).reduce((t, r) => t + r[side], 0)
    const adjIn = sum((r) => r.type === STOCK_LABEL.Adjustment || r.type === HEAD_LABEL.Correction, "in")
    const adjOut = sum((r) => r.type === STOCK_LABEL.Adjustment || r.type === HEAD_LABEL.Correction, "out")
    const totalIn = sum(() => true, "in")
    const totalOut = sum(() => true, "out")
    let mainIn: number, mainOut: number
    if (kind === "Animals") { mainIn = sum((r) => r.type === HEAD_LABEL.Intake, "in"); mainOut = sum((r) => r.type === HEAD_LABEL.Sale, "out") }
    else if (kind === "Deaths") { mainIn = sum((r) => r.type === HEAD_LABEL.Death, "in"); mainOut = sum((r) => r.type === HEAD_LABEL.Cull, "in") }
    else if (kind === "Eggs" || kind === "Milk") { mainIn = sum((r) => r.type === STOCK_LABEL.Produced, "in"); mainOut = sum((r) => r.type === STOCK_LABEL.Sale || r.type === STOCK_LABEL.Usage, "out") }
    else { mainIn = sum((r) => r.type !== STOCK_LABEL.Adjustment && r.type !== STOCK_LABEL.Opening, "in"); mainOut = sum((r) => r.type === STOCK_LABEL.Usage || r.type === STOCK_LABEL.InternalUse, "out") }
    const born = sum((r) => r.type === HEAD_LABEL.Birth, "in")
    const month = todayIso().slice(0, 7)
    return {
      onHand: allRows.length ? allRows[allRows.length - 1].balance : 0, totalIn, totalOut, adjIn, adjOut, mainIn, mainOut, born,
      last: allRows.length ? allRows[allRows.length - 1].date : null,
      thisMonth: allRows.filter((r) => r.date.slice(0, 7) === month).reduce((t, r) => t + r.in, 0),
      groupsHit: new Set(allRows.map((r) => r.where)).size,
    }
  }, [allRows, kind])

  // Breakdown: by type for stock and animals; by group (in) and by type (out) for deaths.
  const buckets = useMemo(() => {
    const make = (rows: Row[], side: "in" | "out", by: (r: Row) => string): FlowBucket[] => {
      const map = new Map<string, { amount: number; count: number }>()
      for (const r of rows) {
        const v = r[side]; if (v <= 0) continue
        const k = by(r); const cur = map.get(k) ?? { amount: 0, count: 0 }
        cur.amount += v; cur.count += 1; map.set(k, cur)
      }
      const total = [...map.values()].reduce((t, x) => t + x.amount, 0)
      const list = [...map.entries()].map(([label, x]) => ({ key: label, label, amount: x.amount, count: x.count, percent: total ? Math.round((x.amount / total) * 100) : 0 }))
        .sort((a, b) => b.amount - a.amount)
      // Percentages that add to exactly 100.
      const drift = 100 - list.reduce((t, b) => t + b.percent, 0)
      if (list.length && total) list[0].percent += drift
      return list
    }
    if (kind === "Deaths") return { in: make(allRows, "in", (r) => r.where), out: make(allRows, "in", (r) => r.type), inTitle: "Losses by group", outTitle: "Losses by type" }
    return { in: make(allRows, "in", (r) => r.type), out: make(allRows, "out", (r) => r.type), inTitle: `${spec.noun} in by source`, outTitle: `${spec.noun} out by use` }
  }, [allRows, kind, spec.noun])

  const types = useMemo(() => [...new Set(allRows.map((r) => r.type))].sort(), [allRows])
  const filtered = useMemo(() => {
    const q = descFilter.trim().toLowerCase()
    return allRows.filter((r) => (typeFilter === "ALL" || r.type === typeFilter)
      && (!q || `${r.description} ${r.where}`.toLowerCase().includes(q))
      && (!dateFrom || r.date >= dateFrom) && (!dateTo || r.date <= dateTo))
  }, [allRows, typeFilter, descFilter, dateFrom, dateTo])
  // Newest first unless a column is chosen.
  const sorted = useMemo(() => sortKey ? sortData(filtered, sortKey, sortDir, (x, k) => (x as unknown as Record<string, unknown>)[k]) : [...filtered].reverse(),
    [filtered, sortKey, sortDir])
  const pg = usePagination(sorted, TRACKER_PAGE_SIZE_DEFAULT)
  const onSort = (k: string) => { const n = toggleSort(k, sortKey, sortDir); setSortKey(n.key); setSortDir(n.direction) }
  const clearFilters = () => { setTypeFilter("ALL"); setDescFilter(""); setDateFrom(""); setDateTo(""); setSortKey(null); setSortDir(null) }

  const u = unit ?? ""
  const tiles: { label: string; value: string; cls: string }[] = kind === "Deaths" ? [
    { label: "Total lost", value: n0(totals.totalIn), cls: totals.totalIn > 0 ? "text-red-600" : "text-slate-900" },
    { label: "Died", value: n0(totals.mainIn), cls: "text-rose-700" },
    { label: "Culled", value: n0(totals.mainOut), cls: "text-amber-800" },
    { label: "Last death or cull", value: totals.last ? formatDateShort(totals.last) : "—", cls: "text-slate-600" },
    { label: "This month", value: n0(totals.thisMonth), cls: "text-rose-600" },
    { label: "Groups affected", value: String(totals.groupsHit), cls: "text-slate-800" },
    { label: "Records", value: String(allRows.length), cls: "text-slate-800" },
    { label: "Groups tracked", value: String(selected.length), cls: "text-slate-800" },
  ] : [
    { label: `${spec.noun} ${kind === "Animals" ? "now" : "on hand"}`, value: unit ? `${n0(totals.onHand)}` : "—", cls: totals.onHand < 0 ? "text-red-600" : "text-slate-900" },
    { label: spec.mainIn, value: n0(totals.mainIn), cls: "text-sky-700" },
    { label: kind === "Animals" ? "Born" : spec.mainOut, value: n0(kind === "Animals" ? totals.born : totals.mainOut), cls: kind === "Animals" ? "text-emerald-700" : "text-amber-800" },
    { label: "Last ledger event", value: totals.last ? formatDateShort(totals.last) : "—", cls: "text-slate-600" },
    { label: kind === "Animals" ? "Count corrections in" : `${spec.noun} in (adjustments)`, value: n0(totals.adjIn), cls: "text-emerald-700" },
    { label: kind === "Animals" ? "Count corrections out" : `${spec.noun} out (adjustments)`, value: n0(totals.adjOut), cls: "text-rose-600" },
    { label: `Total ${spec.noun.toLowerCase()} in`, value: n0(totals.totalIn), cls: "text-emerald-600" },
    { label: `Total ${spec.noun.toLowerCase()} out`, value: n0(totals.totalOut), cls: "text-red-600" },
  ]

  async function saveAdjustment() {
    const item = items.find((i) => String(i.itemId) === adj.itemId)
    const change = Number(adj.change)
    if (!item || !change) { toast({ title: "Choose the item and enter a change", variant: "destructive" }); return }
    setAdjSaving(true)
    try {
      await changeStock({ itemId: item.itemId, date: adj.date, type: "Adjustment", quantity: change, unitCost: null, notes: adj.description.trim() || null })
      toast({ title: "Adjustment saved" })
      setAdjOpen(false); setAdj({ itemId: "", date: todayIso(), change: "", description: "" })
      void load()
    } catch (e: any) { toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" }) }
    finally { setAdjSaving(false) }
  }

  const drillRows = drill ? allRows.filter((r) => (kind === "Deaths" ? (drill.direction === "in" ? r.where : r.type) : r.type) === drill.bucket.key
    && (kind === "Deaths" || (drill.direction === "in" ? r.in > 0 : r.out > 0))) : []
  const showBalance = !!unit

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 pb-16 lg:pb-4 min-w-0">
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 shrink-0 bg-amber-100 rounded-lg flex items-center justify-center"><BarChart3 className="w-5 h-5 text-amber-700" /></div>
                <div className="min-w-0">
                  <h1 className="text-xl sm:text-2xl font-bold text-slate-900">{spec.title}</h1>
                  <p className="text-sm text-slate-600">{spec.description}</p>
                </div>
              </div>
              <div className="flex gap-2 shrink-0">
                {places.length > 1 && (
                  <Select value={whereId} onValueChange={setWhereId}>
                    <SelectTrigger className="w-56 bg-white"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {new Set(places.map((p) => p.unit)).size === 1 && <SelectItem value="ALL">{stock ? "All items" : "All groups"}</SelectItem>}
                      {places.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
                <Button type="button" variant="outline" className="gap-2" disabled={refreshing || loading} onClick={() => { setRefreshing(true); void load() }}>
                  <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} /> Refresh
                </Button>
              </div>
            </div>

            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

            {loading ? (
              <Card className="bg-white"><CardContent className="py-12 text-center text-slate-600">Loading {spec.title.toLowerCase()}…</CardContent></Card>
            ) : (
              <>
                <Card className="border-amber-200 bg-amber-50/50">
                  <CardHeader className="pb-2">
                    <div className={cn("flex justify-between gap-4", isMobile && "flex-col")}>
                      <div>
                        <CardDescription>{spec.title}</CardDescription>
                        <CardTitle className="text-base font-semibold text-slate-800 mt-1">
                          {kind === "Deaths" ? "Animals lost" : kind === "Animals" ? "Estimated animals on the farm" : `Estimated ${spec.noun.toLowerCase()} inventory`}
                          {unit && kind !== "Deaths" ? ` (${unit})` : ""}
                        </CardTitle>
                      </div>
                      {stock && canAdjust && items.length > 0 && (
                        <Button type="button" variant="outline" size="sm" className="gap-1.5 shrink-0" onClick={() => {
                          setAdj({ itemId: whereId !== "ALL" ? whereId : String(items[0].itemId), date: todayIso(), change: "", description: "" }); setAdjOpen(true)
                        }}><Plus className="h-4 w-4" /> Add adjustment</Button>
                      )}
                      {kind === "Animals" && (
                        <Button asChild type="button" variant="outline" size="sm" className="gap-1.5 shrink-0">
                          <Link href="/livestock-head-count"><Plus className="h-4 w-4" /> Count animals</Link>
                        </Button>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className={cn("grid gap-4 min-w-0", isMobile ? "grid-cols-2" : "grid-cols-4")}>
                      {tiles.map((t) => (
                        <div key={t.label} className="min-w-0">
                          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{t.label}</div>
                          <div className={cn("mt-1 text-2xl font-bold tabular-nums", t.cls)}>{t.value}</div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-slate-500 mt-2">
                      {kind === "Deaths" ? "Deaths and culls are recorded on daily records and the group page."
                        : kind === "Animals" ? "Every head movement of every group. Use Count animals to correct a group after a head count."
                        : <>Every stock movement of these items. Use <strong>Add adjustment</strong> to align counts after a stocktake.</>}
                    </p>
                    {!unit && kind !== "Deaths" && <p className="text-xs text-amber-900 mt-2">These items use different units. Choose one item to see its balance.</p>}
                    {unit && totals.onHand < 0 && kind !== "Deaths" && (
                      <p className="text-xs text-amber-900 mt-2 rounded-md border border-amber-200 bg-amber-100/80 px-2 py-1.5">
                        A negative balance usually means more went out than was recorded coming in — check the dates, or add an adjustment.
                      </p>
                    )}
                  </CardContent>
                </Card>

                {(buckets.in.length > 0 || buckets.out.length > 0) && (
                  <div className="space-y-3">
                    <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Breakdown</h2>
                    <div className="grid gap-3 lg:grid-cols-2 items-start">
                      <FlowBreakdownCard title={buckets.inTitle} direction={kind === "Deaths" ? "out" : "in"} buckets={buckets.in}
                        total={buckets.in.reduce((t, b) => t + b.amount, 0)} fmtMoney={n0}
                        description="The whole ledger, so it breaks down the totals above rather than the filtered table below."
                        emptyText="Nothing yet." onSelect={(bucket) => setDrill({ bucket, direction: "in" })} />
                      <FlowBreakdownCard title={buckets.outTitle} direction="out" buckets={buckets.out}
                        total={buckets.out.reduce((t, b) => t + b.amount, 0)} fmtMoney={n0}
                        description={kind === "Deaths" ? "Died against culled." : `Every movement that took ${spec.noun.toLowerCase()} out.`}
                        emptyText="Nothing yet." onSelect={(bucket) => setDrill({ bucket, direction: "out" })} />
                    </div>
                  </div>
                )}

                <Card className="bg-white">
                  <CardHeader>
                    <CardTitle>{kind === "Deaths" ? "Deaths and culls" : `${spec.noun} ledger`}</CardTitle>
                    <CardDescription>Chronological ledger; filter the table below</CardDescription>
                    <div className={cn("grid gap-2 pt-3", isMobile ? "grid-cols-2" : "grid-cols-5")}>
                      <Select value={typeFilter} onValueChange={setTypeFilter}>
                        <SelectTrigger className={cn(isMobile && "col-span-2")}><SelectValue placeholder="Type" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ALL">All types</SelectItem>
                          {types.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Input placeholder="Description…" value={descFilter} onChange={(e) => setDescFilter(e.target.value)} className="col-span-2" />
                      <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label="From" />
                      <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label="To" />
                    </div>
                    <div className="pt-2"><Button type="button" variant="outline" size="sm" onClick={clearFilters}>Reset ledger filters</Button></div>
                  </CardHeader>
                  <CardContent>
                    {sorted.length === 0 ? (
                      <p className="text-slate-600 py-8 text-center text-sm">{allRows.length === 0 ? spec.empty : "No rows match these filters."}</p>
                    ) : isMobile && !showTableMobile ? (
                      <div className="space-y-3">
                        {pg.pageItems.map((row, idx) => (
                          <Collapsible key={row.key} defaultOpen className={cn("group w-full overflow-hidden rounded-xl border shadow-sm",
                            idx % 2 === 0 ? "border-amber-300 bg-amber-100" : "border-slate-200 bg-white")}>
                            <div className="px-2.5 py-3">
                              <CollapsibleTrigger asChild>
                                <div className="relative cursor-pointer">
                                  <ChevronDown className="absolute right-0 top-0 h-4 w-4 shrink-0 text-slate-400 transition-transform group-data-[state=open]:rotate-180" />
                                  <div className="flex flex-wrap items-center gap-2 pr-6">
                                    <span className="font-semibold text-slate-900">{formatDateShort(row.date)}</span>
                                    <Badge className="bg-amber-200 text-amber-900 hover:bg-amber-200">{row.type}</Badge>
                                  </div>
                                  <div className="mt-3 grid grid-cols-2 gap-2">
                                    <div className="rounded-lg border border-emerald-300 bg-emerald-100 px-3 py-2 shadow-sm">
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-900">{kind === "Deaths" ? "Lost" : "In"}</p>
                                      <p className="text-xl font-extrabold leading-tight text-emerald-800 tabular-nums">{row.in > 0 ? n0(row.in) : "—"}</p>
                                    </div>
                                    <div className="rounded-lg border border-red-300 bg-red-100 px-3 py-2 shadow-sm">
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-red-900">{kind === "Deaths" ? "Running total" : "Out"}</p>
                                      <p className="text-xl font-extrabold leading-tight text-red-800 tabular-nums">{kind === "Deaths" ? n0(row.balance) : row.out > 0 ? n0(row.out) : "—"}</p>
                                    </div>
                                  </div>
                                </div>
                              </CollapsibleTrigger>
                              <CollapsibleContent>
                                <div className="mt-4 space-y-2 border-t border-slate-200/70 pt-4 text-sm">
                                  <div><span className="text-slate-500">{stock ? "Item" : "Group"}</span> <span className="font-medium text-slate-900">{row.where}</span></div>
                                  <div><span className="text-slate-500">Description</span> <span className="font-medium text-slate-900">{row.description}</span></div>
                                  {showBalance && kind !== "Deaths" && <div><span className="text-slate-500">Balance</span> <span className="font-medium tabular-nums text-slate-900">{n0(row.balance)}</span></div>}
                                  {row.adjustable && canAdjust && (
                                    <Button type="button" variant="outline" size="sm" className="h-10 w-full bg-white text-red-600" onClick={() => setReversing(row)}>
                                      <Undo2 className="mr-2 h-4 w-4" /> Reverse adjustment
                                    </Button>
                                  )}
                                </div>
                              </CollapsibleContent>
                            </div>
                          </Collapsible>
                        ))}
                        <DataPagination {...pg.paginationProps} pageSizeOptions={TRACKER_PAGE_SIZE_OPTIONS} variant="records" />
                        <div className="rounded-lg border bg-slate-50/60 px-4 py-2">
                          <Button type="button" variant="ghost" size="sm" className="w-full text-slate-600" onClick={() => setShowTableMobile(true)}>
                            View table format <ChevronDown className="ml-1 h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {isMobile && (
                          <div className="-mx-4 -mt-4 mb-3 flex items-center justify-between gap-2 border-b bg-slate-50 px-4 py-2">
                            <span className="text-xs text-slate-600">Table view • Scroll for more</span>
                            <Button type="button" variant="ghost" size="sm" onClick={() => setShowTableMobile(false)}><ChevronUp className="mr-1 h-4 w-4" /> Cards</Button>
                          </div>
                        )}
                        <div className="overflow-x-auto pb-2">
                          <Table className="w-full min-w-[640px]">
                            <TableHeader>
                              <TableRow>
                                <SortableHeader label="Date" sortKey="date" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                                <SortableHeader label="Type" sortKey="type" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                                <SortableHeader label={stock ? "Item" : "Group"} sortKey="where" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                                <SortableHeader label="Description" sortKey="description" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                                <SortableHeader label={kind === "Deaths" ? "Lost" : "In"} sortKey="in" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                                {kind !== "Deaths" && <SortableHeader label="Out" sortKey="out" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />}
                                {(showBalance || kind === "Deaths") && <TableHead className="text-right">{kind === "Deaths" ? "Running total" : "Balance"}</TableHead>}
                                {stock && canAdjust && <TableHead className="w-10" />}
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {pg.pageItems.map((row) => (
                                <TableRow key={row.key}>
                                  <TableCell className="whitespace-nowrap">{formatDateShort(row.date)}</TableCell>
                                  <TableCell><Badge variant="outline">{row.type}</Badge></TableCell>
                                  <TableCell>{row.where}</TableCell>
                                  <TableCell className="max-w-[280px] truncate text-slate-600">{row.description}</TableCell>
                                  <TableCell className="text-right tabular-nums text-emerald-700">{row.in > 0 ? n0(row.in) : ""}</TableCell>
                                  {kind !== "Deaths" && <TableCell className="text-right tabular-nums text-red-600">{row.out > 0 ? n0(row.out) : ""}</TableCell>}
                                  {(showBalance || kind === "Deaths") && <TableCell className={cn("text-right tabular-nums font-semibold", row.balance < 0 && "text-red-600")}>{n0(row.balance)}</TableCell>}
                                  {stock && canAdjust && (
                                    <TableCell className="text-right">
                                      {row.adjustable && <Button size="sm" variant="ghost" title="Reverse adjustment" onClick={() => setReversing(row)}><Undo2 className="h-4 w-4 text-red-500" /></Button>}
                                    </TableCell>
                                  )}
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                        <DataPagination {...pg.paginationProps} pageSizeOptions={TRACKER_PAGE_SIZE_OPTIONS} variant="records" />
                      </>
                    )}
                  </CardContent>
                </Card>
              </>
            )}
          </div>
        </main>
      </div>

      {/* Add adjustment */}
      <Dialog open={adjOpen} onOpenChange={setAdjOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{spec.noun} adjustment</DialogTitle>
            <DialogDescription>Add or remove stock without a purchase or a daily record. A positive change adds to on-hand; a negative one takes away.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Item</Label>
              <Select value={adj.itemId} onValueChange={(v) => setAdj((p) => ({ ...p, itemId: v }))}>
                <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{items.map((i) => <SelectItem key={i.itemId} value={String(i.itemId)}>{i.name} · {n0(i.stock)} {i.unit}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2"><Label>Date</Label><Input type="date" max={todayIso()} value={adj.date} onChange={(e) => setAdj((p) => ({ ...p, date: e.target.value }))} /></div>
            <div className="space-y-2">
              <Label>Change ({items.find((i) => String(i.itemId) === adj.itemId)?.unit ?? "units"})</Label>
              <NumberInput step="any" placeholder="e.g. 50 or -20" value={adj.change} onChange={(e) => setAdj((p) => ({ ...p, change: e.target.value }))} />
            </div>
            <div className="space-y-2"><Label>Description (optional)</Label><Input placeholder="e.g. Stocktake correction" value={adj.description} onChange={(e) => setAdj((p) => ({ ...p, description: e.target.value }))} /></div>
            <Button type="button" className="bg-amber-700 hover:bg-amber-800" onClick={saveAdjustment} disabled={adjSaving}>
              {adjSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Rows behind one breakdown bucket */}
      <Dialog open={!!drill} onOpenChange={(o) => { if (!o) setDrill(null) }}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{drill?.bucket.label}</DialogTitle>
            <DialogDescription>{drill ? `${n0(drill.bucket.amount)}${unit ? ` ${unit}` : ""} · ${drill.bucket.count} movement(s)` : ""}</DialogDescription>
          </DialogHeader>
          <Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>{stock ? "Item" : "Group"}</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Quantity</TableHead></TableRow></TableHeader>
            <TableBody>
              {[...drillRows].reverse().map((r) => (
                <TableRow key={r.key}>
                  <TableCell className="whitespace-nowrap">{formatDateShort(r.date)}</TableCell>
                  <TableCell>{r.where}</TableCell>
                  <TableCell className="text-slate-600">{r.description}</TableCell>
                  <TableCell className="text-right tabular-nums">{n0(drill?.direction === "out" && kind !== "Deaths" ? r.out : r.in)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DialogContent>
      </Dialog>

      <PromptDialog
        open={!!reversing}
        onOpenChange={(o) => !o && setReversing(null)}
        title="Reverse this adjustment?"
        description="The stock goes back to what it was before. The row stays on the record, marked reversed."
        label="Why"
        confirmLabel="Reverse"
        confirmVariant="destructive"
        onSubmit={async (reason) => {
          if (!reversing?.movementId) return
          await reverseStockChange(reversing.movementId, reason)
          setReversing(null); toast({ title: "Adjustment reversed" }); void load()
        }}
      />
    </div>
  )
}
