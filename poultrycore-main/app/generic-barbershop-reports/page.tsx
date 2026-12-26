"use client"
import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { BarChart3, Users, Clock, TrendingUp } from "lucide-react"
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts"
import { BarbershopShell } from "@/components/generic/barbershop/barbershop-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { type BarbershopReport, type BarbershopWalkin, getBarbershopReport, getWalkins } from "@/lib/api/generic-barbershop"
import { getSales, getStaff, type GenericSale, type GenericStaff } from "@/lib/api/generic"
import { companyDaysFromToday, companyToday } from "@/lib/regional/business-time"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

type BarberRow = { name: string; staffId: number | null; saleCount: number; revenue: number; tips: number; commissionRate: number; commission: number }

/** Extract "Barber: Firstname Lastname" from sale notes */
function extractBarber(notes: string | null | undefined): string | null {
  if (!notes) return null
  const m = notes.match(/Barber:\s*([^·]+)/)
  return m ? m[1].trim() : null
}

/** Extract tip amount from sale notes */
function extractTip(notes: string | null | undefined): number {
  if (!notes) return 0
  const m = notes.match(/Tip:\s*(\d+(?:\.\d+)?)/)
  return m ? parseFloat(m[1]) : 0
}

function Content() {
  const { toast } = useToast(); const fmt = useFmt()
  const [from, setFrom] = useState(() => companyDaysFromToday(-30))
  const [to, setTo] = useState(() => companyToday())
  const [report, setReport] = useState<BarbershopReport | null>(null)
  const [sales, setSales] = useState<GenericSale[]>([])
  const [staff, setStaff] = useState<GenericStaff[]>([])
  const [walkins, setWalkins] = useState<BarbershopWalkin[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [r, s, st, w] = await Promise.all([
        getBarbershopReport(from, to),
        getSales("Approved"),
        getStaff(),
        getWalkins(),
      ])
      setReport(r)
      setSales(s)
      setStaff(st.filter((x) => x.isActive && !x.isDeleted))
      setWalkins(w)
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [from, to, toast])
  useEffect(() => { load() }, [load])

  // Filter barbershop sales in date range
  const barbershopSales = useMemo(() =>
    sales.filter((s) => s.salesChannel === "Barbershop" && s.saleDate?.slice(0, 10) >= from && s.saleDate?.slice(0, 10) <= to),
    [sales, from, to]
  )

  // Build per-barber stats
  const barberRows = useMemo(() => {
    const map = new Map<string, BarberRow>()
    for (const sale of barbershopSales) {
      const barberName = extractBarber(sale.notes) || "Unassigned"
      const tip = extractTip(sale.notes)
      const existing = map.get(barberName) ?? { name: barberName, staffId: null, saleCount: 0, revenue: 0, tips: 0, commissionRate: 0, commission: 0 }
      existing.saleCount++
      existing.revenue += sale.totalAmount - tip
      existing.tips += tip
      map.set(barberName, existing)
    }
    // Match staff to get commission rates
    for (const [name, row] of map) {
      if (name === "Unassigned") continue
      const match = staff.find((s) => `${s.firstName} ${s.lastName}`.trim() === name)
      if (match) {
        row.staffId = match.genericStaffId
        row.commissionRate = match.commissionRate ?? 0
        row.commission = Math.round(row.revenue * (row.commissionRate / 100) * 100) / 100
      }
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue)
  }, [barbershopSales, staff])

  const totalRevenue = barberRows.reduce((s, r) => s + r.revenue, 0)
  const totalTips = barberRows.reduce((s, r) => s + r.tips, 0)
  const totalCommission = barberRows.reduce((s, r) => s + r.commission, 0)
  const totalSales = barberRows.reduce((s, r) => s + r.saleCount, 0)

  // Busiest hours: count completed walkins by hour
  const hourlyData = useMemo(() => {
    const counts = new Array(24).fill(0)
    const filtered = walkins.filter((w) => w.status === "Completed" && w.createdat?.slice(0, 10) >= from && w.createdat?.slice(0, 10) <= to)
    for (const w of filtered) {
      const hour = new Date(w.createdat).getHours()
      counts[hour]++
    }
    // Only show hours 6-22 (typical business hours)
    return counts.slice(6, 22).map((count, i) => ({ hour: `${i + 6}:00`, count }))
  }, [walkins, from, to])

  // Service popularity: sorted by count desc (from backend report)
  const servicePopularity = useMemo(() => {
    if (!report?.serviceBreakdown) return []
    return [...report.serviceBreakdown].sort((a, b) => b.count - a.count)
  }, [report])

  return (
    <BarbershopShell title="Barbershop Reports" subtitle="Service breakdown, barber performance and commissions">
      <div className="flex items-center gap-2 flex-wrap">
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-auto" />
        <span className="text-sm text-slate-500">to</span>
        <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-auto" />
        <Button variant="outline" onClick={load} disabled={loading}>Refresh</Button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Total Sales</p>
          <p className="text-lg font-semibold text-slate-900">{totalSales}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Revenue</p>
          <p className="text-lg font-semibold text-emerald-600">{fmt(totalRevenue)}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Tips</p>
          <p className="text-lg font-semibold text-blue-600">{fmt(totalTips)}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Commissions</p>
          <p className="text-lg font-semibold text-amber-600">{fmt(totalCommission)}</p>
        </div>
      </div>

      {loading && <div className="text-center py-12 text-slate-500">Loading...</div>}

      {/* Per-Barber Revenue & Commission */}
      {!loading && barberRows.length > 0 && (
        <div className="rounded-lg border bg-white overflow-hidden">
          <div className="px-4 py-2 border-b bg-slate-50 font-medium text-sm flex items-center gap-2"><Users className="h-4 w-4" /> Barber Performance</div>
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-slate-500">
              <th className="px-4 py-2">Barber</th>
              <th className="px-4 py-2 text-right">Sales</th>
              <th className="px-4 py-2 text-right">Revenue</th>
              <th className="px-4 py-2 text-right">Tips</th>
              <th className="px-4 py-2 text-right">Rate</th>
              <th className="px-4 py-2 text-right">Commission</th>
            </tr></thead>
            <tbody>
              {barberRows.map((r, i) => (
                <tr key={i} className="border-b last:border-0">
                  <td className="px-4 py-2 font-medium">{r.name}</td>
                  <td className="px-4 py-2 text-right">{r.saleCount}</td>
                  <td className="px-4 py-2 text-right">{fmt(r.revenue)}</td>
                  <td className="px-4 py-2 text-right text-blue-600">{r.tips > 0 ? fmt(r.tips) : "—"}</td>
                  <td className="px-4 py-2 text-right text-slate-500">{r.commissionRate > 0 ? `${r.commissionRate}%` : "—"}</td>
                  <td className="px-4 py-2 text-right font-medium text-amber-700">{r.commission > 0 ? fmt(r.commission) : "—"}</td>
                </tr>
              ))}
              {barberRows.length > 1 && (
                <tr className="bg-slate-50 font-medium">
                  <td className="px-4 py-2">Total</td>
                  <td className="px-4 py-2 text-right">{totalSales}</td>
                  <td className="px-4 py-2 text-right">{fmt(totalRevenue)}</td>
                  <td className="px-4 py-2 text-right text-blue-600">{fmt(totalTips)}</td>
                  <td className="px-4 py-2 text-right"></td>
                  <td className="px-4 py-2 text-right text-amber-700">{fmt(totalCommission)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Charts row: Busiest Hours + Service Popularity */}
      {!loading && (hourlyData.some((d) => d.count > 0) || servicePopularity.length > 0) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Busiest Hours */}
          {hourlyData.some((d) => d.count > 0) && (
            <div className="rounded-lg border bg-white overflow-hidden">
              <div className="px-4 py-2 border-b bg-slate-50 font-medium text-sm flex items-center gap-2"><Clock className="h-4 w-4" /> Busiest Hours</div>
              <div className="p-4 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hourlyData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="hour" tick={{ fontSize: 11 }} interval={1} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Completions" fill="#d97706" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Service Popularity */}
          {servicePopularity.length > 0 && (
            <div className="rounded-lg border bg-white overflow-hidden">
              <div className="px-4 py-2 border-b bg-slate-50 font-medium text-sm flex items-center gap-2"><TrendingUp className="h-4 w-4" /> Service Popularity</div>
              <div className="p-4 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={servicePopularity} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="servicename" width={100} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(v: number, name: string) => [name === "revenue" ? fmt(v) : v, name === "revenue" ? "Revenue" : "Count"]} />
                    <Bar dataKey="count" name="Count" fill="#2563eb" radius={[0, 3, 3, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Service Breakdown (table) */}
      {!loading && report?.serviceBreakdown && report.serviceBreakdown.length > 0 && (
        <div className="rounded-lg border bg-white overflow-hidden">
          <div className="px-4 py-2 border-b bg-slate-50 font-medium text-sm flex items-center gap-2"><BarChart3 className="h-4 w-4" /> Service Breakdown</div>
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-slate-500">
              <th className="px-4 py-2">Service</th>
              <th className="px-4 py-2 text-right">Count</th>
              <th className="px-4 py-2 text-right">Revenue</th>
            </tr></thead>
            <tbody>{report.serviceBreakdown.map((r, i) => (
              <tr key={i} className="border-b last:border-0">
                <td className="px-4 py-2">{r.servicename}</td>
                <td className="px-4 py-2 text-right">{r.count}</td>
                <td className="px-4 py-2 text-right font-medium">{fmt(r.revenue)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      {!loading && !report && barberRows.length === 0 && (
        <div className="text-center py-12 text-slate-500">No data for this period</div>
      )}
    </BarbershopShell>
  )
}
