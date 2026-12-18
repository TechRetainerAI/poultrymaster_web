"use client"

// Driver collection report for Generic deliveries (copy of /water-driver-report).
// Built from the delivery runs and their APPROVED returns: per-driver money
// totals, then one row per driver × product with loaded / sold / returned /
// damaged and the sales value.

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { usePagination } from "@/hooks/use-pagination"
import { BarChart3, Loader2, RefreshCw } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getVehicleLoadings, getDriverReturns, getDriverReturnItems,
  type DriverReturnItem,
} from "@/lib/api/generic-vehicle-loadings"
import { getDrivers, type GenericDriver } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"
import { PeriodSelect } from "@/components/ui/period-select"
import { periodToRange, type PeriodKey } from "@/lib/date-ranges"
import { reportDefaultPeriod } from "@/lib/reports/report-period-defaults"

type TotalsRow = {
  driverKey: string
  driverName: string | null
  deliveryRuns: number
  reconciledRuns: number
  cashCollected: number
  moMoCollected: number
  bankCollected: number
  creditSales: number
  shortage: number
  overage: number
}

type DetailRow = {
  driverKey: string
  driverName: string | null
  genericProductId: number
  productName: string | null
  quantityLoaded: number
  quantitySold: number
  quantityReturned: number
  quantityDamaged: number
  expectedCash: number
  salesValue: number
}

const inRange = (iso: string | null | undefined, from: string, to: string) => {
  const d = (iso ?? "").slice(0, 10)
  return !!d && (!from || d >= from) && (!to || d <= to)
}

