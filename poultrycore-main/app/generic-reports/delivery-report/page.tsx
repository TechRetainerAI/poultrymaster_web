"use client"

// Delivery report: driver performance, product sell-through and route
// profitability, one tab each. PDF and Excel follow the open tab.

import { useEffect, useMemo, useState } from "react"
import { MapPin, ShoppingBag, Users2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { useReportRange } from "@/components/generic/reports/report-parts"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import {
  getDriverReport, getProductDeliveryReport, getRouteReport,
  type GenericDriverReport, type GenericProductDeliveryReport, type GenericRouteReport,
} from "@/lib/api/generic"

type Tab = "drivers" | "products" | "routes"
const TABS: { id: Tab; label: string; icon: any }[] = [
  { id: "drivers", label: "By driver", icon: Users2 },
  { id: "products", label: "By product", icon: ShoppingBag },
  { id: "routes", label: "By route", icon: MapPin },
]
const rateCls = (n: number) => cn("font-semibold", n >= 80 ? "text-emerald-700" : n >= 50 ? "text-amber-600" : "text-red-600")
const ratio = (sold: number, loaded: number) => (loaded > 0 ? Math.round((sold / loaded) * 100) : null)
const total = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((a, r) => a + Number(f(r) || 0), 0)

export default function GenericDeliveryReportPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [tab, setTab] = useState<Tab>("drivers")
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [drivers, setDrivers] = useState<GenericDriverReport[]>([])
  const [products, setProducts] = useState<GenericProductDeliveryReport[]>([])
  const [routes, setRoutes] = useState<GenericRouteReport[]>([])

  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.allSettled([
      getDriverReport(range.from, range.to),
      getProductDeliveryReport(range.from, range.to),
      getRouteReport(range.from, range.to),
    ])
      .then(([d, p, r]) => {
        if (!alive) return
        setDrivers(d.status === "fulfilled" ? d.value : [])
        setProducts(p.status === "fulfilled" ? p.value : [])
        setRoutes(r.status === "fulfilled" ? r.value : [])
        const failed = [d, p, r].filter((x) => x.status === "rejected").length
        if (failed) setError(`${failed} of the three delivery tables could not be loaded.`)
      })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to])

  const q = search.trim().toLowerCase()
  const fDrivers = useMemo(() => drivers.filter((d) => !q || d.driverName.toLowerCase().includes(q)), [drivers, q])
  const fProducts = useMemo(() => products.filter((p) => !q || p.productName.toLowerCase().includes(q)), [products, q])
  const fRoutes = useMemo(() => routes.filter((r) => !q || r.route.toLowerCase().includes(q)), [routes, q])

  const driverCols = useMemo<GridColumn<GenericDriverReport>[]>(() => [
    { key: "driver", header: "Driver", value: (d) => d.driverName, primary: true },
    { key: "transport", header: "Transport", value: (d) => d.transportMode ?? "Car", render: (d) => <Badge className="bg-blue-100 text-blue-700 hover:bg-blue-100">{d.transportMode ?? "Car"}</Badge> },
    { key: "trips", header: "Trips", value: (d) => d.totalDeliveries, format: "int", total: "sum" },
    { key: "loaded", header: "Loaded", value: (d) => d.totalLoaded, format: "num", total: "sum" },
    { key: "sold", header: "Sold", value: (d) => d.totalSold, format: "num", total: "sum", cellClassName: "text-emerald-700" },
    { key: "returned", header: "Returned", value: (d) => d.totalReturned, format: "num", total: "sum" },
    { key: "damaged", header: "Damaged", value: (d) => d.totalDamaged, format: "num", total: "sum", cellClassName: "text-red-600" },
    { key: "short", header: "Short", value: (d) => d.totalShort, format: "num", total: "sum", cellClassName: "text-amber-600" },
    { key: "sales", header: "Sales", value: (d) => d.totalSales, format: "money", total: "sum", cellClassName: "font-semibold" },
    { key: "cash", header: "Cash", value: (d) => d.totalCashCollected, format: "money", total: "sum" },
    { key: "expenses", header: "Expenses", value: (d) => d.totalExpenses, format: "money", total: "sum", cellClassName: "text-red-600" },
    { key: "rate", header: "Rate", value: (d) => d.deliveryRate, format: "pct",
      total: (rows) => ratio(total(rows, (r) => r.totalSold), total(rows, (r) => r.totalLoaded)),
      render: (d) => <span className={rateCls(d.deliveryRate)}>{d.deliveryRate}%</span> },
    { key: "breakdown", header: "Trip status", noSort: true, screenOnly: true, value: () => null,
      render: (d) => (
        <div className="flex gap-1 flex-wrap">
          {d.loadedDeliveries > 0 && <Badge className="bg-slate-100 text-slate-700 hover:bg-slate-100 text-[10px]">{d.loadedDeliveries} loaded</Badge>}
          {d.inTransitDeliveries > 0 && <Badge className="bg-blue-100 text-blue-700 hover:bg-blue-100 text-[10px]">{d.inTransitDeliveries} on the road</Badge>}
          {d.deliveredDeliveries > 0 && <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100 text-[10px]">{d.deliveredDeliveries} delivered</Badge>}
          {d.reconciledDeliveries > 0 && <Badge className="bg-green-100 text-green-700 hover:bg-green-100 text-[10px]">{d.reconciledDeliveries} done</Badge>}
          {d.cancelledDeliveries > 0 && <Badge className="bg-amber-100 text-amber-700 hover:bg-amber-100 text-[10px]">{d.cancelledDeliveries} cancelled</Badge>}
        </div>
      ) },
  ], [])

  const productCols = useMemo<GridColumn<GenericProductDeliveryReport>[]>(() => [
    { key: "product", header: "Product", value: (p) => p.productName, primary: true },
    { key: "deliveries", header: "Deliveries", value: (p) => p.totalDeliveries, format: "int", total: "sum" },
    { key: "loaded", header: "Loaded", value: (p) => p.totalLoaded, format: "num", total: "sum" },
    { key: "sold", header: "Sold", value: (p) => p.totalSold, format: "num", total: "sum", cellClassName: "text-emerald-700" },
    { key: "returned", header: "Returned", value: (p) => p.totalReturned, format: "num", total: "sum" },
    { key: "damaged", header: "Damaged", value: (p) => p.totalDamaged, format: "num", total: "sum", cellClassName: "text-red-600" },
    { key: "short", header: "Short", value: (p) => p.totalShort, format: "num", total: "sum", cellClassName: "text-amber-600" },
    { key: "sales", header: "Sales", value: (p) => p.totalSales, format: "money", total: "sum", cellClassName: "font-semibold" },
    { key: "rate", header: "Sell-through", value: (p) => p.sellThroughRate, format: "pct",
      total: (rows) => ratio(total(rows, (r) => r.totalSold), total(rows, (r) => r.totalLoaded)),
      render: (p) => <span className={rateCls(p.sellThroughRate)}>{p.sellThroughRate}%</span> },
  ], [])

  const routeCols = useMemo<GridColumn<GenericRouteReport>[]>(() => [
    { key: "route", header: "Route", value: (r) => r.route, primary: true },
    { key: "deliveries", header: "Deliveries", value: (r) => r.totalDeliveries, format: "int", total: "sum" },
    { key: "loaded", header: "Loaded", value: (r) => r.totalLoaded, format: "num", total: "sum" },
    { key: "sold", header: "Sold", value: (r) => r.totalSold, format: "num", total: "sum" },
    { key: "sales", header: "Sales", value: (r) => r.totalSales, format: "money", total: "sum" },
    { key: "expenses", header: "Expenses", value: (r) => r.totalExpenses, format: "money", total: "sum", cellClassName: "text-red-600" },
    { key: "net", header: "Net revenue", value: (r) => r.netRevenue, format: "money", total: "sum",
      cellClassName: (r) => r.netRevenue >= 0 ? "text-emerald-700 font-semibold" : "text-red-600 font-semibold" },
  ], [])

  const driverGrid = useReportGrid(driverCols, fDrivers, { sort: { key: "sales", dir: "desc" }, totalsLabel: `Total · ${fDrivers.length} drivers` })
  const productGrid = useReportGrid(productCols, fProducts, { sort: { key: "sales", dir: "desc" }, totalsLabel: `Total · ${fProducts.length} products` })
  const routeGrid = useReportGrid(routeCols, fRoutes, { sort: { key: "net", dir: "desc" }, totalsLabel: `Total · ${fRoutes.length} routes` })

  const deliveries = total(drivers, (d) => d.totalDeliveries)
  const sales = total(drivers, (d) => d.totalSales)
  const expenses = total(drivers, (d) => d.totalExpenses)
  const rate = ratio(total(drivers, (d) => d.totalSold), total(drivers, (d) => d.totalLoaded)) ?? 0

  const title = `Delivery report: ${TABS.find((t) => t.id === tab)!.label.toLowerCase()}`
  const summaryCards = [
    { label: "Deliveries", value: deliveries.toLocaleString() },
    { label: "Sales", value: fmt(sales), accent: "green" as const },
    { label: "Expenses", value: fmt(expenses), accent: "rose" as const },
    { label: "Sell-through", value: `${rate}%` },
  ]

  return (
    <GenericReportShell
      title="Delivery report"
      description="Driver performance, product sell-through and route profit."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setSearch("")}
      filters={<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search driver, product, route" aria-label="Search driver, product or route"
        className="h-9 w-56 rounded-md border border-slate-300 bg-white px-2 text-sm" />}
      filterSummary={{ Search: search, Showing: TABS.find((t) => t.id === tab)!.label }}
      summary={<>
        <KpiTile label="Deliveries" value={deliveries.toLocaleString()} />
        <KpiTile label="Sales" value={fmt(sales)} tone="good" />
        <KpiTile label="Expenses" value={fmt(expenses)} tone={expenses > 0 ? "bad" : undefined} />
        <KpiTile label="Sell-through" value={`${rate}%`} hint="Sold ÷ loaded" />
      </>}
      pdf={() => (tab === "drivers" ? driverGrid : tab === "products" ? productGrid : routeGrid).pdf({ title, summaryCards, recordLabel: tab })}
      mobileCards={false}
    >
      <div className="mb-3 flex flex-wrap gap-1 print:hidden" role="tablist" aria-label="Delivery views">
        {TABS.map((t) => (
          <Button key={t.id} size="sm" role="tab" aria-selected={tab === t.id} variant={tab === t.id ? "default" : "outline"} onClick={() => setTab(t.id)}>
            <t.icon className="h-4 w-4 mr-1" /> {t.label}
          </Button>
        ))}
      </div>
      {tab === "drivers" && <ReportGrid grid={driverGrid} rowKey={(d) => d.driverName} caption={`Driver performance · ${drivers.length} drivers`} empty="No delivery data for this period." />}
      {tab === "products" && <ReportGrid grid={productGrid} rowKey={(p) => p.productName} caption={`Product sell-through · ${products.length} products`} empty="No reconciled deliveries in this period." />}
      {tab === "routes" && <ReportGrid grid={routeGrid} rowKey={(r) => r.route} caption={`Route profit · ${routes.length} routes`} empty="No reconciled deliveries in this period." />}
    </GenericReportShell>
  )
}
