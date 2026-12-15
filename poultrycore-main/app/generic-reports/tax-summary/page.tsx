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
import { Calculator, Loader2, Printer } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { getSales, type GenericSale } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

export default function TaxSummaryReportPage() {
  const router = useRouter()
  const logout = useLogout()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const gh = useFmt()

  const [sales, setSales] = useState<GenericSale[]>([])
  const [busy, setBusy] = useState(true)
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    void loadData()
  }, [activeFarmType])

  async function loadData() {
    if (!activeFarmId) return
    setBusy(true)
    try {
      const s = await getSales()
      setSales(s.filter((x: any) => x.status === "Approved"))
    } catch (e: any) { toast({ title: "Failed", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  const filtered = sales.filter((s: any) => {
    if (fromDate && new Date(s.saleDate) < new Date(fromDate)) return false
    if (toDate && new Date(s.saleDate) > new Date(toDate + "T23:59:59")) return false
    return true
  })

  const totalRevenue = filtered.reduce((s: number, x: any) => s + (x.totalAmount ?? 0), 0)
  const totalTax = filtered.reduce((s: number, x: any) => s + (x.taxAmount ?? 0), 0)
  const totalNet = totalRevenue - totalTax

  function handlePrint() {
    const w = window.open("", "_blank", "width=800,height=600")
    if (!w) return
    w.document.write(`<html><head><title>Tax Summary Report</title>
      <style>body{font-family:sans-serif;padding:20px;max-width:800px;margin:0 auto}
      table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #ddd;padding:8px;text-align:left}
      th{background:#f5f5f5}.right{text-align:right}h1{font-size:20px}
      .summary{margin:16px 0;padding:16px;background:#f9f9f9;border-radius:8px}</style></head><body>
      <h1>Tax Summary Report</h1>
      <p style="color:#666">${fromDate || "Start"} — ${toDate || "Today"} · Generated: ${new Date().toLocaleString()}</p>
      <div class="summary">
      <table style="border:none"><tr><td style="border:none"><strong>Total Revenue (incl. tax):</strong></td><td style="border:none" class="right"><strong>${gh(totalRevenue)}</strong></td></tr>
      <tr><td style="border:none"><strong>Total Tax Collected:</strong></td><td style="border:none" class="right"><strong style="color:#c00">${gh(totalTax)}</strong></td></tr>
      <tr><td style="border:none"><strong>Net Revenue (excl. tax):</strong></td><td style="border:none" class="right"><strong>${gh(totalNet)}</strong></td></tr>
      <tr><td style="border:none">Number of transactions:</td><td style="border:none" class="right">${filtered.length}</td></tr></table>
      </div>
      <p style="margin-top:40px;color:#999;font-size:11px">This is a summary report. For detailed tax filing, consult your accountant.</p>
      </body></html>`)
    w.document.close(); w.print()
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-xl font-semibold flex items-center gap-2"><Calculator className="h-5 w-5 text-violet-600" /> Tax Summary Report</h1>
            <Button variant="outline" onClick={handlePrint}><Printer className="h-4 w-4 mr-1" /> Print</Button>
          </div>

          <div className="mb-4 flex gap-3 items-end">
            <div><Label className="text-xs">From</Label><Input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="w-40" /></div>
            <div><Label className="text-xs">To</Label><Input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="w-40" /></div>
          </div>

          {busy ? <Card><CardContent className="p-6 text-slate-500"><Loader2 className="h-4 w-4 animate-spin inline mr-2" />Loading…</CardContent></Card> : (
            <>
              <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-3">
                <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Total Revenue (incl. tax)</div><div className="text-2xl font-bold">{gh(totalRevenue)}</div></CardContent></Card>
                <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Tax Collected</div><div className="text-2xl font-bold text-red-600">{gh(totalTax)}</div></CardContent></Card>
                <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Net Revenue</div><div className="text-2xl font-bold text-green-600">{gh(totalNet)}</div></CardContent></Card>
                <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Transactions</div><div className="text-2xl font-bold">{filtered.length}</div></CardContent></Card>
              </div>

              <Card><CardContent className="p-0">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Date</TableHead><TableHead>Customer</TableHead><TableHead>Type</TableHead>
                    <TableHead className="text-right">Subtotal</TableHead><TableHead className="text-right">Tax</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {filtered.slice(0, 100).map((s: any) => (
                      <TableRow key={s.genericSaleId}>
                        <TableCell className="text-xs">{new Date(s.saleDate).toLocaleDateString()}</TableCell>
                        <TableCell>{s.customerName ?? "Walk-in"}</TableCell>
                        <TableCell className="text-xs">{s.salesType}</TableCell>
                        <TableCell className="text-right tabular-nums">{gh(s.subtotalAmount ?? 0)}</TableCell>
                        <TableCell className="text-right tabular-nums text-red-600">{gh(s.taxAmount ?? 0)}</TableCell>
                        <TableCell className="text-right tabular-nums font-medium">{gh(s.totalAmount ?? 0)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-slate-50 font-bold">
                      <TableCell colSpan={3}>Total ({filtered.length} sales)</TableCell>
                      <TableCell className="text-right tabular-nums">{gh(totalNet)}</TableCell>
                      <TableCell className="text-right tabular-nums text-red-600">{gh(totalTax)}</TableCell>
                      <TableCell className="text-right tabular-nums">{gh(totalRevenue)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </CardContent></Card>
            </>
          )}
        </main>
      </div>
    </div>
  )
}
