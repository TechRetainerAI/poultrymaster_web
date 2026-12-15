"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Clock, Loader2, Printer } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { getOrderAgingReport } from "@/lib/api/generic-customer-orders"
import { useFmt } from "@/lib/currency"

export default function OrderAgingReportPage() {
  const router = useRouter()
  const logout = useLogout()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const gh = useFmt()

  const [rows, setRows] = useState<any[]>([])
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    if (!activeFarmId) return
    getOrderAgingReport(activeFarmId)
      .then(setRows)
      .catch(e => toast({ title: "Failed", description: e?.message, variant: "destructive" }))
      .finally(() => setBusy(false))
  }, [activeFarmType, activeFarmId])

  const buckets = ["0-7 days", "8-14 days", "15-30 days", "30+ days"]
  const bucketCounts = buckets.map(b => ({ bucket: b, count: rows.filter(r => r.agebucket === b).length, value: rows.filter(r => r.agebucket === b).reduce((s: number, r: any) => s + (r.totalamount ?? 0), 0) }))

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-xl font-semibold flex items-center gap-2"><Clock className="h-5 w-5 text-amber-600" /> Order Aging Report</h1>
            <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4 mr-1" /> Print</Button>
          </div>

          <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-3">
            {bucketCounts.map(b => (
              <Card key={b.bucket}><CardContent className="p-4">
                <div className="text-xs text-slate-500">{b.bucket}</div>
                <div className="text-2xl font-bold">{b.count}</div>
                <div className="text-sm text-slate-600">{gh(b.value)}</div>
              </CardContent></Card>
            ))}
          </div>

          {busy ? <Card><CardContent className="p-6 text-slate-500"><Loader2 className="h-4 w-4 animate-spin inline mr-2" />Loading…</CardContent></Card> : (
            <Card><CardContent className="p-0"><Table>
              <TableHeader><TableRow>
                <TableHead>#</TableHead><TableHead>Customer</TableHead><TableHead>Reference</TableHead>
                <TableHead>Order Date</TableHead><TableHead>Requested</TableHead>
                <TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead>
                <TableHead className="text-right">Days</TableHead><TableHead>Overdue</TableHead>
                <TableHead>Age</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {rows.map((r: any) => (
                  <TableRow key={r.genericcustomerorderid} className="cursor-pointer" onClick={() => router.push(`/generic-customer-orders/${r.genericcustomerorderid}`)}>
                    <TableCell className="font-mono text-xs">{r.genericcustomerorderid}</TableCell>
                    <TableCell className="font-medium">{r.customername ?? "—"}</TableCell>
                    <TableCell className="text-xs">{r.orderreference ?? "—"}</TableCell>
                    <TableCell className="text-xs">{r.orderdate ? new Date(r.orderdate).toLocaleDateString() : "—"}</TableCell>
                    <TableCell className="text-xs">{r.requesteddeliverydate ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{gh(r.totalamount ?? 0)}</TableCell>
                    <TableCell><Badge variant="outline">{r.orderstatus}</Badge></TableCell>
                    <TableCell className="text-right tabular-nums">{r.dayssinceorder ?? 0}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.dayssincerequested != null && r.dayssincerequested > 0 ? <span className="text-red-600 font-medium">{r.dayssincerequested}d</span> : "—"}</TableCell>
                    <TableCell><Badge className={
                      r.agebucket === "30+ days" ? "bg-red-100 text-red-700" :
                      r.agebucket === "15-30 days" ? "bg-orange-100 text-orange-700" :
                      r.agebucket === "8-14 days" ? "bg-amber-100 text-amber-700" :
                      "bg-green-100 text-green-700"
                    }>{r.agebucket}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table></CardContent></Card>
          )}
        </main>
      </div>
    </div>
  )
}
