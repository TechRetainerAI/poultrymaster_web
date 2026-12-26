"use client"

// 709: Batches & individual items (Advanced Inventory Tracking, Generic only).
// Tabs: Individual items (serial / VIN / IMEI search) · Batches (balances, expiring, expired,
// blocked) · Tracking check (totals vs batches vs items). Click a row for its detail: history,
// customers (recall trace), block / release, and cost + profit for users allowed to see costs.
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft, Boxes, Loader2, Hash, ShieldCheck } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getAllBatches, getTrackingCheck, searchUnits,
  type BatchRow, type BatchView, type InventoryUnit, type TrackingIssue,
} from "@/lib/api/generic-inventory-tracking"
import { BatchDetailDialog, UnitDetailDialog, unitStateLabel } from "@/components/generic/tracking/tracked-detail-dialogs"
import { OpeningImportDialog } from "@/components/generic/tracking/opening-import-dialog"

const qty = (n: number) => Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 3 })
const PAGE = 50

export default function GenericInventoryUnitsPage() {
  const router = useRouter()
  const logout = useLogout()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  useEffect(() => { if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard") }, [activeFarmType, router])

  const [tab, setTab] = useState<"items" | "batches" | "check">("items")
  const [productId, setProductId] = useState<number | null>(null)

  // items
  const [q, setQ] = useState("")
  const [inStock, setInStock] = useState(true)
  const [page, setPage] = useState(0)
  const [units, setUnits] = useState<{ total: number; rows: InventoryUnit[] }>({ total: 0, rows: [] })
  const [unitsBusy, setUnitsBusy] = useState(false)
  const [unitId, setUnitId] = useState<number | null>(null)

  // batches
  const [view, setView] = useState<BatchView>("all")
  const [bq, setBq] = useState("")
  const [batches, setBatches] = useState<BatchRow[]>([])
  const [batchesBusy, setBatchesBusy] = useState(false)
  const [batchId, setBatchId] = useState<number | null>(null)

  // check
  const [issues, setIssues] = useState<TrackingIssue[] | null>(null)
  const [importOpen, setImportOpen] = useState(false)

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const p = Number(sp.get("productId")); if (p) setProductId(p)
    const t = sp.get("tab"); if (t === "batches" || t === "items" || t === "check") setTab(t)
    const v = sp.get("view") as BatchView | null; if (v) setView(v)
  }, [])

  useEffect(() => {
    if (tab !== "items") return
    let live = true
    setUnitsBusy(true)
    const t = setTimeout(() => {
      searchUnits({ productId, search: q.trim() || undefined, owned: inStock || undefined, page, pageSize: PAGE })
        .then((r) => { if (live) setUnits(r) })
        .catch((e) => toast({ title: "Could not load items", description: e?.message, variant: "destructive" }))
        .finally(() => { if (live) setUnitsBusy(false) })
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [tab, q, inStock, page, productId]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadBatches = () => {
    setBatchesBusy(true)
    getAllBatches({ view, search: bq.trim() || undefined, productId })
      .then(setBatches)
      .catch((e) => toast({ title: "Could not load batches", description: e?.message, variant: "destructive" }))
      .finally(() => setBatchesBusy(false))
  }
  useEffect(() => {
    if (tab !== "batches") return
    const t = setTimeout(loadBatches, 250)
    return () => clearTimeout(t)
  }, [tab, view, bq, productId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab !== "check") return
    setIssues(null)
    getTrackingCheck().then(setIssues).catch((e) => toast({ title: "Could not run the check", description: e?.message, variant: "destructive" }))
  }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          <div className="mx-auto max-w-7xl space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <button onClick={() => router.back()} className="rounded-full p-1 transition hover:bg-slate-200" title="Go back">
                <ArrowLeft className="h-5 w-5 text-slate-600" />
              </button>
              <div className="min-w-0 flex-1">
                <h1 className="text-xl font-semibold text-slate-900">Batches &amp; Individual Items</h1>
                <p className="text-sm text-slate-500">Find any batch or individually tracked item, see where it went, and block a batch for a recall.</p>
              </div>
              {productId && <Button variant="outline" size="sm" onClick={() => setProductId(null)}>Show all items</Button>}
              <Button size="sm" onClick={() => setImportOpen(true)}>Import opening inventory</Button>
            </div>

            <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
              <TabsList>
                <TabsTrigger value="items"><Hash className="mr-1 h-4 w-4" />Individual items</TabsTrigger>
                <TabsTrigger value="batches"><Boxes className="mr-1 h-4 w-4" />Batches</TabsTrigger>
                <TabsTrigger value="check"><ShieldCheck className="mr-1 h-4 w-4" />Tracking check</TabsTrigger>
              </TabsList>

              <TabsContent value="items">
                <Card><CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <Input autoFocus className="max-w-sm" placeholder="Search serial / VIN / IMEI / item…" value={q}
                      onChange={(e) => { setQ(e.target.value); setPage(0) }} />
                    <label className="flex items-center gap-2 text-sm text-slate-600">
                      <input type="checkbox" checked={inStock} onChange={(e) => { setInStock(e.target.checked); setPage(0) }} /> In stock only
                    </label>
                    {unitsBusy && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
                    <span className="ml-auto text-xs text-slate-500">{units.total} item(s)</span>
                  </div>
                  <Table>
                    <TableHeader><TableRow>
                      <TableHead>Item</TableHead><TableHead>Identifier</TableHead><TableHead>Other identifiers</TableHead>
                      <TableHead>Condition</TableHead><TableHead>Belongs to</TableHead><TableHead>State</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {units.rows.length === 0 && !unitsBusy && (
                        <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-slate-500">No individually tracked items match.</TableCell></TableRow>
                      )}
                      {units.rows.map((u) => (
                        <TableRow key={u.unitId} className="cursor-pointer hover:bg-slate-50" onClick={() => setUnitId(u.unitId)}>
                          <TableCell className="font-medium">{u.productName}</TableCell>
                          <TableCell><span className="text-xs text-slate-500">{u.identifierLabel}</span> <span className="font-mono">{u.identifier}</span></TableCell>
                          <TableCell className="text-xs text-slate-600">{Object.entries(u.identifiers ?? {}).filter(([, v]) => v && v !== u.identifier).map(([k, v]) => `${k}: ${v}`).join(" · ") || "—"}</TableCell>
                          <TableCell className="text-xs">{u.condition ?? "—"}</TableCell>
                          <TableCell className="text-xs">{u.scope ?? "—"}</TableCell>
                          <TableCell><Badge variant="outline">{unitStateLabel(u)}</Badge></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {units.total > PAGE && (
                    <div className="flex items-center justify-end gap-2 text-sm">
                      <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                      <span>Page {page + 1} of {Math.ceil(units.total / PAGE)}</span>
                      <Button size="sm" variant="outline" disabled={(page + 1) * PAGE >= units.total} onClick={() => setPage((p) => p + 1)}>Next</Button>
                    </div>
                  )}
                </CardContent></Card>
              </TabsContent>

              <TabsContent value="batches">
                <Card><CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    {(["all", "expiring", "expired", "blocked"] as BatchView[]).map((v) => (
                      <Button key={v} size="sm" variant={view === v ? "default" : "outline"} onClick={() => setView(v)}>
                        {v === "all" ? "With stock" : v === "expiring" ? "Expiring soon" : v === "expired" ? "Expired" : "Blocked"}
                      </Button>
                    ))}
                    <Input className="ml-auto max-w-xs" placeholder="Search item or lot…" value={bq} onChange={(e) => setBq(e.target.value)} />
                    {batchesBusy && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
                  </div>
                  <Table>
                    <TableHeader><TableRow>
                      <TableHead>Item</TableHead><TableHead>Lot / batch</TableHead><TableHead>Manufacturer</TableHead>
                      <TableHead>Expiry</TableHead><TableHead className="text-right">On hand</TableHead><TableHead>Status</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {batches.length === 0 && !batchesBusy && (
                        <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-slate-500">No batches in this view.</TableCell></TableRow>
                      )}
                      {batches.map((b) => (
                        <TableRow key={b.batchId} className="cursor-pointer hover:bg-slate-50" onClick={() => setBatchId(b.batchId)}>
                          <TableCell className="font-medium">{b.productName}</TableCell>
                          <TableCell>{b.lotNumber ?? <span className="text-slate-500">{b.internalRef}</span>}{b.isPreTracking && <span className="ml-1 text-xs text-slate-400">(before tracking)</span>}</TableCell>
                          <TableCell className="text-xs">{b.manufacturer ?? "—"}</TableCell>
                          <TableCell className="text-xs">
                            {b.expiryDate ? String(b.expiryDate).slice(0, 10) : "—"}
                            {b.expired && <Badge className="ml-1 bg-red-100 text-red-800">Expired</Badge>}
                            {b.expiringSoon && <Badge className="ml-1 bg-amber-100 text-amber-800">{b.daysToExpiry} d</Badge>}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{qty(b.qtyOnHand)} {b.unit}</TableCell>
                          <TableCell>{b.status === "Blocked" ? <Badge className="bg-red-100 text-red-800" title={b.blockReason ?? ""}>Blocked</Badge> : <Badge variant="outline">Active</Badge>}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent></Card>
              </TabsContent>

              <TabsContent value="check">
                <Card><CardContent className="space-y-3 p-4">
                  <p className="text-sm text-slate-600">
                    Compares each tracked item&apos;s stock total with its batches and individual items, and looks for duplicate identifiers and records that do not add up.
                  </p>
                  {issues == null ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
                    : issues.length === 0 ? <p className="font-medium text-emerald-700">Everything agrees: no tracking issues found.</p>
                    : (
                      <Table>
                        <TableHeader><TableRow><TableHead>Item #</TableHead><TableHead>Issue</TableHead><TableHead>Detail</TableHead></TableRow></TableHeader>
                        <TableBody>
                          {issues.map((i, n) => (
                            <TableRow key={n}><TableCell>{i.productId}</TableCell><TableCell className="text-xs">{i.code}</TableCell><TableCell className="text-xs">{i.detail}</TableCell></TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                </CardContent></Card>
              </TabsContent>
            </Tabs>
          </div>
        </main>
      </div>
      <UnitDetailDialog unitId={unitId} onOpenChange={(o) => { if (!o) setUnitId(null) }} />
      <OpeningImportDialog open={importOpen} onOpenChange={setImportOpen} onPosted={() => { setPage(0); loadBatches() }} />
      <BatchDetailDialog batchId={batchId} onOpenChange={(o) => { if (!o) setBatchId(null) }} onChanged={loadBatches} />
    </div>
  )
}
