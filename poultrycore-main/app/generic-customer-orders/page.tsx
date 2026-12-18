"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import {
  ClipboardList, Loader2, Plus, Search, CheckCircle2, Truck, Clock, Package, XCircle, AlertTriangle, DollarSign, Printer, CreditCard,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getCustomerOrders, getCustomerOrderSummary, getCustomerOrderItems, getCustomerOrderAlerts,
  confirmCustomerOrder, cancelCustomerOrder, recordCustomerOrderAdvance,
  type CustomerOrder, type CustomerOrderSummary, type CustomerOrderItem, type OrderAlert,
  ORDER_STATUSES,
} from "@/lib/api/generic-customer-orders"
import { useFmt } from "@/lib/currency"
import { fmtDateTime } from "@/lib/utils/company-datetime"

const STATUS_COLORS: Record<string, string> = {
  Draft: "bg-slate-100 text-slate-700",
  Confirmed: "bg-blue-100 text-blue-700",
  Processing: "bg-indigo-100 text-indigo-700",
  ReadyToLoad: "bg-cyan-100 text-cyan-700",
  OutForDelivery: "bg-amber-100 text-amber-700",
  PartiallyFulfilled: "bg-orange-100 text-orange-700",
  Fulfilled: "bg-green-100 text-green-700",
  Cancelled: "bg-red-100 text-red-700",
}

const FULFILLMENT_COLORS: Record<string, string> = {
  Unfulfilled: "bg-slate-100 text-slate-600",
  PartiallyFulfilled: "bg-orange-100 text-orange-700",
  Fulfilled: "bg-green-100 text-green-700",
  Cancelled: "bg-red-100 text-red-600",
}

