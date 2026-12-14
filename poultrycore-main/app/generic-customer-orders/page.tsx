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
import {
  ClipboardList, Loader2, Plus, Search, CheckCircle2, Truck, Clock, Package, XCircle, AlertTriangle, DollarSign,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getCustomerOrders, getCustomerOrderSummary,
  confirmCustomerOrder, cancelCustomerOrder,
  type CustomerOrder, type CustomerOrderSummary,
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
  const [busy, setBusy] = useState(true)
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")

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
      const [ords, sum] = await Promise.all([
        getCustomerOrders(activeFarmId),
        getCustomerOrderSummary(activeFarmId),
      ])
      setOrders(ords)
      setSummary(sum)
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
                    <div className="flex gap-1">
                      {o.orderStatus === "Draft" && (
                        <Button size="sm" variant="outline" onClick={() => handleConfirm(o.genericCustomerOrderId)}>Confirm</Button>
                      )}
                      {!["Cancelled", "Fulfilled"].includes(o.orderStatus) && (
                        <Button size="sm" variant="ghost" className="text-red-600" onClick={() => handleCancel(o.genericCustomerOrderId)}>Cancel</Button>
                      )}
                    </div>
                  )}
                  desktopTable={
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>#</TableHead>
                          <TableHead>Date</TableHead>
                          <TableHead>Customer</TableHead>
                          <TableHead>Reference</TableHead>
                          <TableHead>Delivery</TableHead>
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
                          <TableRow key={o.genericCustomerOrderId} className="cursor-pointer hover:bg-slate-50">
                            <TableCell className="font-mono text-xs">{o.genericCustomerOrderId}</TableCell>
                            <TableCell className="text-xs whitespace-nowrap">{fmtDateTime(o.orderDate, o)}</TableCell>
                            <TableCell className="font-medium">{o.customerName ?? "—"}</TableCell>
                            <TableCell className="text-xs text-slate-600">{o.orderReference ?? "—"}</TableCell>
                            <TableCell className="text-xs">{o.requestedDeliveryDate ? String(o.requestedDeliveryDate).split("T")[0] : "—"}</TableCell>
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