export default function GenericDriverCollectionReportPage() {
  const router = useRouter()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const logout = useLogout()
  const gh = useFmt()
  const cur = ""

  const [defPeriod] = useState<PeriodKey>(() => reportDefaultPeriod("last30"))
  const def = periodToRange(defPeriod) ?? periodToRange("last30")!
  const [fromDate, setFromDate] = useState(def.from)
  const [toDate, setToDate] = useState(def.to)
  const [period, setPeriod] = useState<PeriodKey>(defPeriod)
  const [driverId, setDriverId] = useState<number>(0) // 0 = all drivers

  const [drivers, setDrivers] = useState<GenericDriver[]>([])
  const [totals, setTotals] = useState<TotalsRow[]>([])
  const [detail, setDetail] = useState<DetailRow[]>([])
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    if (activeFarmType === null || activeFarmType === undefined) return
    if (activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    if (!farmId) return
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, farmId])

  async function load(fromOverride?: string, toOverride?: string) {
    const from = fromOverride ?? fromDate
    const to = toOverride ?? toDate
    setBusy(true)
    try {
      const [ds, loadings, returns] = await Promise.all([
        getDrivers().catch(() => [] as GenericDriver[]),
        getVehicleLoadings(farmId),
        getDriverReturns(farmId),
      ])
      setDrivers(ds)
      const keyOf = (id?: number | null, name?: string | null) => id ? `d${id}` : `n${name ?? ""}`
      const wanted = (id?: number | null) => !driverId || id === driverId

      const runs = loadings.filter(l => l.status !== "Cancelled" && inRange(l.loadDate, from, to) && wanted(l.genericDriverId))
      const approved = returns.filter(r => r.status === "Approved" && inRange(r.returnDate, from, to) && wanted(r.genericDriverId))

      const t = new Map<string, TotalsRow>()
      const row = (key: string, name: string | null) => {
        let x = t.get(key)
        if (!x) {
          x = { driverKey: key, driverName: name, deliveryRuns: 0, reconciledRuns: 0, cashCollected: 0, moMoCollected: 0, bankCollected: 0, creditSales: 0, shortage: 0, overage: 0 }
          t.set(key, x)
        }
        return x
      }
      for (const l of runs) {
        const x = row(keyOf(l.genericDriverId, l.driverName), l.driverName ?? null)
        x.deliveryRuns += 1
        if (l.status === "Reconciled") x.reconciledRuns += 1
      }
      for (const r of approved) {
        const x = row(keyOf(r.genericDriverId, r.driverName), r.driverName ?? null)
        x.cashCollected += r.cashCollected ?? 0
        x.moMoCollected += r.moMoCollected ?? 0
        x.bankCollected += r.bankCollected ?? 0
        x.creditSales += r.creditSalesAmount ?? 0
        x.shortage += r.shortageAmount ?? 0
        x.overage += r.overageAmount ?? 0
      }

      const itemLists = await Promise.all(approved.map(r =>
        getDriverReturnItems(farmId, r.genericDriverReturnId).catch(() => [] as DriverReturnItem[])))
      const d = new Map<string, DetailRow>()
      approved.forEach((r, i) => {
        const dk = keyOf(r.genericDriverId, r.driverName)
        for (const it of itemLists[i]) {
          const k = `${dk}|${it.genericProductId}`
          let x = d.get(k)
          if (!x) {
            x = { driverKey: dk, driverName: r.driverName ?? null, genericProductId: it.genericProductId, productName: it.productName ?? null,
                  quantityLoaded: 0, quantitySold: 0, quantityReturned: 0, quantityDamaged: 0, expectedCash: 0, salesValue: 0 }
            d.set(k, x)
          }
          x.quantityLoaded += it.quantityLoaded ?? 0
          x.quantitySold += it.quantitySold ?? 0
          x.quantityReturned += it.quantityReturned ?? 0
          x.quantityDamaged += it.quantityDamaged ?? 0
          x.expectedCash += (it.quantityLoaded ?? 0) * (it.unitPrice ?? 0)
          x.salesValue += it.expectedSales ?? (it.quantitySold ?? 0) * (it.unitPrice ?? 0)
        }
      })

      setTotals(Array.from(t.values()).sort((a, b) => (a.driverName ?? "Unassigned").localeCompare(b.driverName ?? "Unassigned")))
      setDetail(Array.from(d.values()))
    } catch (e: any) {
      toast({ title: "Could not load driver report", description: e?.message ?? String(e), variant: "destructive" })
      setTotals([]); setDetail([])
    } finally {
      setBusy(false)
    }
  }

  const flatDetail = useMemo(() => [...detail].sort((a, b) =>
    (a.driverName ?? "Unassigned").localeCompare(b.driverName ?? "Unassigned")
    || (a.productName ?? "").localeCompare(b.productName ?? ""),
  ), [detail])
  const pgDetail = usePagination(flatDetail)

  const headline = useMemo(() => totals.length === 0 ? null : totals.reduce(
    (acc, t) => ({
      runs: acc.runs + t.deliveryRuns, cash: acc.cash + t.cashCollected, momo: acc.momo + t.moMoCollected,
      bank: acc.bank + t.bankCollected, credit: acc.credit + t.creditSales, shortage: acc.shortage + t.shortage,
    }),
    { runs: 0, cash: 0, momo: 0, bank: 0, credit: 0, shortage: 0 },
  ), [totals])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
              <BarChart3 className="h-6 w-6 text-sky-600" /> Driver collection report
            </h1>
          </div>

          <Card className="mb-4">
            <CardContent className="p-3 flex flex-wrap items-end gap-3">
              <PeriodSelect
                value={period}
                onChange={(p, range) => {
                  setPeriod(p)
                  if (range) { setFromDate(range.from); setToDate(range.to); void load(range.from, range.to) }
                }}
              />
              <div><Label className="text-xs">From</Label>
                <Input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPeriod("custom") }} className="w-40" />
              </div>
              <div><Label className="text-xs">To</Label>
                <Input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPeriod("custom") }} className="w-40" />
              </div>
              <div><Label className="text-xs">Driver</Label>
                <Select value={String(driverId)} onValueChange={(v) => setDriverId(Number(v))}>
                  <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">— all drivers —</SelectItem>
                    {drivers.filter(d => d.isActive).map(d => (
                      <SelectItem key={d.genericDriverId} value={String(d.genericDriverId)}>{d.driverName}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={() => load()} disabled={busy} className="gap-1">
                <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Refresh
              </Button>
            </CardContent>
          </Card>

          {busy ? (
            <Card><CardContent className="p-6 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading report…</CardContent></Card>
          ) : totals.length === 0 ? (
            <Card><CardContent className="p-8 text-center text-slate-500">No delivery activity in this period.</CardContent></Card>
          ) : (
            <>
              {headline && (
                <div className="mb-4 grid grid-cols-2 md:grid-cols-6 gap-3">
                  <Stat label="Delivery runs" value={String(headline.runs)} />
                  <Stat label={`Cash${cur}`} value={gh(headline.cash)} />
                  <Stat label={`MoMo${cur}`} value={gh(headline.momo)} />
                  <Stat label={`Bank${cur}`} value={gh(headline.bank)} />
                  <Stat label={`Credit${cur}`} value={gh(headline.credit)} />
                  <Stat label={`Shortage${cur}`} value={gh(headline.shortage)} tone={headline.shortage > 0 ? "rose" : undefined} />
                </div>
              )}

              <Card className="mb-4">
                <CardContent className="p-0">
                  <MobileCardList
                    striped
                    items={totals}
                    defaultOpen
                    getKey={(t) => t.driverKey}
                    primary={(t) => t.driverName ?? "Unassigned"}
                    secondary={(t) => (<><span>{t.deliveryRuns} runs</span><span>·</span><span>Cash {gh(t.cashCollected)}</span></>)}
                    highlights={(t) => [
                      { label: `Cash${cur}`, value: gh(t.cashCollected), accent: "emerald" },
                      { label: `Shortage${cur}`, value: gh(t.shortage), accent: t.shortage > 0 ? "rose" : "slate" },
                    ]}
                    details={(t) => [
                      { label: "Runs", value: t.deliveryRuns },
                      { label: "Reconciled", value: t.reconciledRuns },
                      { label: `MoMo${cur}`, value: gh(t.moMoCollected) },
                      { label: `Bank${cur}`, value: gh(t.bankCollected) },
                      { label: `Credit${cur}`, value: gh(t.creditSales) },
                      { label: `Overage${cur}`, value: <span className={t.overage > 0 ? "text-emerald-600 font-semibold" : ""}>{gh(t.overage)}</span> },
                    ]}
                    desktopTable={
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Driver</TableHead>
                              <TableHead className="text-right">Runs</TableHead>
                              <TableHead className="text-right">Reconciled</TableHead>
                              <TableHead className="text-right">Cash{cur}</TableHead>
                              <TableHead className="text-right">MoMo{cur}</TableHead>
                              <TableHead className="text-right">Bank{cur}</TableHead>
                              <TableHead className="text-right">Credit{cur}</TableHead>
                              <TableHead className="text-right">Shortage{cur}</TableHead>
                              <TableHead className="text-right">Overage{cur}</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {totals.map(t => (
                              <TableRow key={t.driverKey}>
                                <TableCell className="font-medium">{t.driverName ?? "Unassigned"}</TableCell>
                                <TableCell className="text-right tabular-nums">{t.deliveryRuns}</TableCell>
                                <TableCell className="text-right tabular-nums">{t.reconciledRuns}</TableCell>
                                <TableCell className="text-right tabular-nums">{gh(t.cashCollected)}</TableCell>
                                <TableCell className="text-right tabular-nums">{gh(t.moMoCollected)}</TableCell>
                                <TableCell className="text-right tabular-nums">{gh(t.bankCollected)}</TableCell>
                                <TableCell className="text-right tabular-nums">{gh(t.creditSales)}</TableCell>
                                <TableCell className={`text-right tabular-nums ${t.shortage > 0 ? "text-rose-600 font-semibold" : ""}`}>{gh(t.shortage)}</TableCell>
                                <TableCell className={`text-right tabular-nums ${t.overage > 0 ? "text-emerald-600 font-semibold" : ""}`}>{gh(t.overage)}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    }
                  />
                </CardContent>
              </Card>

              <Card className="mb-4">
                <CardContent className="p-0">
                  <div className="px-4 pt-4 font-medium text-slate-800">Deliveries</div>
                  {flatDetail.length === 0 ? (
                    <div className="p-6 text-sm text-slate-500">No approved returns in this period.</div>
                  ) : (
                    <MobileCardList
                      striped
                      items={pgDetail.pageItems}
                      pagination={pgDetail.paginationProps}
                      defaultOpen
                      getKey={(r) => `${r.driverKey}-${r.genericProductId}`}
                      primary={(r) => `${r.driverName ?? "Unassigned"} · ${r.productName ?? `Product #${r.genericProductId}`}`}
                      secondary={(r) => (<><span>{r.quantitySold}/{r.quantityLoaded} sold</span><span>·</span><span>{gh(r.salesValue)}</span></>)}
                      highlights={(r) => [
                        { label: "Loaded", value: r.quantityLoaded, accent: "blue" },
                        { label: "Sold", value: r.quantitySold, accent: "emerald" },
                        { label: `Expected${cur}`, value: gh(r.expectedCash), accent: "violet", wide: true },
                      ]}
                      details={(r) => [
                        { label: "Driver", value: r.driverName ?? "Unassigned" },
                        { label: "Product", value: r.productName ?? `Product #${r.genericProductId}` },
                        { label: "Returned", value: r.quantityReturned },
                        { label: "Damaged", value: r.quantityDamaged },
                        { label: `Sales${cur}`, value: gh(r.salesValue) },
                      ]}
                      desktopTable={
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Driver</TableHead>
                                <TableHead>Product</TableHead>
                                <TableHead className="text-right">Loaded</TableHead>
                                <TableHead className="text-right">Sold</TableHead>
                                <TableHead className="text-right">Returned</TableHead>
                                <TableHead className="text-right">Damaged</TableHead>
                                <TableHead className="text-right">Expected{cur}</TableHead>
                                <TableHead className="text-right">Sales{cur}</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {pgDetail.pageItems.map((r, i) => (
                                <TableRow key={`${r.driverKey}-${r.genericProductId}-${i}`}>
                                  <TableCell className="font-medium">{r.driverName ?? "Unassigned"}</TableCell>
                                  <TableCell>{r.productName ?? `Product #${r.genericProductId}`}</TableCell>
                                  <TableCell className="text-right tabular-nums">{r.quantityLoaded}</TableCell>
                                  <TableCell className="text-right tabular-nums">{r.quantitySold}</TableCell>
                                  <TableCell className="text-right tabular-nums">{r.quantityReturned}</TableCell>
                                  <TableCell className="text-right tabular-nums">{r.quantityDamaged}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(r.expectedCash)}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(r.salesValue)}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      }
                    />
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </main>
      </div>
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "rose" }) {
  return (
    <Card>
      <CardContent className="p-3">
        <div className="text-xs text-slate-500">{label}</div>
        <div className={`text-lg font-semibold tabular-nums ${tone === "rose" ? "text-rose-600" : ""}`}>{value}</div>
      </CardContent>
    </Card>
  )
}
