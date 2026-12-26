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
  ArrowLeft, Loader2, Truck, Receipt, Users, Package, Coins, Printer,
} from "lucide-react"
import { PrintRunDocumentsDialog } from "@/components/generic/deliveries/print-run-documents-dialog"
import { AddOrderToRunDialog, UnloadOrderDialog, type AddOrderMode } from "@/components/generic/deliveries/loaded-run-changes"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getVehicleLoadings, getVehicleLoadingItems, getDriverReturns,
  getDriverReturnItems, getDriverReturnCustomerSales, getDriverReturnExpenses, parseCustomerSaleItems,
  type DriverReturn, type VehicleLoading, type VehicleLoadingItem,
  type DriverReturnItem, type DriverReturnCustomerSale, type DeliveryExpense,
} from "@/lib/api/generic-vehicle-loadings"
import { getCustomers, type GenericCustomer } from "@/lib/api/generic"
import { fulfillDeliveryAssignment, cancelDeliveryAssignment } from "@/lib/api/generic-customer-orders"
import {
  OrderOutcomeCard, loadOrderOutcomes, outcomeProblems, toOutcomeInput, type OrderOutcomeRow,
} from "@/components/generic/deliveries/order-outcome-card"
import { useFmt, useCurrency } from "@/lib/currency"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { LineTrackingControl, useLineTracking } from "@/components/generic/tracking/line-tracking-control"
import { DriverReturnTrackingControl } from "@/components/generic/tracking/driver-return-tracking"

const LOAD_STATUS: Record<string, string> = {
  Loaded: "bg-blue-100 text-blue-700",
  Returned: "bg-amber-100 text-amber-700",
  Reconciled: "bg-green-100 text-green-700",
  Cancelled: "bg-slate-100 text-slate-700",
  Draft: "bg-slate-100 text-slate-600",
  Approved: "bg-green-100 text-green-700",
}

