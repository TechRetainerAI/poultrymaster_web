"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { ClipboardList, Loader2, Printer } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { getCustomerOrders, getCustomerOrderSummary, type CustomerOrder, type CustomerOrderSummary } from "@/lib/api/generic-customer-orders"
import { useFmt } from "@/lib/currency"

export default function CustomerOrdersReportPage() {
  const router = useRouter()
  const logout = useLogout()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const gh = useFmt()

  const [orders, setOrders] = useState<CustomerOrder[]>([])
  const [summary, setSummary] = useState<CustomerOrderSummary | null>(null)
  const [busy, setBusy] = useState(true)
  const [statusFilter, setStatusFilter] = useState("__all__")

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    if (!activeFarmId) return
    setBusy(true)
    Promise.all([getCustomerOrders(activeFarmId), getCustomerOrderSummary(activeFarmId)])
      .then(([o, s]) => { setOrders(o); setSummary(s) })
      .catch(e => toast({ title: "Failed to load", description: e?.message, variant: "destructive" }))
      .finally(() => setBusy(false))
  }, [activeFarmType, activeFarmId])

  const filtered = orders.filter(o => statusFilter === "__all__" || o.orderStatus === statusFilter)
  const totalValue = filtered.reduce((s, o) => s + o.totalAmount, 0)
  const totalFulfilled = filtered.filter(o => o.fulfillmentStatus === "Fulfilled").length
  const totalPending = filtered.filter(o => !["Fulfilled", "Cancelled"].includes(o.orderStatus)).length

  function handlePrint() {
    const w = window.open("", "_blank", "width=900,height=600")
    if (!w) return
    w.document.write(`<html><head><title>Customer Orders Report</title>
      <style>body{font-family:sans-serif;padding:20px;max-width:900px;margin:0 auto}
      table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;font-size:12px}
      th{background:#f5f5f5}.right{text-align:right}h1{font-size:20px}.summary{display:flex;gap:24px;margin:12px 0}
      .stat{text-align:center}.stat-value{font-size:20px;font-weight:bold}.stat-label{font-size:11px;color:#666}</style></head><body>
      <h1>Customer Orders Report</h1>
      <p style="color:#666">Generated: ${new Date().toLocaleString()} · ${statusFilter === "__all__" ? "All statuses" : statusFilter}</p>
      <div class="summary">
      <div class="stat"><div class="stat-value">${filtered.length}</div><div class="stat-label">Total Orders</div></div>
      <div class="stat"><div class="stat-value">${totalFulfilled}</div><div class="stat-label">Fulfilled</div></div>
      <div class="stat"><div class="stat-value">${totalPending}</div><div class="stat-label">Pending</div></div>
      <div class="stat"><div class="stat-value">${gh(totalValue)}</div><div class="stat-label">Total Value</div></div>
      </div>
      <table><thead><tr><th>#</th><th>Date</th><th>Customer</th><th>Reference</th><th>Items</th>
      <th class="right">Total</th><th>Status</th><th>Fulfillment</th><th>Payment</th></tr></thead><tbody>
      ${filtered.map(o => `<tr><td>${o.genericCustomerOrderId}</td><td>${new Date(o.orderDate).toLocaleDateString()}</td>
      <td>${o.customerName ?? "—"}</td><td>${o.orderReference ?? "—"}</td><td>${o.itemCount ?? 0}</td>
      <td class="right">${gh(o.totalAmount)}</td><td>${o.orderStatus}</td>
      <td>${o.fulfillmentStatus}</td><td>${o.paymentStatus}</td></tr>`).join("")}
      <tr style="font-weight:bold"><td colspan="5">Total</td><td class="right">${gh(totalValue)}</td><td colspan="3"></td></tr>
      </tbody></table></body></html>`)
    w.document.close(); w.print()
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-xl font-semibold flex items-center gap-2"><ClipboardList className="h-5 w-5 text-sky-600" /> Customer Orders Report</h1>
            <div className="flex gap-2">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All Statuses</SelectItem>
                  {["Draft","Confirmed","ReadyToLoad","OutForDelivery","PartiallyFulfilled","Fulfilled","Cancelled"].map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button variant="outline" onClick={handlePrint}><Printer className="h-4 w-4 mr-1" /> Print</Button>
            </div>
          </div>

          {summary && (
            <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-3">
              <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Total Orders</div><div className="text-2xl font-bold">{filtered.length}</div></CardContent></Card>
              <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Fulfilled</div><div className="text-2xl font-bold text-green-600">{totalFulfilled}</div></CardContent></Card>
              <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Pending</div><div className="text-2xl font-bold text-amber-600">{totalPending}</div></CardContent></Card>
              <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Total Value</div><div className="text-2xl font-bold">{gh(totalValue)}</div></CardContent></Card>
            </div>
          )}

          {busy ? <Card><CardContent className="p-6 text-slate-500"><Loader2 className="h-4 w-4 animate-spin inline mr-2" />Loading…</CardContent></Card> : (
            <Card><CardContent className="p-0">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>#</TableHead><TableHead>Date</TableHead><TableHead>Customer</TableHead>
                  <TableHead>Reference</TableHead><TableHead className="text-center">Items</TableHead>
                  <TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead>
                  <TableHead>Fulfillment</TableHead><TableHead>Payment</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {filtered.map(o => (
                    <TableRow key={o.genericCustomerOrderId}>
                      <TableCell className="font-mono text-xs">{o.genericCustomerOrderId}</TableCell>
                      <TableCell className="text-xs">{new Date(o.orderDate).toLocaleDateString()}</TableCell>
                      <TableCell className="font-medium">{o.customerName ?? "—"}</TableCell>
                      <TableCell className="text-xs text-slate-600">{o.orderReference ?? "—"}</TableCell>
                      <TableCell className="text-center">{o.itemCount}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium">{gh(o.totalAmount)}</TableCell>
                      <TableCell><Badge variant="outline">{o.orderStatus}</Badge></TableCell>
                      <TableCell><Badge variant="outline">{o.fulfillmentStatus}</Badge></TableCell>
                      <TableCell><Badge variant="outline">{o.paymentStatus}</Badge></TableCell>
                    </TableRow>
                  ))}
                  {filtered.length > 0 && (
                    <TableRow className="bg-slate-50 font-bold">
                      <TableCell colSpan={5}>Total ({filtered.length} orders)</TableCell>
                      <TableCell className="text-right tabular-nums">{gh(totalValue)}</TableCell>
                      <TableCell colSpan={3}></TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent></Card>
          )}
        </main>
      </div>
    </div>
  )
}
