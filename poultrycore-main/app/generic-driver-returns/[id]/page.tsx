"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import {
  ArrowLeft, Loader2, Truck, Receipt, Users, Package, Coins, ClipboardList, CheckCircle2,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getVehicleLoadings, getVehicleLoadingItems,
  getDriverReturns, getDriverReturnItems,
  getDriverReturnCustomerSales, getDriverReturnExpenses,
  type VehicleLoading, type VehicleLoadingItem,
  type DriverReturn, type DriverReturnItem,
  type DriverReturnCustomerSale, type DeliveryExpense,
} from "@/lib/api/generic-vehicle-loadings"
import {
  getDeliveryAssignments, type DeliveryAssignment,
} from "@/lib/api/generic-customer-orders"
import { useFmt, useCurrency } from "@/lib/currency"
import { fmtDateTime } from "@/lib/utils/company-datetime"

const STATUS_COLORS: Record<string, string> = {
  Loaded: "bg-blue-100 text-blue-700",
  Returned: "bg-amber-100 text-amber-700",
  Reconciled: "bg-green-100 text-green-700",
  Cancelled: "bg-slate-100 text-slate-700",
  Draft: "bg-slate-100 text-slate-600",
  Approved: "bg-green-100 text-green-700",
}

export default function GenericDeliveryRunDetailsPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const logout = useLogout()
  const gh = useFmt()
  const { symbol, showSymbol } = useCurrency()
  const cur = ""

  const loadingId = Number(params?.id)

  const [loading, setLoading] = useState<VehicleLoading | null>(null)
  const [items, setItems] = useState<VehicleLoadingItem[]>([])
  const [ret, setRet] = useState<DriverReturn | null>(null)
  const [retItems, setRetItems] = useState<DriverReturnItem[]>([])
  const [customerSales, setCustomerSales] = useState<DriverReturnCustomerSale[]>([])
  const [expenses, setExpenses] = useState<DeliveryExpense[]>([])
  const [assignments, setAssignments] = useState<DeliveryAssignment[]>([])
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    if (activeFarmType === null || activeFarmType === undefined) return
    if (activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    if (!loadingId || Number.isNaN(loadingId)) { router.replace("/generic-driver-returns"); return }
    void loadData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, loadingId])

  async function loadData() {
    if (!activeFarmId) return
    setBusy(true)
    try {
      const [allLoadings, allReturns, loadingItems] = await Promise.all([
        getVehicleLoadings(activeFarmId),
        getDriverReturns(activeFarmId),
        getVehicleLoadingItems(activeFarmId, loadingId).catch(() => []),
      ])
      const l = allLoadings.find(x => x.genericVehicleLoadingId === loadingId)
      if (!l) {
        toast({ title: "Delivery run not found", description: `Delivery run #${loadingId} not found.`, variant: "destructive" })
        setLoading(null)
        return
      }
      setLoading(l)
      setItems(loadingItems)

      // Fetch delivery assignments (order-based delivery)
      const da = await getDeliveryAssignments(activeFarmId, loadingId).catch(() => [])
      setAssignments(da)

      const forLoading = allReturns.filter(x => x.genericVehicleLoadingId === loadingId)
      const r =
        [...forLoading].sort((a, b) => {
          const ac = a.status === "Cancelled" ? 1 : 0
          const bc = b.status === "Cancelled" ? 1 : 0
          if (ac !== bc) return ac - bc
          return (b.genericDriverReturnId ?? 0) - (a.genericDriverReturnId ?? 0)
        })[0]
      setRet(r ?? null)
      if (r) {
        const [ri, cs, ex] = await Promise.all([
          getDriverReturnItems(activeFarmId, r.genericDriverReturnId).catch(() => []),
          getDriverReturnCustomerSales(activeFarmId, r.genericDriverReturnId).catch(() => []),
          getDriverReturnExpenses(activeFarmId, r.genericDriverReturnId).catch(() => []),
        ])
        setRetItems(ri as DriverReturnItem[]); setCustomerSales(cs as DriverReturnCustomerSale[]); setExpenses(ex as DeliveryExpense[])
      } else {
        setRetItems([]); setCustomerSales([]); setExpenses([])
      }
    } catch (e: any) {
      toast({ title: "Could not load delivery run", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  const totalExpectedCash = useMemo(
    () => items.reduce((s, it) => s + (it.expectedAmount ?? (it.quantityLoaded ?? 0) * (it.unitPrice ?? 0)), 0),
    [items],
  )
  const totalCollected =
    (ret?.cashCollected ?? 0) + (ret?.moMoCollected ?? 0) + (ret?.bankCollected ?? 0) + (ret?.creditSalesAmount ?? 0)
  const expensesTotal = expenses.reduce((s, e) => s + (e.amount ?? 0), 0)

  function printLoadingSheet() {
    if (!loading) return
    const w = window.open("", "_blank", "width=800,height=600")
    if (!w) return
    w.document.write(`<html><head><title>Loading Sheet — Run #${loading.genericVehicleLoadingId}</title>
      <style>body{font-family:sans-serif;padding:20px;max-width:800px;margin:0 auto}
      table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #ddd;padding:8px;text-align:left}
      th{background:#f5f5f5}.right{text-align:right}h1{font-size:22px}h2{font-size:16px;margin:16px 0 8px}
      .meta{color:#666;font-size:14px}.sig{margin-top:40px;display:flex;justify-content:space-between}
      .sig-box{border-top:1px solid #333;width:200px;padding-top:4px;text-align:center;font-size:12px}</style></head><body>
      <h1>CONSOLIDATED VEHICLE LOADING SHEET</h1>
      <p class="meta">Delivery Run #${loading.genericVehicleLoadingId} · ${new Date(loading.loadDate).toLocaleDateString()}</p>
      <table><tr><td><strong>Driver:</strong> ${loading.driverName ?? "—"}</td>
      <td><strong>Vehicle:</strong> ${loading.vehicleName ?? "—"}</td>
      <td><strong>Route:</strong> ${loading.routeName ?? "—"}</td></tr>
      <tr><td><strong>Opening Cash:</strong> ${gh(loading.openingCashWithDriver)}</td>
      <td colspan="2"><strong>Assistant:</strong> ${(loading as any).driverAssistantName ?? "—"}</td></tr></table>
      <h2>Products to Load</h2>
      <table><thead><tr><th>Product</th><th class="right">Quantity</th><th class="right">Unit Price</th><th class="right">Expected</th></tr></thead><tbody>
      ${items.map(it => `<tr><td>${it.productName ?? "Product"}</td><td class="right">${it.quantityLoaded}</td>
      <td class="right">${gh(it.unitPrice)}</td><td class="right">${gh((it.expectedAmount ?? (it.quantityLoaded ?? 0) * (it.unitPrice ?? 0)))}</td></tr>`).join("")}
      <tr style="font-weight:bold"><td>Total</td><td class="right">${items.reduce((s, i) => s + (i.quantityLoaded ?? 0), 0)}</td>
      <td></td><td class="right">${gh(totalExpectedCash)}</td></tr></tbody></table>
      ${assignments.length > 0 ? `<h2>Customer Orders (${assignments.length})</h2>
      <table><thead><tr><th>#</th><th>Customer</th><th>Order Ref</th><th class="right">Value</th><th>Address</th></tr></thead><tbody>
      ${assignments.map((a, i) => `<tr><td>${i + 1}</td><td>${a.customerName ?? "—"}</td><td>${a.orderReference ?? "—"}</td>
      <td class="right">${gh(a.plannedOrderValue)}</td><td>${a.deliveryAddress ?? "—"}</td></tr>`).join("")}
      </tbody></table>` : ""}
      <div class="sig"><div class="sig-box">Warehouse Officer</div><div class="sig-box">Driver</div><div class="sig-box">Date</div></div>
      </body></html>`)
    w.document.close()
    w.print()
  }

  function printDeliveryNotes() {
    if (!loading || assignments.length === 0) return
    const w = window.open("", "_blank", "width=800,height=600")
    if (!w) return
    w.document.write(`<html><head><title>Delivery Notes — Run #${loading.genericVehicleLoadingId}</title>
      <style>body{font-family:sans-serif;padding:20px;max-width:800px;margin:0 auto}
      table{width:100%;border-collapse:collapse;margin:12px 0}th,td{border:1px solid #ddd;padding:6px 8px;text-align:left}
      th{background:#f5f5f5;font-size:12px}.right{text-align:right}
      .note{page-break-after:always;border:2px solid #333;padding:16px;margin:16px 0}
      .note:last-child{page-break-after:auto}
      h2{font-size:18px;margin:0 0 8px}.meta{font-size:12px;color:#666}
      .label{font-weight:bold;font-size:12px}
      .sig{display:flex;justify-content:space-between;margin-top:30px}
      .sig-box{border-top:1px solid #333;width:180px;padding-top:4px;text-align:center;font-size:11px}</style></head><body>
      ${assignments.map((a, i) => `<div class="note">
      <h2>DELIVERY NOTE</h2>
      <p class="meta">Run #${loading.genericVehicleLoadingId} · Note ${i + 1} of ${assignments.length}</p>
      <table><tr><td><span class="label">Customer:</span> ${a.customerName ?? "—"}</td>
      <td><span class="label">Order:</span> ${a.orderReference ?? "#" + a.genericCustomerOrderId}</td></tr>
      <tr><td><span class="label">Address:</span> ${a.deliveryAddress ?? "—"}</td>
      <td><span class="label">Contact:</span> ${a.contactPerson ?? "—"} ${a.contactPhone ?? ""}</td></tr>
      <tr><td><span class="label">Driver:</span> ${loading.driverName ?? "—"}</td>
      <td><span class="label">Vehicle:</span> ${loading.vehicleName ?? "—"}</td></tr></table>
      <table><thead><tr><th>Product</th><th class="right">Assigned Qty</th>
      <th class="right">Delivered Qty</th><th class="right">Undelivered</th><th class="right">Unit Price</th></tr></thead>
      <tbody><tr><td colspan="5" style="color:#999;font-size:11px">Item details recorded on return</td></tr></tbody></table>
      <p><span class="label">Amount Due:</span> ${gh(a.plannedOrderValue)}</p>
      ${a.deliveryInstructions ? `<p><span class="label">Instructions:</span> <em>${a.deliveryInstructions}</em></p>` : ""}
      <div class="sig"><div class="sig-box">Customer Signature</div><div class="sig-box">Driver Signature</div><div class="sig-box">Date & Time</div></div>
      </div>`).join("")}
      </body></html>`)
    w.document.close()
    w.print()
  }

  function printDirectSalesSheet() {
    if (!loading) return
    const w = window.open("", "_blank", "width=800,height=600")
    if (!w) return
    // Calculate uncommitted stock
    const committedByProduct: Record<number, number> = {}
    assignments.forEach(a => {
      // Rough calculation from assignment quantities
      committedByProduct[0] = (committedByProduct[0] ?? 0) + (a.totalAssignedQuantity ?? 0)
    })
    w.document.write(`<html><head><title>Direct Sales Stock Sheet — Run #${loading.genericVehicleLoadingId}</title>
      <style>body{font-family:sans-serif;padding:20px;max-width:800px;margin:0 auto}
      table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #ddd;padding:8px;text-align:left}
      th{background:#f5f5f5}.right{text-align:right}h1{font-size:22px}.meta{color:#666;font-size:14px}
      .note{font-size:11px;color:#999;margin-top:20px}</style></head><body>
      <h1>DIRECT SALES STOCK SHEET</h1>
      <p class="meta">Run #${loading.genericVehicleLoadingId} · Driver: ${loading.driverName ?? "—"} · ${new Date(loading.loadDate).toLocaleDateString()}</p>
      <p class="meta">Products available for direct sales (uncommitted stock)</p>
      <table><thead><tr><th>Product</th><th class="right">Available Qty</th><th class="right">Unit Price</th>
      <th class="right">Expected Value</th><th>Customer</th><th class="right">Sold Qty</th><th class="right">Amount</th></tr></thead>
      <tbody>
      ${items.map(it => `<tr><td>${it.productName ?? "Product"}</td>
      <td class="right">${it.quantityLoaded}</td><td class="right">${gh(it.unitPrice)}</td>
      <td class="right">${gh((it.quantityLoaded ?? 0) * (it.unitPrice ?? 0))}</td>
      <td>_____________</td><td class="right">_____</td><td class="right">_________</td></tr>`).join("")}
      </tbody></table>
      <p class="note">Do not sell stock committed to customer orders from this sheet. Only uncommitted stock is available for direct sales.</p>
      </body></html>`)
    w.document.close()
    w.print()
  }

  function printManifest() {
    if (!loading || assignments.length === 0) return
    const w = window.open("", "_blank", "width=800,height=600")
    if (!w) return
    w.document.write(`<html><head><title>Delivery Manifest — Run #${loading.genericVehicleLoadingId}</title>
      <style>body{font-family:sans-serif;padding:20px;max-width:800px;margin:0 auto}
      table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #ddd;padding:8px;text-align:left}
      th{background:#f5f5f5}.right{text-align:right}h1{font-size:22px}.meta{color:#666;font-size:14px}
      .stop{border:2px solid #333;padding:12px;margin:12px 0;page-break-inside:avoid}
      .stop-header{font-weight:bold;font-size:14px;margin-bottom:8px}</style></head><body>
      <h1>CUSTOMER DELIVERY MANIFEST</h1>
      <p class="meta">Run #${loading.genericVehicleLoadingId} · Driver: ${loading.driverName ?? "—"} · Vehicle: ${loading.vehicleName ?? "—"} · ${new Date(loading.loadDate).toLocaleDateString()}</p>
      ${assignments.map((a, i) => `<div class="stop">
      <div class="stop-header">Stop ${i + 1}: ${a.customerName ?? "Customer"}</div>
      <table><tr><td><strong>Order:</strong> ${a.orderReference ?? "#" + a.genericCustomerOrderId}</td>
      <td><strong>Address:</strong> ${a.deliveryAddress ?? "—"}</td></tr>
      <tr><td><strong>Contact:</strong> ${a.contactPerson ?? "—"} ${a.contactPhone ?? ""}</td>
      <td><strong>Expected Payment:</strong> ${gh(a.plannedOrderValue)}</td></tr></table>
      ${a.deliveryInstructions ? `<p style="font-size:12px;color:#666"><em>${a.deliveryInstructions}</em></p>` : ""}
      <table><tr><td style="width:50%"><strong>Received by:</strong> _________________</td>
      <td><strong>Signature:</strong> _________________</td></tr></table>
      </div>`).join("")}
      </body></html>`)
    w.document.close()
    w.print()
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center gap-2">
            <Link href="/generic-driver-returns">
              <Button variant="ghost" size="sm" className="gap-1">
                <ArrowLeft className="h-4 w-4" /> Back to Deliveries
              </Button>
            </Link>
          </div>

          {busy ? (
            <Card><CardContent className="p-6 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading delivery run…</CardContent></Card>
          ) : !loading ? (
            <Card><CardContent className="p-6 text-slate-500">Delivery run not found.</CardContent></Card>
          ) : (
            <>
              {/* Header */}
              <div className="mb-4 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 shrink-0 bg-sky-100 rounded-lg flex items-center justify-center">
                    <Truck className="h-5 w-5 text-sky-600" />
                  </div>
                  <div className="min-w-0">
                    <h1 className="text-xl sm:text-2xl font-semibold text-slate-900">
                      Delivery run #{loading.genericVehicleLoadingId}
                    </h1>
                    <div className="text-xs sm:text-sm text-slate-500 flex flex-wrap gap-2">
                      <Badge className={STATUS_COLORS[loading.status] ?? ""}>{loading.status}</Badge>
                      <span>{fmtDateTime(loading.loadDate, loading)}</span>
                      {loading.driverName && <span>· Driver: <strong>{loading.driverName}</strong></span>}
                      {loading.vehicleName && <span>· {loading.vehicleName}</span>}
                      {loading.routeName && <span>· {loading.routeName}</span>}
                    </div>
                  </div>
                </div>
                <div className="flex gap-2 shrink-0">
                  <Button variant="outline" size="sm" onClick={printLoadingSheet} className="gap-1 text-xs">
                    <Package className="h-3 w-3" /> Loading Sheet
                  </Button>
                  {assignments.length > 0 && (
                    <>
                      <Button variant="outline" size="sm" onClick={printManifest} className="gap-1 text-xs">
                        <ClipboardList className="h-3 w-3" /> Manifest
                      </Button>
                      <Button variant="outline" size="sm" onClick={printDeliveryNotes} className="gap-1 text-xs">
                        <Receipt className="h-3 w-3" /> Delivery Notes
                      </Button>
                    </>
                  )}
                  <Button variant="outline" size="sm" onClick={printDirectSalesSheet} className="gap-1 text-xs">
                    <Coins className="h-3 w-3" /> Sales Sheet
                  </Button>
                </div>
              </div>

              {/* Summary cards */}
              <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-3">
                <SummaryCard label="Total loaded (qty)" value={items.reduce((s, it) => s + (it.quantityLoaded ?? 0), 0).toLocaleString()} />
                <SummaryCard label={`Expected${cur}`} value={gh(totalExpectedCash)} />
                <SummaryCard label={`Collected${cur}`} value={ret ? gh(totalCollected) : "—"} />
                <SummaryCard
                  label={(ret?.shortageAmount ?? 0) > 0 ? `Shortage${cur}` : `Overage${cur}`}
                  value={ret ? gh((ret.shortageAmount ?? 0) > 0 ? (ret.shortageAmount ?? 0) : (ret.overageAmount ?? 0)) : "—"}
                  tone={(ret?.shortageAmount ?? 0) > 0 ? "rose" : "green"}
                />
              </div>

              {/* Products loaded */}
              <Section title="Products loaded" icon={<Package className="h-4 w-4 text-slate-500" />}>
                {items.length === 0 ? (
                  <Empty>No item rows.</Empty>
                ) : (
                  <MobileCardList alwaysExpanded
                    striped
                    items={items}
                    getKey={(it) => it.genericVehicleLoadingItemId ?? 0}
                    primary={(it) => it.productName ?? `Product #${it.genericProductId}`}
                    secondary={(it) => <span>{it.quantityLoaded} qty · {gh(it.expectedAmount ?? (it.quantityLoaded ?? 0) * (it.unitPrice ?? 0))}</span>}
                    highlights={(it) => [
                      { label: "Loaded", value: it.quantityLoaded, accent: "blue" },
                      { label: `Expected${cur}`, value: gh(it.expectedAmount ?? (it.quantityLoaded ?? 0) * (it.unitPrice ?? 0)), accent: "emerald" },
                    ]}
                    details={(it) => [
                      { label: `Unit price${cur}`, value: gh(it.unitPrice) },
                    ]}
                    desktopTable={
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Product</TableHead>
                            <TableHead className="text-right">Loaded</TableHead>
                            <TableHead className="text-right">Unit price{cur}</TableHead>
                            <TableHead className="text-right">Expected{cur}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {items.map(it => (
                            <TableRow key={it.genericVehicleLoadingItemId}>
                              <TableCell className="font-medium">{it.productName ?? `Product #${it.genericProductId}`}</TableCell>
                              <TableCell className="text-right tabular-nums">{it.quantityLoaded}</TableCell>
                              <TableCell className="text-right tabular-nums">{gh(it.unitPrice)}</TableCell>
                              <TableCell className="text-right tabular-nums">{gh(it.expectedAmount ?? (it.quantityLoaded ?? 0) * (it.unitPrice ?? 0))}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    }
                  />
                )}
              </Section>

              {/* Assigned Customer Orders */}
              {assignments.length > 0 && (
                <Section title={`Customer Orders (${assignments.length})`} icon={<ClipboardList className="h-4 w-4 text-slate-500" />}>
                  <div className="space-y-2">
                    {assignments.map(da => (
                      <div key={da.genericDeliveryAssignmentId} className="border rounded-md p-3">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <div className="font-medium">{da.customerName ?? "Customer"}</div>
                          <div className="flex items-center gap-2">
                            <Badge className={
                              da.assignmentStatus === "Delivered" ? "bg-green-100 text-green-700" :
                              da.assignmentStatus === "PartiallyDelivered" ? "bg-orange-100 text-orange-700" :
                              da.assignmentStatus === "Failed" ? "bg-red-100 text-red-700" :
                              "bg-blue-100 text-blue-700"
                            }>{da.assignmentStatus}</Badge>
                            {da.generatedSaleId && (
                              <span className="text-xs text-sky-700">Sale #{da.generatedSaleId}</span>
                            )}
                          </div>
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap gap-3">
                          {da.orderReference && <span>Ref: {da.orderReference}</span>}
                          {da.deliveryAddress && <span>Addr: {da.deliveryAddress}</span>}
                          {da.contactPhone && <span>Tel: {da.contactPhone}</span>}
                          <span>Items: {da.itemCount}</span>
                          <span>Qty: {da.totalAssignedQuantity}</span>
                          <span>Value: {gh(da.plannedOrderValue)}</span>
                        </div>
                        {da.deliveryOutcome && (
                          <div className="mt-1 text-xs">
                            <span className="text-slate-500">Outcome:</span>{" "}
                            <span className={da.deliveryOutcome === "Full" ? "text-green-700 font-medium" : "text-orange-700 font-medium"}>{da.deliveryOutcome}</span>
                            {da.actualDeliveredValue > 0 && <span className="ml-2">Delivered: {gh(da.actualDeliveredValue)}</span>}
                            {da.customerPaymentAmount > 0 && <span className="ml-2">Paid: {gh(da.customerPaymentAmount)}</span>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </Section>
              )}

              {/* Reversal history banner */}
              {ret?.notes && /reversed by/i.test(ret.notes) && (
                <Card className="mb-4 border-amber-200 bg-amber-50">
                  <CardContent className="p-3 text-sm text-amber-900">
                    <div className="font-semibold mb-1">Reversal history</div>
                    <pre className="whitespace-pre-wrap text-xs font-mono">{ret.notes}</pre>
                  </CardContent>
                </Card>
              )}

              {/* Return summary + per-product reconciliation */}
              {ret ? (
                <>
                  <Section title="Return reconciliation" icon={<Receipt className="h-4 w-4 text-slate-500" />}>
                    <div className="mb-3 text-xs text-slate-600">
                      <Badge className={STATUS_COLORS[ret.status ?? ""] ?? ""}>{ret.status}</Badge>
                      <span className="ml-2">Return date: {fmtDateTime(ret.returnDate, ret)}</span>
                      {ret.approvedBy && <span className="ml-2">· Approved by {ret.approvedBy}</span>}
                      {ret.approvedAt && <span className="ml-2">at {String(ret.approvedAt).split(".")[0].replace("T", " ")}</span>}
                      {ret.salesPostingMode && ret.salesPostingMode !== "Detailed" && (
                        <span className="ml-2">· Posting: {ret.salesPostingMode}</span>
                      )}
                    </div>
                    {retItems.length > 0 ? (
                      <MobileCardList alwaysExpanded
                        striped
                        items={retItems}
                        getKey={(ri) => ri.genericDriverReturnItemId ?? 0}
                        primary={(ri) => ri.productName ?? `Product #${ri.genericProductId}`}
                        secondary={(ri) => <span>Sold {ri.quantitySold} · {gh(ri.expectedSales ?? (ri.quantitySold ?? 0) * (ri.unitPrice ?? 0))}</span>}
                        highlights={(ri) => [
                          { label: "Sold", value: ri.quantitySold, accent: "emerald" },
                          { label: "Returned", value: ri.quantityReturned, accent: "blue" },
                          { label: `Sales${cur}`, value: gh(ri.expectedSales ?? (ri.quantitySold ?? 0) * (ri.unitPrice ?? 0)), accent: "violet", wide: true },
                        ]}
                        details={(ri) => [
                          { label: "Loaded", value: ri.quantityLoaded },
                          { label: "Damaged", value: ri.quantityDamaged },
                          { label: `Unit price${cur}`, value: gh(ri.unitPrice) },
                        ]}
                        desktopTable={
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Product</TableHead>
                                <TableHead className="text-right">Loaded</TableHead>
                                <TableHead className="text-right">Sold</TableHead>
                                <TableHead className="text-right">Returned</TableHead>
                                <TableHead className="text-right">Damaged</TableHead>
                                <TableHead className="text-right">Unit price{cur}</TableHead>
                                <TableHead className="text-right">Sales{cur}</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {retItems.map(ri => (
                                <TableRow key={ri.genericDriverReturnItemId}>
                                  <TableCell className="font-medium">{ri.productName ?? `Product #${ri.genericProductId}`}</TableCell>
                                  <TableCell className="text-right tabular-nums">{ri.quantityLoaded}</TableCell>
                                  <TableCell className="text-right tabular-nums">{ri.quantitySold}</TableCell>
                                  <TableCell className="text-right tabular-nums">{ri.quantityReturned}</TableCell>
                                  <TableCell className="text-right tabular-nums">{ri.quantityDamaged}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(ri.unitPrice)}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(ri.expectedSales ?? (ri.quantitySold ?? 0) * (ri.unitPrice ?? 0))}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        }
                      />
                    ) : (
                      <div className="text-xs text-slate-500">No per-product breakdown available.</div>
                    )}
                  </Section>

                  {/* Money collected */}
                  <Section title={`Money collected${cur}`} icon={<Coins className="h-4 w-4 text-slate-500" />}>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {[
                        { label: "Cash", value: ret.cashCollected, tone: "" },
                        { label: "MoMo", value: ret.moMoCollected, tone: "" },
                        { label: "Bank", value: ret.bankCollected, tone: "" },
                        { label: "Credit sales", value: ret.creditSalesAmount, tone: (ret.creditSalesAmount ?? 0) > 0 ? "text-rose-600" : "" },
                        { label: "Driver float returned", value: ret.cashReturnedByDriver ?? 0, tone: "" },
                        { label: "Unaccounted cash", value: ret.shortageAmount ?? 0, tone: (ret.shortageAmount ?? 0) > 0 ? "text-rose-600" : "" },
                      ].map((m) => (
                        <div key={m.label} className="rounded-lg border border-slate-200 bg-white p-3">
                          <div className="text-xs text-slate-500">{m.label}</div>
                          <div className={`text-lg font-semibold tabular-nums ${m.tone}`}>{gh(m.value)}</div>
                        </div>
                      ))}
                    </div>
                  </Section>

                  {/* Customer breakdown */}
                  <Section title={`Customer sales breakdown (${customerSales.length})`} icon={<Users className="h-4 w-4 text-slate-500" />}>
                    {customerSales.length === 0 ? (
                      <Empty>Summary-only return — no per-customer breakdown was recorded.</Empty>
                    ) : (
                      <div className="space-y-3">
                        {customerSales.map((cs: any) => (
                          <div key={cs.genericDriverReturnCustomerSaleId} className="border rounded-md p-3">
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <div className="font-medium">
                                {cs.customerName ?? cs.customerLabel ?? "Walk-in"}
                              </div>
                              {cs.generatedSaleId ? (
                                <Link
                                  href={`/generic-sales?focus=${cs.generatedSaleId}`}
                                  className="text-xs text-sky-700 hover:underline"
                                >
                                  → Sale #{cs.generatedSaleId}
                                </Link>
                              ) : (
                                <span className="text-xs text-slate-500">No sale yet (Draft return)</span>
                              )}
                            </div>
                            <div className="border-t mt-2 pt-2 text-xs grid grid-cols-2 md:grid-cols-5 gap-2">
                              <div><span className="text-slate-500">Total:</span> <span className="font-semibold tabular-nums">{gh(cs.totalAmount)}</span></div>
                              <div><span className="text-slate-500">Cash:</span> <span className="tabular-nums">{gh(cs.cashPaid)}</span></div>
                              <div><span className="text-slate-500">MoMo:</span> <span className="tabular-nums">{gh(cs.moMoPaid)}</span></div>
                              <div><span className="text-slate-500">Bank:</span> <span className="tabular-nums">{gh(cs.bankPaid)}</span></div>
                              <div>
                                <span className="text-slate-500">Credit:</span>{" "}
                                <span className={`tabular-nums ${cs.creditAmount > 0 ? "text-rose-600 font-semibold" : ""}`}>{gh(cs.creditAmount)}</span>
                              </div>
                            </div>
                            {cs.notes && <div className="text-xs text-slate-600 mt-1 italic">&quot;{cs.notes}&quot;</div>}
                          </div>
                        ))}
                      </div>
                    )}
                  </Section>

                  {/* Expenses */}
                  <Section title={`Delivery expenses (${gh(expensesTotal)})`} icon={<Coins className="h-4 w-4 text-slate-500" />}>
                    {expenses.length === 0 ? (
                      <Empty>No delivery expenses logged.</Empty>
                    ) : (
                      <MobileCardList alwaysExpanded
                        striped
                        items={expenses}
                        getKey={(e: any) => e.genericDeliveryExpenseId ?? Math.random()}
                        primary={(e) => e.expenseCategory ?? "Other"}
                        secondary={(e) => (
                          <span>{gh(e.amount)}</span>
                        )}
                        highlights={(e) => [
                          { label: `Amount${cur}`, value: gh(e.amount), accent: "rose", wide: true },
                        ]}
                        details={(e) => [
                          { label: "Description", value: e.description ?? "—" },
                        ]}
                        desktopTable={
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Category</TableHead>
                                <TableHead className="text-right">Amount{cur}</TableHead>
                                <TableHead>Description</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {expenses.map((e: any) => (
                                <TableRow key={e.genericDeliveryExpenseId ?? Math.random()}>
                                  <TableCell>{e.expenseCategory}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(e.amount)}</TableCell>
                                  <TableCell className="text-slate-600">{e.description ?? "—"}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        }
                      />
                    )}
                  </Section>
                </>
              ) : (
                <Section title="Return reconciliation" icon={<Receipt className="h-4 w-4 text-slate-500" />}>
                  <Empty>No return recorded yet. {loading.status === "Loaded" && "Use the Record Return action on the Deliveries page."}</Empty>
                </Section>
              )}

              {/* Audit trail */}
              <Section title="Audit trail">
                <dl className="grid grid-cols-1 md:grid-cols-2 gap-y-1 gap-x-4 text-sm">
                  <Row label="Loading created" value={String(loading.loadDate).split("T")[0]} />
                  {loading.driverName && <Row label="Driver" value={loading.driverName} />}
                  {loading.vehicleName && <Row label="Vehicle" value={loading.vehicleName} />}
                  {loading.routeName && <Row label="Route" value={loading.routeName} />}
                  {loading.openingCashWithDriver ? <Row label="Opening cash float" value={gh(loading.openingCashWithDriver)} /> : null}
                  {ret?.createdBy && <Row label="Return created by" value={ret.createdBy} />}
                  {ret?.approvedBy && <Row label="Return approved by" value={ret.approvedBy} />}
                  {ret?.approvedAt && <Row label="Approved at" value={String(ret.approvedAt).split(".")[0].replace("T", " ")} />}
                  {loading.notes && <Row label="Loading notes" value={loading.notes} />}
                  {ret?.notes && <Row label="Return notes" value={ret.notes} />}
                </dl>
              </Section>
            </>
          )}
        </main>
      </div>
    </div>
  )
}

function SummaryCard({ label, value, tone }: { label: string; value: string; tone?: "rose" | "green" }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-slate-500">{label}</div>
        <div className={`text-xl font-semibold tabular-nums ${tone === "rose" ? "text-rose-600" : tone === "green" ? "text-emerald-600" : ""}`}>
          {value}
        </div>
      </CardContent>
    </Card>
  )
}

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="mb-4">
      <CardContent className="p-4">
        <div className="mb-3 flex items-center gap-2 font-medium text-slate-800">
          {icon} {title}
        </div>
        <div>{children}</div>
      </CardContent>
    </Card>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="text-xs text-slate-500 py-2">{children}</div>
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <>
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-slate-900 break-words">{value}</dd>
    </>
  )
}
