"use client"

// Livestock Deferred Inventory Cost -- poultry's page (app/poultry-deferred-costs):
// stock bought (or mixed, collected, counted in) that is NOT an expense yet,
// per purchase. Stock is costed FIFO (599), so each purchase shows what of it
// has been used, sold or lost (expensed) and what is still in stock (deferred),
// and every draw on it. Feed mixed from it is still stock, so still deferred.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ChevronDown, ChevronRight, Download, Hourglass, Search } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { getDeferredCost, type DeferredCost, type DeferredLot, type DeferredScope } from "@/lib/api/livestock"

const STATUS: Record<DeferredLot["status"], { label: string; cls: string }> = {
  Deferred: { label: "Still to expense", cls: "bg-amber-100 text-amber-800" },
  PartlyExpensed: { label: "Partly expensed", cls: "bg-blue-100 text-blue-700" },
  FullyExpensed: { label: "Fully expensed", cls: "bg-emerald-100 text-emerald-700" },
  NeedsChecking: { label: "Needs checking", cls: "bg-rose-100 text-rose-700" },
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <Card><CardContent className="p-4"><p className="text-xs font-medium uppercase tracking-wider text-slate-500 truncate">{label}</p><div className="text-lg sm:text-xl font-bold mt-1 text-slate-900">{value}</div>{hint && <p className="text-xs text-slate-500">{hint}</p>}</CardContent></Card>
}

