"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  ArrowLeft, Loader2, ClipboardList, Package, Truck, CreditCard, Printer, CheckCircle2,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getCustomerOrder, getCustomerOrderItems, getCustomerOrderDeliveryTracking,
  getOrderActivityLog, getOrderNotes, addOrderNote, getCustomerOrderHistory,
  confirmCustomerOrder,
  type CustomerOrder, type CustomerOrderItem,
} from "@/lib/api/generic-customer-orders"
import { Input } from "@/components/ui/input"
import { Button as Btn } from "@/components/ui/button"
import { useFmt } from "@/lib/currency"
import { getProfile } from "@/lib/api/generic"
import { printDocuments, customerOrderDoc } from "@/lib/generic/delivery-documents"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { LineTrackingControl, useLineTracking } from "@/components/generic/tracking/line-tracking-control"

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

export default function CustomerOrderDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const activeFarmName = useAuthStore((s) => s.activeFarmName)
  const logout = useLogout()
  const gh = useFmt()

  const orderId = Number(params?.id)
  const [order, setOrder] = useState<CustomerOrder | null>(null)
  const [items, setItems] = useState<CustomerOrderItem[]>([])
  const [tracking, setTracking] = useState<any[]>([])
  const [timeline, setTimeline] = useState<any[]>([])
  const [notes, setNotes] = useState<any[]>([])
  const [newNote, setNewNote] = useState("")
  const [customerHistory, setCustomerHistory] = useState<any>(null)
  const [busy, setBusy] = useState(true)
  // 707: individually tracked items chosen (and reserved) on each line
  const lineTrk = useLineTracking("order", Number(params?.id) || null)

  useEffect(() => {
    if (activeFarmType === null || activeFarmType === undefined) return
    if (activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    if (!orderId || Number.isNaN(orderId)) { router.replace("/generic-customer-orders"); return }
    void loadData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, orderId])

  async function loadData() {
    if (!activeFarmId) return
    setBusy(true)
    try {
      const [o, its, trk] = await Promise.all([
        getCustomerOrder(activeFarmId, orderId),
        getCustomerOrderItems(activeFarmId, orderId),
        getCustomerOrderDeliveryTracking(activeFarmId, orderId).catch(() => []),
      ])
      setOrder(o); setItems(its); setTracking(trk)
      // Load timeline, notes, and customer history
      const [tl, nt] = await Promise.all([
        getOrderActivityLog(activeFarmId, orderId).catch(() => []),
        getOrderNotes(activeFarmId, orderId).catch(() => []),
      ])
      setTimeline(tl); setNotes(nt)
      if (o?.genericCustomerId) {
        getCustomerOrderHistory(activeFarmId, o.genericCustomerId).then(setCustomerHistory).catch(() => {})
      }
    } catch (e: any) {
      toast({ title: "Failed to load order", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  async function handleConfirm() {
    if (!activeFarmId || !order) return
    try {
      await confirmCustomerOrder(activeFarmId, order.genericCustomerOrderId)
      toast({ title: "Order confirmed" })
      void loadData()
    } catch (e: any) {
      toast({ title: "Failed to confirm", description: e?.message, variant: "destructive" })
    }
  }

  // Phase B: Customer Order / Pro Forma Invoice on the shared document layout.
  async function handlePrint(kind: "order" | "proforma" = "order") {
    if (!order) return
    const profile = await getProfile().catch(() => null)
    const company = { name: activeFarmName || "Company", address: profile?.mainLocation, phone: profile?.phoneNumber, email: null }
    const ok = printDocuments(kind === "proforma" ? `Pro forma ${order.orderReference ?? order.genericCustomerOrderId}` : `Order ${order.orderReference ?? order.genericCustomerOrderId}`,
      [customerOrderDoc(company, order, items, gh, kind)])
    if (!ok) toast({ title: "The print window was blocked", description: "Allow pop-ups for this site and try again.", variant: "destructive" })
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center gap-2">
            <Link href="/generic-customer-orders">
              <Button variant="ghost" size="sm" className="gap-1"><ArrowLeft className="h-4 w-4" /> Back</Button>
            </Link>
          </div>

          {busy ? (
            <Card><CardContent className="p-6 flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</CardContent></Card>
          ) : !order ? (
            <Card><CardContent className="p-6 text-slate-500">Order not found.</CardContent></Card>
          ) : (
            <>
              {/* Header */}
              <div className="mb-4 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 shrink-0 bg-sky-100 rounded-lg flex items-center justify-center">
                    <ClipboardList className="h-5 w-5 text-sky-600" />
                  </div>
                  <div>
                    <h1 className="text-xl sm:text-2xl font-semibold text-slate-900">
                      Order #{order.genericCustomerOrderId}
                    </h1>
                    <div className="text-xs sm:text-sm text-slate-500 flex flex-wrap gap-2 mt-0.5">
                      <Badge className={STATUS_COLORS[order.orderStatus] ?? ""}>{order.orderStatus}</Badge>
                      <Badge className={order.fulfillmentStatus === "Fulfilled" ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-600"}>{order.fulfillmentStatus}</Badge>
                      <Badge className={order.paymentStatus === "Paid" ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-600"}>{order.paymentStatus}</Badge>
                      <span>{fmtDateTime(order.orderDate, order)}</span>
                      {order.orderReference && <span>· Ref: {order.orderReference}</span>}
                    </div>
                  </div>
                </div>
                <div className="flex gap-2">
                  {order.orderStatus === "Draft" && (
                    <Button size="sm" onClick={handleConfirm} className="gap-1"><CheckCircle2 className="h-4 w-4" /> Confirm</Button>
                  )}
                  {["Draft", "Confirmed"].includes(order.orderStatus) && (
                    <Link href={`/generic-customer-orders/new?edit=${order.genericCustomerOrderId}`}>
                      <Button size="sm" variant="outline">Edit</Button>
                    </Link>
                  )}
                  {order.orderStatus === "Fulfilled" && (
                    <Link href={`/generic-customer-orders/new?reorder=${order.genericCustomerOrderId}`}>
                      <Button size="sm" variant="outline" className="gap-1">Reorder</Button>
                    </Link>
                  )}
                  {["Confirmed", "Processing", "ReadyToLoad", "PartiallyFulfilled"].includes(order.orderStatus)
                    && items.some(i => (i.unassignedQuantity ?? i.remainingQuantity) > 0) && (
                    <Link href={`/generic-deliveries?orders=${order.genericCustomerOrderId}`}>
                      <Button size="sm" variant="outline" className="gap-1"><Truck className="h-4 w-4" /> Assign to Delivery Run</Button>
                    </Link>
                  )}
                  <Button size="sm" variant="outline" onClick={() => handlePrint("order")} className="gap-1"><Printer className="h-4 w-4" /> Print Order</Button>
                  {order.orderStatus !== "Cancelled" && (
                    <Button size="sm" variant="outline" onClick={() => handlePrint("proforma")} className="gap-1"><Printer className="h-4 w-4" /> Pro Forma</Button>
                  )}
                </div>
              </div>

              {/* Summary cards */}
              <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-3">
                <SummaryCard label="Total" value={gh(order.totalAmount)} />
                <SummaryCard label="Deposit received" value={`${gh(order.advanceReceived ?? order.advancePaymentAmount)}${(order.advanceReceived ?? 0) > 0 ? ` · ${gh(order.depositAvailable ?? 0)} left` : ""}`} />
                <SummaryCard label="Delivered value" value={gh(order.fulfilledValue ?? 0)} />
                <SummaryCard label="Fulfilled" value={`${items.reduce((s, i) => s + i.fulfilledQuantity, 0)} / ${items.reduce((s, i) => s + i.orderedQuantity, 0)}`} />
              </div>

              {/* Customer & Delivery Info */}
              <Section title="Customer & Delivery" icon={<Truck className="h-4 w-4 text-slate-500" />}>
                <dl className="grid grid-cols-1 md:grid-cols-2 gap-y-1 gap-x-4 text-sm">
                  <Row label="Customer" value={order.customerName ?? "—"} />
                  <Row label="Contact" value={[order.contactPerson, order.contactPhone].filter(Boolean).join(" · ") || "—"} />
                  <Row label="Billing Address" value={order.billingAddress ?? "—"} />
                  <Row label="Delivery Address" value={order.deliveryAddress ?? "—"} />
                  <Row label="Fulfillment Method" value={order.fulfillmentMethod ?? "—"} />
                  <Row label="Requested Delivery" value={order.requestedDeliveryDate ? String(order.requestedDeliveryDate).split("T")[0] : "—"} />
                  {order.deliveryInstructions && <Row label="Delivery Instructions" value={order.deliveryInstructions} />}
                  {order.paymentTerms && <Row label="Payment Terms" value={order.paymentTerms} />}
                </dl>
              </Section>

              {/* Order Items */}
              <Section title={`Order Items (${items.length})`} icon={<Package className="h-4 w-4 text-slate-500" />}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">Ordered</TableHead>
                      <TableHead className="text-right">Unit Price</TableHead>
                      <TableHead className="text-right">Discount</TableHead>
                      <TableHead className="text-right">Tax</TableHead>
                      <TableHead className="text-right">Line Total</TableHead>
                      <TableHead className="text-right">Reserved</TableHead>
                      <TableHead className="text-right">Fulfilled</TableHead>
                      <TableHead className="text-right">Remaining</TableHead>
                      <TableHead className="text-right">Not on a run</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map(i => (
                      <TableRow key={i.genericCustomerOrderItemId}>
                        <TableCell className="font-medium">
                          {i.productName || i.description || "—"}
                          {i.projectName && <div className="text-xs font-normal text-slate-500">{i.projectName}</div>}
                          {i.genericProductId && (
                            <LineTrackingControl kind="order" lineId={i.genericCustomerOrderItemId} line={lineTrk.lines[i.genericCustomerOrderItemId]}
                              productId={i.genericProductId} productName={i.productName || i.description || "Item"} unit={i.salesUnit || "units"}
                              required={i.remainingQuantity} readOnly={!["Draft", "Confirmed"].includes(order.orderStatus)}
                              onSaved={() => { lineTrk.reload(); void loadData() }} />
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{i.orderedQuantity}</TableCell>
                        <TableCell className="text-right tabular-nums">{gh(i.agreedUnitPrice)}</TableCell>
                        <TableCell className="text-right tabular-nums">{gh(i.discountAmount)}</TableCell>
                        <TableCell className="text-right tabular-nums text-xs">{i.taxRate > 0 ? `${i.taxRate}%` : "—"}</TableCell>
                        <TableCell className="text-right tabular-nums font-medium">{gh(i.lineTotal)}</TableCell>
                        <TableCell className="text-right tabular-nums">{i.reservedQuantity > 0 ? i.reservedQuantity : "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{i.fulfilledQuantity > 0 ? <span className="text-green-700">{i.fulfilledQuantity}</span> : "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{i.remainingQuantity > 0 ? <span className="text-orange-600 font-medium">{i.remainingQuantity}</span> : <span className="text-green-600">Done</span>}</TableCell>
                        <TableCell className="text-right tabular-nums">{(i.unassignedQuantity ?? 0) > 0 ? i.unassignedQuantity : "—"}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-slate-50 font-semibold">
                      <TableCell>Totals</TableCell>
                      <TableCell className="text-right">{items.reduce((s, i) => s + i.orderedQuantity, 0)}</TableCell>
                      <TableCell></TableCell>
                      <TableCell className="text-right">{gh(order.discountAmount)}</TableCell>
                      <TableCell className="text-right">{gh(order.taxAmount)}</TableCell>
                      <TableCell className="text-right">{gh(order.totalAmount)}</TableCell>
                      <TableCell className="text-right">{items.reduce((s, i) => s + i.reservedQuantity, 0) || "—"}</TableCell>
                      <TableCell className="text-right">{items.reduce((s, i) => s + i.fulfilledQuantity, 0)}</TableCell>
                      <TableCell className="text-right">{items.reduce((s, i) => s + i.remainingQuantity, 0)}</TableCell>
                      <TableCell className="text-right">{items.reduce((s, i) => s + (i.unassignedQuantity ?? 0), 0) || "—"}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </Section>

              {/* Delivery Tracking */}
              {tracking.length > 0 && (
                <Section title="Delivery Tracking" icon={<Truck className="h-4 w-4 text-slate-500" />}>
                  <div className="space-y-3">
                    {tracking.map((t: any, i: number) => (
                      <div key={t.genericdeliveryassignmentid ?? i} className="border rounded-lg p-3">
                        <div className="flex items-center justify-between mb-2">
                          <div className="font-medium text-sm">
                            Delivery Run #{t.genericvehicleloadingid}
                          </div>
                          <Badge className={
                            t.assignmentstatus === "Delivered" ? "bg-green-100 text-green-700" :
                            t.assignmentstatus === "PartiallyDelivered" ? "bg-orange-100 text-orange-700" :
                            t.assignmentstatus === "Failed" ? "bg-red-100 text-red-700" :
                            "bg-blue-100 text-blue-700"
                          }>{t.assignmentstatus}</Badge>
                        </div>
                        <dl className="grid grid-cols-2 md:grid-cols-3 gap-y-1 gap-x-4 text-sm">
                          <Row label="Driver" value={<span className="font-medium">{t.drivername ?? "—"}</span>} />
                          <Row label="Vehicle" value={t.vehiclename ?? "—"} />
                          <Row label="Route" value={t.routename ?? "—"} />
                          <Row label="Load Date" value={t.loaddate ? new Date(t.loaddate).toLocaleDateString() : "—"} />
                          <Row label="Delivered" value={t.actualdeliverydate ? new Date(t.actualdeliverydate).toLocaleString() : "Pending"} />
                          {t.deliveryoutcome && <Row label="Outcome" value={<span className={t.deliveryoutcome === "Full" ? "text-green-700 font-medium" : "text-orange-700"}>{t.deliveryoutcome}</span>} />}
                          {t.recipientname && <Row label="Received by" value={t.recipientname} />}
                          <Row label="Planned Value" value={gh(t.plannedordervalue ?? 0)} />
                          <Row label="Delivered Value" value={gh(t.actualdeliveredvalue ?? 0)} />
                          {t.generatedsaleid && <Row label="Sale" value={<span className="text-sky-700">Sale #{t.generatedsaleid}</span>} />}
                        </dl>
                      </div>
                    ))}
                  </div>
                </Section>
              )}

              {tracking.length === 0 && order.orderStatus !== "Draft" && (
                <Section title="Delivery Tracking" icon={<Truck className="h-4 w-4 text-slate-500" />}>
                  <div className="text-sm text-slate-500 py-2">
                    {order.orderStatus === "Confirmed" ? "This order has not been assigned to a delivery run yet." :
                     order.orderStatus === "Cancelled" ? "This order was cancelled." :
                     "No delivery information available."}
                  </div>
                </Section>
              )}

              {/* Financial Summary */}
              <Section title="Financial Summary" icon={<CreditCard className="h-4 w-4 text-slate-500" />}>
                <dl className="grid grid-cols-1 md:grid-cols-2 gap-y-1 gap-x-4 text-sm">
                  <Row label="Subtotal" value={gh(order.subtotalAmount)} />
                  <Row label="Discount" value={gh(order.discountAmount)} />
                  <Row label="Tax" value={gh(order.taxAmount)} />
                  <Row label="Total" value={<span className="font-semibold text-base">{gh(order.totalAmount)}</span>} />
                  <Row label="Deposit received" value={gh(order.advanceReceived ?? order.advancePaymentAmount)} />
                  <Row label="Deposit not yet used" value={gh(order.depositAvailable ?? 0)} />
                  <Row label="Delivered (sold) value" value={gh(order.fulfilledValue ?? 0)} />
                  <Row label="Owed on delivered sales" value={gh(order.salesBalance ?? 0)} />
                  <Row label="Not yet delivered" value={gh(Math.max(order.totalAmount - (order.fulfilledValue ?? 0), 0))} />
                </dl>
              </Section>

              {/* Audit */}
              {/* Order Timeline */}
              {timeline.length > 0 && (
                <Section title="Order Timeline" icon={<CheckCircle2 className="h-4 w-4 text-slate-500" />}>
                  <div className="relative pl-6 space-y-3">
                    <div className="absolute left-2 top-1 bottom-1 w-0.5 bg-slate-200"></div>
                    {timeline.map((t: any, i: number) => {
                      const colors: Record<string, string> = {
                        Created: "bg-slate-400", Confirmed: "bg-blue-500", PaymentReceived: "bg-green-500",
                        AssignedToDelivery: "bg-cyan-500", OutForDelivery: "bg-amber-500",
                        Delivered: "bg-green-600", Fulfilled: "bg-green-700", Cancelled: "bg-red-500",
                        Edited: "bg-indigo-400", NoteAdded: "bg-slate-300",
                      }
                      return (
                        <div key={t.genericorderactivitylogid ?? i} className="relative flex gap-3">
                          <div className={`absolute -left-4 top-1 w-3 h-3 rounded-full border-2 border-white ${colors[t.activitytype] ?? "bg-slate-400"}`}></div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium">{t.activitytype}</span>
                              <span className="text-xs text-slate-400">{t.performedat ? new Date(t.performedat).toLocaleString() : ""}</span>
                            </div>
                            <div className="text-xs text-slate-600">{t.activitydescription}</div>
                            {t.performedby && <div className="text-xs text-slate-400">by {t.performedby}</div>}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </Section>
              )}

              {/* Internal Notes */}
              <Section title={`Notes (${notes.length})`}>
                <div className="space-y-2 mb-3">
                  {notes.map((n: any) => (
                    <div key={n.genericordernoteid} className="bg-slate-50 rounded-lg p-3 text-sm">
                      <div className="text-slate-900">{n.notetext}</div>
                      <div className="text-xs text-slate-400 mt-1">{n.createdby} · {n.createdat ? new Date(n.createdat).toLocaleString() : ""}</div>
                    </div>
                  ))}
                  {notes.length === 0 && <div className="text-xs text-slate-400">No notes yet.</div>}
                </div>
                <div className="flex gap-2">
                  <Input placeholder="Add a note…" value={newNote} onChange={e => setNewNote(e.target.value)} className="flex-1"
                    onKeyDown={e => { if (e.key === "Enter" && newNote.trim()) { addOrderNote(activeFarmId!, orderId, newNote.trim()).then(() => { setNewNote(""); loadData() }).catch(() => {}) } }} />
                  <Button size="sm" disabled={!newNote.trim()} onClick={() => {
                    if (!activeFarmId || !newNote.trim()) return
                    addOrderNote(activeFarmId, orderId, newNote.trim()).then(() => { setNewNote(""); loadData() }).catch(() => {})
                  }}>Add</Button>
                </div>
              </Section>

              {/* Customer Order History */}
              {customerHistory && (
                <Section title="Customer Order History">
                  <dl className="grid grid-cols-2 md:grid-cols-4 gap-y-2 gap-x-4 text-sm">
                    <Row label="Total Orders" value={customerHistory.totalorders ?? 0} />
                    <Row label="Total Value" value={gh(customerHistory.totalvalue ?? 0)} />
                    <Row label="Fulfilled" value={customerHistory.totalfulfilled ?? 0} />
                    <Row label="Avg Order" value={gh(customerHistory.averageordervalue ?? 0)} />
                    <Row label="First Order" value={customerHistory.firstorderdate ? new Date(customerHistory.firstorderdate).toLocaleDateString() : "—"} />
                    <Row label="Last Order" value={customerHistory.lastorderdate ? new Date(customerHistory.lastorderdate).toLocaleDateString() : "—"} />
                    <Row label="Total Paid" value={gh(customerHistory.totalpaid ?? 0)} />
                    <Row label="Outstanding" value={gh(customerHistory.totaloutstanding ?? 0)} />
                  </dl>
                </Section>
              )}

              {/* Audit Trail */}
              <Section title="Audit Trail">
                <dl className="grid grid-cols-1 md:grid-cols-2 gap-y-1 gap-x-4 text-sm">
                  {order.createdBy && <Row label="Created by" value={order.createdBy} />}
                  <Row label="Created at" value={fmtDateTime(order.createdAt, order)} />
                  {order.confirmedBy && <Row label="Confirmed by" value={order.confirmedBy} />}
                  {order.confirmedAt && <Row label="Confirmed at" value={fmtDateTime(order.confirmedAt, order)} />}
                  {order.specialInstructions && <Row label="Special Instructions" value={order.specialInstructions} />}
                  {order.internalNotes && <Row label="Internal Notes" value={order.internalNotes} />}
                  {order.cancelledReason && <Row label="Cancel Reason" value={order.cancelledReason} />}
                </dl>
              </Section>
            </>
          )}
        </main>
      </div>
    </div>
  )
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <Card><CardContent className="p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-xl font-semibold tabular-nums">{value}</div>
    </CardContent></Card>
  )
}

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="mb-4"><CardContent className="p-4">
      <div className="mb-3 flex items-center gap-2 font-medium text-slate-800">{icon} {title}</div>
      <div>{children}</div>
    </CardContent></Card>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (<><dt className="text-slate-500">{label}</dt><dd className="text-slate-900 break-words">{value}</dd></>)
}