export default function CustomerOrdersPage() {
  const router = useRouter()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const logout = useLogout()
  const gh = useFmt()

  const [orders, setOrders] = useState<CustomerOrder[]>([])
  const [summary, setSummary] = useState<CustomerOrderSummary | null>(null)
  const [alerts, setAlerts] = useState<OrderAlert[]>([])
  const [busy, setBusy] = useState(true)
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [selectedIds, setSelectedIds] = useState<number[]>([])

  // Advance payment dialog
  const [advanceOpen, setAdvanceOpen] = useState(false)
  const [advanceOrderId, setAdvanceOrderId] = useState<number>(0)
  const [advanceAmount, setAdvanceAmount] = useState("")
  const [advanceMethod, setAdvanceMethod] = useState("Cash")

  // Print dialog
  const [printOrderId, setPrintOrderId] = useState<number | null>(null)
  const [printItems, setPrintItems] = useState<CustomerOrderItem[]>([])
  const [printOrder, setPrintOrder] = useState<CustomerOrder | null>(null)

  useEffect(() => {
    if (activeFarmType === null || activeFarmType === undefined) return
    if (activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    void loadData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType])

  async function loadData() {
    if (!activeFarmId) return
    setBusy(true)
    try {
      const [ords, sum, al] = await Promise.all([
        getCustomerOrders(activeFarmId),
        getCustomerOrderSummary(activeFarmId),
        getCustomerOrderAlerts(activeFarmId).catch(() => [] as OrderAlert[]),
      ])
      setOrders(ords)
      setSummary(sum)
      setAlerts(al)
    } catch (e: any) {
      toast({ title: "Failed to load orders", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirm(id: number) {
    if (!activeFarmId) return
    try {
      await confirmCustomerOrder(activeFarmId, id)
      toast({ title: "Order confirmed" })
      void loadData()
    } catch (e: any) {
      toast({ title: "Failed to confirm", description: e?.message, variant: "destructive" })
    }
  }

  async function handleCancel(id: number) {
    if (!activeFarmId) return
    const reason = prompt("Cancel reason (optional):")
    try {
      await cancelCustomerOrder(activeFarmId, id, reason ?? undefined)
      toast({ title: "Order cancelled" })
      void loadData()
    } catch (e: any) {
      toast({ title: "Failed to cancel", description: e?.message, variant: "destructive" })
    }
  }

  async function handleBulkConfirm() {
    if (!activeFarmId) return
    for (const id of selectedIds) {
      try { await confirmCustomerOrder(activeFarmId, id) } catch {}
    }
    toast({ title: `${selectedIds.length} orders confirmed` })
    setSelectedIds([]); void loadData()
  }

  function toggleSelectAll() {
    if (selectedIds.length === filtered.length) setSelectedIds([])
    else setSelectedIds(filtered.map(o => o.genericCustomerOrderId))
  }

  function toggleSelect(id: number) {
    setSelectedIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  }

  async function handleAdvance() {
    if (!activeFarmId || !advanceOrderId || !advanceAmount) return
    try {
      await recordCustomerOrderAdvance(activeFarmId, advanceOrderId, Number(advanceAmount), advanceMethod)
      toast({ title: "Advance payment recorded" })
      setAdvanceOpen(false)
      void loadData()
    } catch (e: any) {
      toast({ title: "Failed to record advance", description: e?.message, variant: "destructive" })
    }
  }

  async function handlePrint(order: CustomerOrder) {
    if (!activeFarmId) return
    setPrintOrder(order)
    setPrintOrderId(order.genericCustomerOrderId)
    try {
      const items = await getCustomerOrderItems(activeFarmId, order.genericCustomerOrderId)
      setPrintItems(items)
      // Open print in new window
      setTimeout(() => {
        const w = window.open("", "_blank", "width=800,height=600")
        if (!w) return
        w.document.write(`<html><head><title>Customer Order #${order.genericCustomerOrderId}</title>
          <style>body{font-family:sans-serif;padding:20px;max-width:800px;margin:0 auto}
          table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #ddd;padding:8px;text-align:left}
          th{background:#f5f5f5}td.right{text-align:right}.header{display:flex;justify-content:space-between;margin-bottom:24px}
          h1{margin:0;font-size:24px}h2{font-size:16px;margin:16px 0 8px}.meta{color:#666;font-size:14px}
          .totals{text-align:right;margin-top:16px}.label{font-weight:bold}</style></head><body>
          <div class="header"><div><h1>CUSTOMER ORDER</h1>
          <p class="meta">Order #${order.genericCustomerOrderId}</p>
          <p class="meta">Ref: ${order.orderReference || "—"}</p>
          <p class="meta">Date: ${new Date(order.orderDate).toLocaleDateString()}</p></div>
          <div style="text-align:right"><p class="label">Customer</p>
          <p>${order.customerName || "—"}</p></div></div>
          ${order.deliveryAddress ? `<p><span class="label">Delivery Address:</span> ${order.deliveryAddress}</p>` : ""}
          ${order.requestedDeliveryDate ? `<p><span class="label">Requested Delivery:</span> ${String(order.requestedDeliveryDate).split("T")[0]}</p>` : ""}
          <table><thead><tr><th>Item</th><th class="right">Qty</th><th class="right">Unit Price</th>
          <th class="right">Discount</th><th class="right">Line Total</th></tr></thead><tbody>
          ${items.map(i => `<tr><td>${i.productName || i.description || "—"}</td>
          <td class="right">${i.orderedQuantity}</td><td class="right">${gh(i.agreedUnitPrice)}</td>
          <td class="right">${gh(i.discountAmount)}</td><td class="right">${gh(i.lineTotal)}</td></tr>`).join("")}
          </tbody></table>
          <div class="totals"><p>Subtotal: ${gh(order.subtotalAmount)}</p>
          <p>Tax: ${gh(order.taxAmount)}</p>
          <p style="font-size:18px;font-weight:bold">Total: ${gh(order.totalAmount)}</p>
          ${order.advancePaymentAmount > 0 ? `<p>Advance Paid: ${gh(order.advancePaymentAmount)}</p>` : ""}
          </div>
          ${order.specialInstructions ? `<p style="margin-top:24px"><span class="label">Special Instructions:</span> ${order.specialInstructions}</p>` : ""}
          <p style="margin-top:40px;color:#999;font-size:12px">This is a Customer Order, not an invoice or proof of payment.</p>
          </body></html>`)
        w.document.close()
        w.print()
      }, 100)
    } catch (e: any) {
      toast({ title: "Failed to load order items", description: e?.message, variant: "destructive" })
    }
  }

  const filtered = orders.filter(o => {
    if (statusFilter !== "all" && o.orderStatus !== statusFilter) return false
    if (search) {
      const q = search.toLowerCase()
      return (o.customerName?.toLowerCase().includes(q) ||
              o.orderReference?.toLowerCase().includes(q) ||
              String(o.genericCustomerOrderId).includes(q))
    }
    return true
  })

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          {/* Page header */}
          <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <ClipboardList className="h-6 w-6 text-sky-600" /> Customer Orders
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Receive customer orders, reserve products, prepare deliveries, track fulfillment and manage outstanding orders.
              </p>
            </div>
            <Link href="/generic-customer-orders/new">
              <Button className="gap-1"><Plus className="h-4 w-4" /> New Customer Order</Button>
            </Link>
          </div>

          {/* Summary cards */}
          {summary && (
            <div className="mb-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
              <StatCard icon={<Clock className="h-4 w-4 text-slate-500" />} label="Pending" value={summary.pendingOrders} />
              <StatCard icon={<CheckCircle2 className="h-4 w-4 text-blue-500" />} label="Confirmed" value={summary.confirmedOrders} />
              <StatCard icon={<Package className="h-4 w-4 text-cyan-500" />} label="Ready to Load" value={summary.readyToLoad} />
              <StatCard icon={<Truck className="h-4 w-4 text-amber-500" />} label="Out for Delivery" value={summary.outForDelivery} />
              <StatCard icon={<AlertTriangle className="h-4 w-4 text-orange-500" />} label="Partial" value={summary.partiallyFulfilled} />
              <StatCard icon={<CheckCircle2 className="h-4 w-4 text-green-500" />} label="Completed" value={summary.fulfilledOrders} />
              <StatCard icon={<XCircle className="h-4 w-4 text-red-400" />} label="Cancelled" value={summary.cancelledOrders} />
              <StatCard icon={<DollarSign className="h-4 w-4 text-violet-500" />} label="Outstanding" value={gh(summary.outstandingOrderValue)} />
            </div>
          )}

          {/* Alerts */}
          {alerts.length > 0 && (
            <div className="mb-4 space-y-2">
              {alerts.map(a => (
                <div key={a.alertType} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                  a.severity === "urgent" ? "border-red-200 bg-red-50 text-red-800" :
                  a.severity === "warning" ? "border-amber-200 bg-amber-50 text-amber-800" :
                  "border-blue-200 bg-blue-50 text-blue-800"
                }`}>
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span className="font-medium">{a.count}</span>
                  <span>{a.alertMessage}</span>
                </div>
              ))}
            </div>
          )}

          {/* Filters */}
          <div className="mb-4 flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <Input placeholder="Search orders…" value={search} onChange={e => setSearch(e.target.value)} className="pl-8" />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {ORDER_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {/* Bulk Actions */}
          {selectedIds.length > 0 && (
            <div className="mb-3 flex items-center gap-3 bg-sky-50 border border-sky-200 rounded-lg px-4 py-2">
              <span className="text-sm font-medium text-sky-800">{selectedIds.length} selected</span>
              <Button size="sm" variant="outline" onClick={handleBulkConfirm}>Confirm All</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>Clear</Button>
            </div>
          )}

          {/* Data */}
          {busy ? (
            <Card><CardContent className="p-6 flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</CardContent></Card>
          ) : filtered.length === 0 ? (
            <Card><CardContent className="p-6 text-center text-slate-500">
              {orders.length === 0 ? "No customer orders yet. Create your first order to get started." : "No orders match your filters."}
            </CardContent></Card>
          ) : (
            <Card>
              <CardContent className="p-0">
                <MobileCardList
                  striped
                  items={filtered}
                  getKey={o => o.genericCustomerOrderId}
                  primary={o => o.customerName ?? `Order #${o.genericCustomerOrderId}`}
                  secondary={o => (
                    <div className="flex flex-wrap gap-1 items-center">
                      <Badge className={STATUS_COLORS[o.orderStatus] ?? ""}>{o.orderStatus}</Badge>
                      {o.orderReference && <span className="text-xs text-slate-500">{o.orderReference}</span>}
                      <span className="text-xs text-slate-400">{fmtDateTime(o.orderDate, o)}</span>
                    </div>
                  )}
                  highlights={o => [
                    { label: "Items", value: o.itemCount ?? 0, accent: "blue" },
                    { label: "Total", value: gh(o.totalAmount), accent: "emerald", wide: true },
                  ]}
                  details={o => [
                    { label: "Fulfillment", value: o.fulfillmentStatus },
                    { label: "Payment", value: o.paymentStatus },
                    { label: "Method", value: o.fulfillmentMethod ?? "—" },
                    ...(o.requestedDeliveryDate ? [{ label: "Delivery", value: String(o.requestedDeliveryDate).split("T")[0] }] : []),
                  ]}
                  actions={o => (
                    <div className="flex gap-1 flex-wrap">
                      {o.orderStatus === "Draft" && (
                        <Button size="sm" variant="outline" onClick={() => handleConfirm(o.genericCustomerOrderId)}>Confirm</Button>
                      )}
                      {["Draft", "Confirmed"].includes(o.orderStatus) && (
                        <Button size="sm" variant="outline" onClick={() => router.push(`/generic-customer-orders/new?edit=${o.genericCustomerOrderId}`)}>Edit</Button>
                      )}
                      {!["Cancelled", "Fulfilled", "Draft"].includes(o.orderStatus) && o.paymentStatus !== "Paid" && (
                        <Button size="sm" variant="outline" onClick={() => { setAdvanceOrderId(o.genericCustomerOrderId); setAdvanceAmount(""); setAdvanceMethod("Cash"); setAdvanceOpen(true) }}>
                          <CreditCard className="h-3 w-3 mr-1" />Advance
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => handlePrint(o)}><Printer className="h-3 w-3" /></Button>
                      {!["Cancelled", "Fulfilled"].includes(o.orderStatus) && (
                        <Button size="sm" variant="ghost" className="text-red-600" onClick={() => handleCancel(o.genericCustomerOrderId)}>Cancel</Button>
                      )}
                    </div>
                  )}
                  desktopTable={
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-10"><input type="checkbox" checked={selectedIds.length === filtered.length && filtered.length > 0} onChange={toggleSelectAll} className="rounded" /></TableHead>
                          <TableHead>#</TableHead>
                          <TableHead>Date</TableHead>
                          <TableHead>Customer</TableHead>
                          <TableHead>Reference</TableHead>
                          <TableHead>Delivery</TableHead>
                          <TableHead>Driver</TableHead>
                          <TableHead className="text-center">Items</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Fulfillment</TableHead>
                          <TableHead>Payment</TableHead>
                          <TableHead></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filtered.map(o => (
                          <TableRow key={o.genericCustomerOrderId} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/generic-customer-orders/${o.genericCustomerOrderId}`)}>
                            <TableCell onClick={e => e.stopPropagation()}><input type="checkbox" checked={selectedIds.includes(o.genericCustomerOrderId)} onChange={() => toggleSelect(o.genericCustomerOrderId)} className="rounded" /></TableCell>
                            <TableCell className="font-mono text-xs">{o.genericCustomerOrderId}</TableCell>
                            <TableCell className="text-xs whitespace-nowrap">{fmtDateTime(o.orderDate, o)}</TableCell>
                            <TableCell className="font-medium">{o.customerName ?? "—"}</TableCell>
                            <TableCell className="text-xs text-slate-600">{o.orderReference ?? "—"}</TableCell>
                            <TableCell className="text-xs">{o.deliveryDate ? new Date(o.deliveryDate).toLocaleDateString() : o.requestedDeliveryDate ? String(o.requestedDeliveryDate).split("T")[0] : "—"}</TableCell>
                            <TableCell className="text-xs">{o.driverName ?? "—"}</TableCell>
                            <TableCell className="text-center tabular-nums">{o.itemCount}</TableCell>
                            <TableCell className="text-right tabular-nums font-medium">{gh(o.totalAmount)}</TableCell>
                            <TableCell><Badge className={STATUS_COLORS[o.orderStatus] ?? ""}>{o.orderStatus}</Badge></TableCell>
                            <TableCell><Badge className={FULFILLMENT_COLORS[o.fulfillmentStatus] ?? ""}>{o.fulfillmentStatus}</Badge></TableCell>
                            <TableCell><Badge className={o.paymentStatus === "Paid" ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-600"}>{o.paymentStatus}</Badge></TableCell>
                            <TableCell>
                              <div className="flex gap-1">
                                {o.orderStatus === "Draft" && (
                                  <Button size="sm" variant="outline" onClick={e => { e.stopPropagation(); handleConfirm(o.genericCustomerOrderId) }}>Confirm</Button>
                                )}
                                {["Draft", "Confirmed"].includes(o.orderStatus) && (
                                  <Button size="sm" variant="outline" onClick={e => { e.stopPropagation(); router.push(`/generic-customer-orders/new?edit=${o.genericCustomerOrderId}`) }} title="Edit order">
                                    Edit
                                  </Button>
                                )}
                                {!["Cancelled", "Fulfilled", "Draft"].includes(o.orderStatus) && o.paymentStatus !== "Paid" && (
                                  <Button size="sm" variant="outline" onClick={e => { e.stopPropagation(); setAdvanceOrderId(o.genericCustomerOrderId); setAdvanceAmount(""); setAdvanceMethod("Cash"); setAdvanceOpen(true) }} title="Record advance payment">
                                    <CreditCard className="h-3 w-3" />
                                  </Button>
                                )}
                                <Button size="sm" variant="ghost" onClick={e => { e.stopPropagation(); handlePrint(o) }} title="Print order">
                                  <Printer className="h-3 w-3" />
                                </Button>
                                {!["Cancelled", "Fulfilled"].includes(o.orderStatus) && (
                                  <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-700" onClick={e => { e.stopPropagation(); handleCancel(o.genericCustomerOrderId) }}>Cancel</Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  }
                />
              </CardContent>
            </Card>
          )}
          {/* Advance Payment Dialog */}
          <Dialog open={advanceOpen} onOpenChange={setAdvanceOpen}>
            <DialogContent className="max-w-sm">
              <DialogHeader><DialogTitle>Record Advance Payment</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div>
                  <Label>Amount *</Label>
                  <Input type="number" step="0.01" min="0" value={advanceAmount} onChange={e => setAdvanceAmount(e.target.value)} placeholder="Enter amount" />
                </div>
                <div>
                  <Label>Payment Method</Label>
                  <Select value={advanceMethod} onValueChange={setAdvanceMethod}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Cash">Cash</SelectItem>
                      <SelectItem value="MoMo">Mobile Money</SelectItem>
                      <SelectItem value="Bank">Bank Transfer</SelectItem>
                      <SelectItem value="Card">Card</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setAdvanceOpen(false)}>Cancel</Button>
                <Button onClick={handleAdvance} disabled={!advanceAmount || Number(advanceAmount) <= 0}>Record Payment</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: number | string }) {
  return (
    <Card>
      <CardContent className="p-3">
        <div className="flex items-center gap-1.5 mb-1">{icon}<span className="text-xs text-slate-500">{label}</span></div>
        <div className="text-lg font-semibold tabular-nums">{typeof value === "number" ? value.toLocaleString() : value}</div>
      </CardContent>
    </Card>
  )
}