export default function LivestockDeferredCostsPage() {
  const fmt = useFmt()
  const logout = useLogout()
  const { toast } = useToast()
  const [data, setData] = useState<DeferredCost | null>(null)
  const [scope, setScope] = useState<DeferredScope>("open")
  const [category, setCategory] = useState("all")
  const [search, setSearch] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [purchasesOnly, setPurchasesOnly] = useState(false)
  const [open, setOpen] = useState<Set<number>>(new Set())

  const load = useCallback(async () => {
    try { setData(await getDeferredCost({ scope, from, to, purchasesOnly })) }
    catch (e: any) { toast({ title: "Could not load", description: e?.message ?? String(e), variant: "destructive" }) }
  }, [scope, from, to, purchasesOnly, toast])
  useEffect(() => { load() }, [load])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (data?.rows ?? []).filter((r) => (category === "all" || r.category === category)
      && (!q || [r.itemName, r.purchaseNumber ?? "", r.supplierName ?? ""].some((x) => x.toLowerCase().includes(q))))
  }, [data, category, search])
  const categories = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.category))].sort(), [data])
  const pg = usePagination(rows, 15)

  const exportCsv = () => {
    const head = ["Purchase", "Item", "Supplier", "Date", "Bought", "Remaining", "Unit", "Original cost", "Expensed", "Deferred", "Status"]
    const lines = rows.map((r) => [r.purchaseNumber ?? r.source, r.itemName, r.supplierName ?? "", r.date, r.quantity, r.remainingQuantity, r.unit, r.originalCost, r.expensed, r.deferred, STATUS[r.status].label])
    const csv = [head, ...lines].map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n")
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = "livestock-deferred-inventory-cost.csv"; a.click()
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <div className="flex items-end justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><Hourglass className="h-6 w-6 text-amber-700" /> Deferred inventory cost</h1>
              <p className="text-sm text-slate-500 max-w-3xl">
                Feed, medicine and other stock bought but <strong>not yet an expense</strong>. A purchase becomes an expense as it is used,
                sold or lost — oldest stock first — so a big feed purchase does not make one month look expensive.
              </p>
            </div>
            <Button variant="outline" onClick={exportCsv}><Download className="h-4 w-4 mr-1" /> CSV</Button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Deferred inventory cost" value={fmt(data?.summary.deferred ?? 0)} hint={`${data?.summary.deferredCount ?? 0} purchase(s) still in stock`} />
            <Stat label="Expensed" value={fmt(data?.summary.expensed ?? 0)} hint="Used, sold or lost" />
            <Stat label="Fully expensed" value={String(data?.summary.fullyExpensedCount ?? 0)} />
            <Stat label="Needs checking" value={String(data?.summary.needsChecking ?? 0)} hint="More used than was ever bought" />
          </div>
          <Card><CardContent className="p-3 flex flex-wrap gap-2 items-center">
            <Select value={scope} onValueChange={(v) => setScope(v as DeferredScope)}>
              <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="open">Still to expense</SelectItem><SelectItem value="expensed">Fully expensed</SelectItem>
                <SelectItem value="check">Needs checking</SelectItem><SelectItem value="all">All</SelectItem></SelectContent>
            </Select>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All categories</SelectItem>{categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input className="pl-10" placeholder="Search item, purchase, supplier…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Input type="date" className="w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <Input type="date" className="w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
            <div className="flex items-center gap-2"><Switch id="dc-p" checked={purchasesOnly} onCheckedChange={setPurchasesOnly} /><Label htmlFor="dc-p" className="text-sm">Purchases only</Label></div>
          </CardContent></Card>
          <Card><CardContent className="p-0 overflow-x-auto">
            {!data ? <p className="p-6 text-sm text-slate-500">Loading…</p> : rows.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">Nothing here.</p> : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead className="w-8" /><TableHead>Purchase</TableHead><TableHead>Item</TableHead><TableHead>Supplier</TableHead><TableHead>Purchased</TableHead>
                  <TableHead className="text-right">Remaining</TableHead><TableHead className="text-right">Original cost</TableHead><TableHead className="text-right">Expensed</TableHead>
                  <TableHead className="text-right">Deferred</TableHead><TableHead>Status</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {pg.pageItems.map((r) => (
                    <Fragment key={r.lotId}>
                      <TableRow>
                        <TableCell><Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setOpen((s) => { const n = new Set(s); n.has(r.lotId) ? n.delete(r.lotId) : n.add(r.lotId); return n })}>
                          {open.has(r.lotId) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</Button></TableCell>
                        <TableCell className="font-medium">{r.purchaseId ? <Link className="text-amber-800 hover:underline" href={`/livestock-purchases/${r.purchaseId}`}>{r.purchaseNumber ?? `#${r.purchaseId}`}</Link> : r.source}</TableCell>
                        <TableCell>{r.itemName}<div className="text-xs text-slate-500">{r.category}</div></TableCell>
                        <TableCell>{r.supplierName ?? "—"}</TableCell>
                        <TableCell className="whitespace-nowrap">{formatDateShort(r.date)}<div className="text-xs text-slate-500">{Number(r.quantity).toLocaleString()} {r.unit} × {fmt(r.unitCost)}</div></TableCell>
                        <TableCell className="text-right tabular-nums">{Number(r.remainingQuantity).toLocaleString()} {r.unit}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(r.originalCost)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(r.expensed)}</TableCell>
                        <TableCell className="text-right tabular-nums font-semibold text-amber-800">{fmt(r.deferred)}</TableCell>
                        <TableCell><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", STATUS[r.status].cls)}>{STATUS[r.status].label}</span></TableCell>
                      </TableRow>
                      {open.has(r.lotId) && (
                        <TableRow className="hover:bg-transparent"><TableCell colSpan={10} className="bg-slate-50/70 p-3">
                          {r.draws.length === 0 ? <p className="text-xs text-slate-500">Nothing used from this purchase yet — all of it is still in stock.</p> : (
                            <Table>
                              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Source</TableHead><TableHead className="text-right">Quantity drawn</TableHead>
                                <TableHead className="text-right">Unit cost</TableHead><TableHead className="text-right">Cost</TableHead><TableHead>Outcome</TableHead></TableRow></TableHeader>
                              <TableBody>
                                {r.draws.map((d) => (
                                  <TableRow key={d.drawId}>
                                    <TableCell>{formatDateShort(d.date)}</TableCell>
                                    <TableCell>{d.source}{d.notes ? <span className="text-xs text-slate-500"> · {d.notes}</span> : null}</TableCell>
                                    <TableCell className="text-right tabular-nums">{Number(d.quantity).toLocaleString()} {r.unit}</TableCell>
                                    <TableCell className="text-right tabular-nums">{fmt(d.unitCost)}</TableCell>
                                    <TableCell className="text-right tabular-nums">{fmt(d.cost)}</TableCell>
                                    <TableCell>{d.outcome}</TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          )}
                        </TableCell></TableRow>
                      )}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            )}
            {rows.length > 0 && <DataPagination {...pg.paginationProps} variant="records" />}
          </CardContent></Card>
        </main>
      </div>
    </div>
  )
}