export default function GenericDeliveryRunDetailsPage() {
  const params = useParams<{ id: string }>()
  // 707: batches / items named on each loading line (draft runs only)
  const lineTrk = useLineTracking("loading", Number(params?.id) || null)
  const router = useRouter()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const logout = useLogout()
  const gh = useFmt()
  // Column-header / Stat-card unit suffix. Hardcoding " (GHC)" leaked the
  // currency symbol even when the user toggled "Show currency symbol" off in
  // setup (and was always wrong when the currency wasn't GHC). Drive it from
  // the same store fmtMoney reads so labels and values flip together.
  const { symbol, showSymbol } = useCurrency()
  // James (2026-05-30): currency symbols belong on the *values* (driven by
  // fmtMoney + the showCurrencySymbol toggle), never duplicated into the
  // column header. Force empty so headers stay clean regardless of toggle.
  const cur = ""

  // The :id segment is a VehicleLoadingId — that's the canonical "delivery
  // run" identifier. The return (if any) links back via its VehicleLoadingId.
  const loadingId = Number(params?.id)

  const [loading, setLoading] = useState<VehicleLoading | null>(null)
  const [items, setItems] = useState<VehicleLoadingItem[]>([])
  const [ret, setRet] = useState<DriverReturn | null>(null)
  const [retItems, setRetItems] = useState<DriverReturnItem[]>([])
  const [customerSales, setCustomerSales] = useState<DriverReturnCustomerSale[]>([])
  // 715: which tracked items / batches came back (Draft returns can change it)
  const retTrk = useLineTracking("driver-return", ret?.genericDriverReturnId ?? null)
  const [expenses, setExpenses] = useState<DeliveryExpense[]>([])
  const [busy, setBusy] = useState(true)
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  // 694: customer-order stops on this run
  const [orders, setOrders] = useState<OrderOutcomeRow[]>([])
  const [savingOrder, setSavingOrder] = useState<number | null>(null)
  const [printOpen, setPrintOpen] = useState(false)
  // 696: changes while the vehicle is out
  const [addMode, setAddMode] = useState<AddOrderMode | null>(null)
  const [unloadRow, setUnloadRow] = useState<OrderOutcomeRow | null>(null)

  useEffect(() => {
    if (activeFarmType === null || activeFarmType === undefined) return
    if (activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    if (!loadingId || Number.isNaN(loadingId)) { router.replace("/generic-deliveries"); return }
    if (!farmId) return
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, loadingId, farmId])

  async function load() {
    setBusy(true)
    try {
      // No direct getById on the list endpoints — pull all and filter.
      // Cheap given the dev datasets; can be replaced with /vehicle-loadings/{id}
      // direct fetch later if needed.
      const [allLoadings, allReturns, loadingItems, cust] = await Promise.all([
        getVehicleLoadings(farmId),
        getDriverReturns(farmId),
        getVehicleLoadingItems(farmId, loadingId).catch(() => []),
        getCustomers().catch(() => [] as GenericCustomer[]),
      ])
      setCustomers(cust)
      const l = allLoadings.find(x => x.genericVehicleLoadingId === loadingId)
      if (!l) {
        toast({ title: "Delivery run not found", description: `Delivery run #${loadingId} not found in the list. It may have been deleted.`, variant: "destructive" })
        setLoading(null)
        return
      }
      setLoading(l)
      setItems(loadingItems)
      loadOrderOutcomes(farmId, loadingId).then(setOrders).catch(() => setOrders([]))

      // A loading can have several returns over its life (an original that was
      // reversed/cancelled, plus the active one). Show the CURRENT return —
      // prefer a non-Cancelled status, then the most-recent (highest id) — so the
      // page matches the expense/source link that points here.
      const forLoading = allReturns.filter(x => x.genericVehicleLoadingId === loadingId)
      const r =
        [...forLoading].sort((a, b) => {
          const ac = a.status === "Cancelled" ? 1 : 0
          const bc = b.status === "Cancelled" ? 1 : 0
          if (ac !== bc) return ac - bc // non-Cancelled first
          return (b.genericDriverReturnId ?? 0) - (a.genericDriverReturnId ?? 0) // latest first
        })[0]
      setRet(r ?? null)
      if (r) {
        const [ri, cs, ex] = await Promise.all([
          getDriverReturnItems(farmId, r.genericDriverReturnId).catch(() => []),
          getDriverReturnCustomerSales(farmId, r.genericDriverReturnId).catch(() => []),
          getDriverReturnExpenses(farmId, r.genericDriverReturnId).catch(() => []),
        ])
        setRetItems(ri); setCustomerSales(cs); setExpenses(ex)
      } else {
        setRetItems([]); setCustomerSales([]); setExpenses([])
      }
    } catch (e: any) {
      toast({ title: "Could not load delivery run", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  // Derived display values. "Cost / bag" not relevant for delivery; we surface
  // bag accounting + cash reconciliation.
  const totalExpectedCash = useMemo(
    () => items.reduce((s, it) => s + (it.expectedAmount ?? it.quantityLoaded * it.unitPrice), 0) || (loading?.totalExpectedSales ?? 0),
    [items, loading],
  )
  const totalCollected =
    (ret?.cashCollected ?? 0) + (ret?.moMoCollected ?? 0) + (ret?.bankCollected ?? 0) + (ret?.creditSalesAmount ?? 0)
  const expensesTotal = expenses.filter(e => e.isApproved).reduce((s, e) => s + e.amount, 0)

  // Outcomes can be recorded while the vehicle is out (run Loaded, return not approved).
  const canRecordOutcomes = loading?.status === "Loaded" && ret?.status !== "Approved"
  // 696: orders can be added / taken off / moved only while the run is out and no return is recorded
  const canChangeRun = loading?.status === "Loaded" && (!ret || ret.status === "Cancelled")

  async function saveOutcome(row: OrderOutcomeRow) {
    const problem = outcomeProblems(row)
    if (problem) return toast({ title: "Check this order", description: problem, variant: "destructive" })
    setSavingOrder(row.assignmentId)
    try {
      const input = toOutcomeInput(row)
      await fulfillDeliveryAssignment(farmId, row.assignmentId, { ...input, deliveryDate: new Date().toISOString() })
      toast({ title: "Outcome saved", description: "The sale is posted when the driver return is approved." })
      setOrders(await loadOrderOutcomes(farmId, loadingId))
    } catch (e: any) {
      toast({ title: "Could not save the outcome", description: e?.message, variant: "destructive" })
    } finally { setSavingOrder(null) }
  }

  async function takeOffRun(row: OrderOutcomeRow) {
    setSavingOrder(row.assignmentId)
    try {
      await cancelDeliveryAssignment(farmId, row.assignmentId)
      toast({ title: "Order taken off the run" })
      await load()
    } catch (e: any) {
      toast({ title: "Could not take the order off", description: e?.message, variant: "destructive" })
    } finally { setSavingOrder(null) }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center gap-2">
            <Link href="/generic-deliveries">
              <Button variant="ghost" size="sm" className="gap-1">
                <ArrowLeft className="h-4 w-4" /> Back to Deliveries
              </Button>
            </Link>
            {loading && (
              <Button variant="outline" size="sm" className="gap-1 ml-auto" onClick={() => setPrintOpen(true)}>
                <Printer className="h-4 w-4" /> Print delivery documents
              </Button>
            )}
          </div>
          <PrintRunDocumentsDialog loading={loading} open={printOpen} onOpenChange={setPrintOpen} onSaved={() => void load()} />
          {loading && addMode && (
            <AddOrderToRunDialog loading={loading} mode={addMode} open={!!addMode}
              onOpenChange={(o) => { if (!o) setAddMode(null) }} onDone={() => void load()} />
          )}
          <UnloadOrderDialog assignmentId={unloadRow?.assignmentId ?? null} customerName={unloadRow?.customerName ?? "this customer"}
            open={!!unloadRow} onOpenChange={(o) => { if (!o) setUnloadRow(null) }} onDone={() => void load()} />

          {busy ? (
            <Card><CardContent className="p-6 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading delivery run…</CardContent></Card>
          ) : !loading ? (
            <Card><CardContent className="p-6 text-slate-500">Delivery run not found.</CardContent></Card>
          ) : (
            <>
              {/* Header */}
              <div className="mb-4 flex items-start gap-3">
                <div className="w-10 h-10 shrink-0 bg-sky-100 rounded-lg flex items-center justify-center">
                  <Truck className="h-5 w-5 text-sky-600" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-xl sm:text-2xl font-semibold text-slate-900">
                    Delivery run #{loading.genericVehicleLoadingId}
                  </h1>
                  <div className="text-xs sm:text-sm text-slate-500 flex flex-wrap gap-2">
                    <Badge className={LOAD_STATUS[loading.status] ?? ""}>{loading.status}</Badge>
                    <span>{fmtDateTime(loading.loadDate, loading)}</span>
                    {loading.driverName && <span>· Driver: <strong>{loading.driverName}</strong></span>}
                    {loading.vehicleName && <span>· {loading.vehicleName}</span>}
                    {loading.routeName && <span>· {loading.routeName}</span>}
                  </div>
                </div>
              </div>

              {/* Summary cards */}
              <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-3">
                <SummaryCard label="Total loaded " value={items.reduce((s, it) => s + it.quantityLoaded, 0).toLocaleString()} />
                <SummaryCard label={`Expected${cur}`} value={gh(totalExpectedCash)} />
                <SummaryCard label={`Collected${cur}`} value={ret ? gh(totalCollected) : "—"} />
                <SummaryCard
                  label={(ret?.shortageAmount ?? 0) > 0 ? `Shortage${cur}` : `Overage${cur}`}
                  value={ret ? gh((ret.shortageAmount ?? 0) > 0 ? (ret.shortageAmount ?? 0) : (ret.overageAmount ?? 0)) : "—"}
                  tone={(ret?.shortageAmount ?? 0) > 0 ? "rose" : "green"}
                />
              </div>

              {canChangeRun && (
                <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                  <span className="text-slate-600 flex-1 min-w-[200px]">The vehicle is out. You can still add a customer order or take one off.</span>
                  <Button size="sm" variant="outline" onClick={() => setAddMode({ kind: "add" })}>Add a customer order</Button>
                </div>
              )}

              {/* Products loaded */}
              <Section title="Products loaded" icon={<Package className="h-4 w-4 text-slate-500" />}>
                {items.length === 0 ? (
                  <Empty>No products on this run.</Empty>
                ) : (
                  <MobileCardList alwaysExpanded
                    striped
                    items={items}
                    getKey={(it) => it.genericVehicleLoadingItemId ?? 0}
                    primary={(it) => it.productName ?? `Product #${it.genericProductId}`}
                    secondary={(it) => <span>{it.quantityLoaded} · {gh(it.expectedAmount ?? it.quantityLoaded * it.unitPrice)}</span>}
                    highlights={(it) => [
                      { label: "Loaded ", value: it.quantityLoaded, accent: "blue" },
                      { label: `Expected${cur}`, value: gh(it.expectedAmount ?? it.quantityLoaded * it.unitPrice), accent: "emerald" },
                    ]}
                    details={(it) => [
                      { label: `Unit price${cur}`, value: gh(it.unitPrice) },
                    ]}
                    desktopTable={
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Product</TableHead>
                            <TableHead>For</TableHead>
                            <TableHead className="text-right">Loaded </TableHead>
                            <TableHead className="text-right">Unit price{cur}</TableHead>
                            <TableHead className="text-right">Expected{cur}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {items.map(it => (
                            <TableRow key={it.genericVehicleLoadingItemId}>
                              <TableCell className="font-medium">
                                {it.productName ?? `Product #${it.genericProductId}`}
                                {it.projectName && <div className="text-xs font-normal text-slate-500">{it.projectName}</div>}
                                {it.genericVehicleLoadingItemId && it.genericProductId && (
                                  <LineTrackingControl kind="loading" lineId={it.genericVehicleLoadingItemId}
                                    line={lineTrk.lines[it.genericVehicleLoadingItemId]} productId={it.genericProductId}
                                    productName={it.productName ?? "Item"} unit={it.unit || "units"} required={Number(it.quantityLoaded) || 0}
                                    readOnly={loading.status !== "Draft"} onSaved={lineTrk.reload} />
                                )}
                              </TableCell>
                              <TableCell className="text-xs text-slate-600">{it.loadPurpose === "Order" ? (it.notes ?? "Customer order") : "Direct sales"}</TableCell>
                              <TableCell className="text-right tabular-nums">{it.quantityLoaded}</TableCell>
                              <TableCell className="text-right tabular-nums">{gh(it.unitPrice)}</TableCell>
                              <TableCell className="text-right tabular-nums">{gh(it.expectedAmount ?? it.quantityLoaded * it.unitPrice)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    }
                  />
                )}
              </Section>

              {/* 694: customer orders on this run — record each stop's outcome while the
                  vehicle is out; the sales are posted when the return is approved. */}
              {orders.length > 0 && (
                <Section title={`Customer orders (${orders.length})`} icon={<Users className="h-4 w-4 text-slate-500" />}>
                  <div className="space-y-5">
                    {orders.map((r, i) => {
                      const editable = canRecordOutcomes && !r.posted
                      return (
                        <div key={r.assignmentId} className="space-y-2">
                          <OrderOutcomeCard row={r} index={i} readOnly={!editable}
                            onChange={(next) => setOrders(rows => rows.map(x => x.assignmentId === next.assignmentId ? next : x))} />
                          <div className="flex justify-end gap-2">
                            {loading.status === "Draft" && (
                              <Button size="sm" variant="outline" disabled={savingOrder === r.assignmentId} onClick={() => takeOffRun(r)}>Take off this run</Button>
                            )}
                            {canChangeRun && !r.posted && (
                              <>
                                <Button size="sm" variant="outline" onClick={() => setUnloadRow(r)}>Take off this run</Button>
                                <Button size="sm" variant="outline" onClick={() => setAddMode({
                                  kind: "reassign", fromAssignmentId: r.assignmentId, fromOrderId: r.orderId, fromName: r.customerName,
                                  fromItemIds: r.lines.map(l => l.itemId),
                                })}>Move to another order</Button>
                              </>
                            )}
                            {editable && (
                              <Button size="sm" disabled={savingOrder === r.assignmentId} onClick={() => saveOutcome(r)}>
                                {savingOrder === r.assignmentId ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
                                {r.recorded ? "Update outcome" : "Save outcome"}
                              </Button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </Section>
              )}

              {/* Prompt 2 Part 1 §2 — explicit reversal history banner.
                  spDriverReturn_Reverse stamps the Notes field with
                  "Reversed by X. Reason: Y" — surface it visibly instead of
                  burying it in the audit-trail card. */}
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
                      <Badge className={LOAD_STATUS[ret.status ?? ""] ?? ""}>{ret.status}</Badge>
                      <span className="ml-2">Return date: {fmtDateTime(ret.returnDate, ret)}</span>
                      {ret.approvedBy && <span className="ml-2">· Approved by {ret.approvedBy}</span>}
                      {ret.approvedAt && <span className="ml-2">at {ret.approvedAt.split(".")[0].replace("T", " ")}</span>}
                    </div>
                    {retItems.length > 0 ? (
                      <MobileCardList alwaysExpanded
                        striped
                        items={retItems}
                        getKey={(ri) => ri.genericDriverReturnItemId ?? 0}
                        primary={(ri) => ri.productName ?? `Product #${ri.genericProductId}`}
                        secondary={(ri) => <span>Sold {ri.quantitySold} · {gh(ri.expectedSales ?? ri.quantitySold * ri.unitPrice)}</span>}
                        highlights={(ri) => [
                          { label: "Sold", value: ri.quantitySold, accent: "emerald" },
                          { label: "Returned", value: ri.quantityReturned, accent: "blue" },
                          { label: `Sales${cur}`, value: gh(ri.expectedSales ?? ri.quantitySold * ri.unitPrice), accent: "violet", wide: true },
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
                                  <TableCell className="font-medium">
                                    {ri.productName ?? `Product #${ri.genericProductId}`}
                                    {ri.genericDriverReturnItemId != null && (
                                      <DriverReturnTrackingControl loadingId={loadingId} lineId={ri.genericDriverReturnItemId}
                                        line={retTrk.lines[ri.genericDriverReturnItemId]} productId={ri.genericProductId}
                                        productName={ri.productName ?? `Product #${ri.genericProductId}`}
                                        cameBack={(ri.quantityReturned ?? 0) + (ri.orderReturned ?? 0)}
                                        editable={ret.status === "Draft"} onSaved={retTrk.reload} />
                                    )}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">{ri.quantityLoaded}</TableCell>
                                  <TableCell className="text-right tabular-nums">{ri.quantitySold}</TableCell>
                                  <TableCell className="text-right tabular-nums">{ri.quantityReturned}</TableCell>
                                  <TableCell className="text-right tabular-nums">{ri.quantityDamaged}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(ri.unitPrice)}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(ri.expectedSales ?? ri.quantitySold * ri.unitPrice)}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        }
                      />
                    ) : (
                      <div className="text-xs text-slate-500">Totals: sold {ret.totalQuantitySold}, returned {ret.totalQuantityReturned}, damaged {ret.totalQuantityDamaged}.</div>
                    )}

                  </Section>

                  {/* N4/N9: dedicated, clearly-labelled Money collected section
                      with its own tiles — incl. Unaccounted cash (the shortfall). */}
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
                        {customerSales.map((cs, csIdx) => {
                          const csItems = parseCustomerSaleItems(cs.items)
                          const custName = cs.genericCustomerId ? customers.find(c => c.genericCustomerId === cs.genericCustomerId)?.customerName : null
                          return (
                          <div key={csIdx} className="border rounded-md p-3">
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <div className="font-medium">
                                {custName ?? cs.customerLabel ?? "Walk-in"}
                              </div>
                              {cs.generatedSaleId ? (
                                <Link
                                  href={`/generic-sales/${cs.generatedSaleId}`}
                                  className="text-xs text-sky-700 hover:underline"
                                >
                                  → Sale #{cs.generatedSaleId}
                                </Link>
                              ) : (
                                <span className="text-xs text-slate-500">No sale yet (Draft return)</span>
                              )}
                            </div>
                            {csItems.length > 0 && (
                              <div className="space-y-1">
                                {csItems.map((it, itIdx) => (
                                  <div key={itIdx} className="flex items-center justify-between gap-2 text-sm rounded bg-slate-50 px-2 py-1.5">
                                    <span className="font-medium min-w-0 truncate">{it.productName ?? `Product #${it.genericProductId}`}</span>
                                    <span className="shrink-0 tabular-nums text-slate-600">{it.quantity} × {gh(it.unitPrice)} = <span className="font-semibold text-slate-900">{gh(it.quantity * it.unitPrice)}</span></span>
                                  </div>
                                ))}
                              </div>
                            )}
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
                            {cs.notes && <div className="text-xs text-slate-600 mt-1 italic">"{cs.notes}"</div>}
                          </div>
                          )
                        })}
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
                        getKey={(e) => e.genericDeliveryExpenseId ?? 0}
                        primary={(e) => e.expenseCategory.replace(/([a-z])([A-Z])/g, "$1 $2")}
                        secondary={(e) => (
                          <>
                            <span>{gh(e.amount)}</span>
                            <Badge className={e.isApproved ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}>{e.isApproved ? "Approved" : "Pending"}</Badge>
                          </>
                        )}
                        highlights={(e) => [
                          { label: `Amount${cur}`, value: gh(e.amount), accent: "rose", wide: true },
                        ]}
                        details={(e) => [
                          { label: "Description", value: e.description ?? "—" },
                          { label: "Status", value: e.isApproved ? "Approved" : "Pending" },
                        ]}
                        desktopTable={
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Category</TableHead>
                                <TableHead className="text-right">Amount{cur}</TableHead>
                                <TableHead>Description</TableHead>
                                <TableHead>Status</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {expenses.map(e => (
                                <TableRow key={e.genericDeliveryExpenseId}>
                                  <TableCell>{e.expenseCategory.replace(/([a-z])([A-Z])/g, "$1 $2")}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(e.amount)}</TableCell>
                                  <TableCell className="text-slate-600">{e.description ?? "—"}</TableCell>
                                  <TableCell>
                                    <Badge className={e.isApproved ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}>
                                      {e.isApproved ? "Approved" : "Pending"}
                                    </Badge>
                                  </TableCell>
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
                  <Row label="Loading created" value={loading.loadDate.split("T")[0]} />
                  {loading.driverName && <Row label="Driver" value={loading.driverName} />}
                  {loading.vehicleName && <Row label="Vehicle" value={loading.vehicleName} />}
                  {loading.routeName && <Row label="Route" value={loading.routeName} />}
                  {loading.openingCashWithDriver ? <Row label="Opening cash float" value={gh(loading.openingCashWithDriver)} /> : null}
                  {ret?.createdBy && <Row label="Return created by" value={ret.createdBy} />}
                  {ret?.approvedBy && <Row label="Return approved by" value={ret.approvedBy} />}
                  {ret?.approvedAt && <Row label="Approved at" value={ret.approvedAt.split(".")[0].replace("T", " ")} />}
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
