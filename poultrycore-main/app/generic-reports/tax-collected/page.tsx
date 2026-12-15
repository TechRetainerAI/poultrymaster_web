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
import { getSales, type GenericSale } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

export default function TaxCollectedReportPage() {
  const router = useRouter()
  const logout = useLogout()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const gh = useFmt()

  const [sales, setSales] = useState<GenericSale[]>([])
  const [busy, setBusy] = useState(true)
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    getSales().then(s => setSales(s.filter((x: any) => x.status === "Approved" && (x.taxAmount ?? 0) > 0)))
      .catch(e => toast({ title: "Failed", description: e?.message, variant: "destructive" }))
      .finally(() => setBusy(false))
  }, [activeFarmType])

  const filtered = sales.filter((s: any) => {
    if (fromDate && new Date(s.saleDate) < new Date(fromDate)) return false
    if (toDate && new Date(s.saleDate) > new Date(toDate + "T23:59:59")) return false
    return true
  })

  const totalTax = filtered.reduce((s: number, x: any) => s + (x.taxAmount ?? 0), 0)

  function handlePrint() {
    const w = window.open("", "_blank", "width=800,height=600")
    if (!w) return
    w.document.write(`<html><head><title>Tax Collected Report</title>
      <style>body{font-family:sans-serif;padding:20px;max-width:800px;margin:0 auto}
      table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;font-size:12px}
      th{background:#f5f5f5}.right{text-align:right}h1{font-size:20px}</style></head><body>
      <h1>Tax Collected on Sales</h1>
      <p style="color:#666">${fromDate || "Start"} — ${toDate || "Today"} · Total Tax: <strong>${gh(totalTax)}</strong></p>
      <table><thead><tr><th>Date</th><th>Customer</th><th>Sale Type</th>
      <th class="right">Sale Amount</th><th class="right">Tax Collected</th></tr></thead><tbody>
      ${filtered.map((s: any) => `<tr><td>${new Date(s.saleDate).toLocaleDateString()}</td>
      <td>${s.customerName ?? "Walk-in"}</td><td>${s.salesType}</td>
      <td class="right">${gh(s.totalAmount ?? 0)}</td><td class="right">${gh(s.taxAmount ?? 0)}</td></tr>`).join("")}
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
            <h1 className="text-xl font-semibold flex items-center gap-2"><Receipt className="h-5 w-5 text-red-600" /> Tax Collected on Sales</h1>
            <Button variant="outline" onClick={handlePrint}><Printer className="h-4 w-4 mr-1" /> Print</Button>
          </div>
          <div className="mb-4 flex gap-3 items-end">
            <div><Label className="text-xs">From</Label><Input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="w-40" /></div>
            <div><Label className="text-xs">To</Label><Input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="w-40" /></div>
          </div>
          <Card className="mb-4"><CardContent className="p-4"><div className="text-xs text-slate-500">Total Tax Collected</div><div className="text-3xl font-bold text-red-600">{gh(totalTax)}</div><div className="text-xs text-slate-400">{filtered.length} taxable sales</div></CardContent></Card>
          {busy ? <Card><CardContent className="p-6 text-slate-500"><Loader2 className="h-4 w-4 animate-spin inline mr-2" />Loading…</CardContent></Card> : (
            <Card><CardContent className="p-0"><Table>
              <TableHeader><TableRow>
                <TableHead>Date</TableHead><TableHead>Customer</TableHead><TableHead>Type</TableHead>
                <TableHead className="text-right">Sale Amount</TableHead><TableHead className="text-right">Tax</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {filtered.map((s: any) => (
                  <TableRow key={s.genericSaleId}>
                    <TableCell className="text-xs">{new Date(s.saleDate).toLocaleDateString()}</TableCell>
                    <TableCell>{s.customerName ?? "Walk-in"}</TableCell>
                    <TableCell className="text-xs">{s.salesType}</TableCell>
                    <TableCell className="text-right tabular-nums">{gh(s.totalAmount ?? 0)}</TableCell>
                    <TableCell className="text-right tabular-nums text-red-600 font-medium">{gh(s.taxAmount ?? 0)}</TableCell>
                  </TableRow>
                ))}
                {filtered.length > 0 && <TableRow className="bg-slate-50 font-bold"><TableCell colSpan={4}>Total</TableCell><TableCell className="text-right tabular-nums text-red-600">{gh(totalTax)}</TableCell></TableRow>}
              </TableBody>
            </Table></CardContent></Card>
          )}
        </main>
      </div>
    </div>
  )
}
