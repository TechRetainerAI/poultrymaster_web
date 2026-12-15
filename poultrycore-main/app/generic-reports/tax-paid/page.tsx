"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Receipt, Loader2, Printer } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { getPurchases } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

export default function TaxPaidReportPage() {
  const router = useRouter()
  const logout = useLogout()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const gh = useFmt()

  const [purchases, setPurchases] = useState<any[]>([])
  const [busy, setBusy] = useState(true)
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    getPurchases().then(p => setPurchases(p.filter((x: any) => (x.taxAmount ?? 0) > 0)))
      .catch(e => toast({ title: "Failed", description: e?.message, variant: "destructive" }))
      .finally(() => setBusy(false))
  }, [activeFarmType])

  const filtered = purchases.filter((p: any) => {
    if (fromDate && new Date(p.purchaseDate) < new Date(fromDate)) return false
    if (toDate && new Date(p.purchaseDate) > new Date(toDate + "T23:59:59")) return false
    return true
  })

  const totalTax = filtered.reduce((s: number, x: any) => s + (x.taxAmount ?? 0), 0)

  function handlePrint() {
    const w = window.open("", "_blank", "width=800,height=600")
    if (!w) return
    w.document.write(`<html><head><title>Tax Paid on Purchases</title>
      <style>body{font-family:sans-serif;padding:20px;max-width:800px;margin:0 auto}
      table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;font-size:12px}
      th{background:#f5f5f5}.right{text-align:right}h1{font-size:20px}</style></head><body>
      <h1>Tax Paid on Purchases</h1>
      <p style="color:#666">${fromDate || "Start"} — ${toDate || "Today"} · Total Tax Paid: <strong>${gh(totalTax)}</strong></p>
      <table><thead><tr><th>Date</th><th>Supplier</th><th>Product</th>
      <th class="right">Amount</th><th class="right">Tax Paid</th></tr></thead><tbody>
      ${filtered.map((p: any) => `<tr><td>${new Date(p.purchaseDate).toLocaleDateString()}</td>
      <td>${p.supplierName ?? "—"}</td><td>${p.productName ?? "—"}</td>
      <td class="right">${gh(p.totalAmount ?? 0)}</td><td class="right">${gh(p.taxAmount ?? 0)}</td></tr>`).join("")}
      <tr style="font-weight:bold"><td colspan="4">Total</td><td class="right">${gh(totalTax)}</td></tr>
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
            <h1 className="text-xl font-semibold flex items-center gap-2"><Receipt className="h-5 w-5 text-blue-600" /> Tax Paid on Purchases</h1>
            <Button variant="outline" onClick={handlePrint}><Printer className="h-4 w-4 mr-1" /> Print</Button>
          </div>
          <div className="mb-4 flex gap-3 items-end">
            <div><Label className="text-xs">From</Label><Input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="w-40" /></div>
            <div><Label className="text-xs">To</Label><Input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="w-40" /></div>
          </div>
          <Card className="mb-4"><CardContent className="p-4"><div className="text-xs text-slate-500">Total Tax Paid on Purchases</div><div className="text-3xl font-bold text-blue-600">{gh(totalTax)}</div><div className="text-xs text-slate-400">{filtered.length} taxable purchases</div></CardContent></Card>
          {busy ? <Card><CardContent className="p-6 text-slate-500"><Loader2 className="h-4 w-4 animate-spin inline mr-2" />Loading…</CardContent></Card> : (
            <Card><CardContent className="p-0"><Table>
              <TableHeader><TableRow>
                <TableHead>Date</TableHead><TableHead>Supplier</TableHead><TableHead>Product</TableHead>
                <TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Tax Paid</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {filtered.map((p: any, i: number) => (
                  <TableRow key={i}>
                    <TableCell className="text-xs">{new Date(p.purchaseDate).toLocaleDateString()}</TableCell>
                    <TableCell>{p.supplierName ?? "—"}</TableCell>
                    <TableCell>{p.productName ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{gh(p.totalAmount ?? 0)}</TableCell>
                    <TableCell className="text-right tabular-nums text-blue-600 font-medium">{gh(p.taxAmount ?? 0)}</TableCell>
                  </TableRow>
                ))}
                {filtered.length > 0 && <TableRow className="bg-slate-50 font-bold"><TableCell colSpan={4}>Total</TableCell><TableCell className="text-right tabular-nums text-blue-600">{gh(totalTax)}</TableCell></TableRow>}
              </TableBody>
            </Table></CardContent></Card>
          )}
        </main>
      </div>
    </div>
  )
}
