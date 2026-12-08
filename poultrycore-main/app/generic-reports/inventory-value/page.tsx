"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ArrowLeft, Boxes, Loader2 } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { getInventoryValueReport, type GenericInventoryValueReport } from "@/lib/api/generic"
// 611: the same stock by project / General / Unassigned, valued from its cost layers
import { getStockByScope, type StockByScope } from "@/lib/api/generic-stock-movements"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"

// The company's own currency and decimals (Generic regional settings, 587).
import { fmtMoney as formatCompanyMoney } from "@/lib/currency"
function fmt(n: number) {
  return formatCompanyMoney(n)
}

export default function InventoryValuePage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()
  const [report, setReport] = useState<GenericInventoryValueReport | null>(null)
  const [loading, setLoading] = useState(true)
  const { enabled: projectsOn } = useProjectsEnabled()
  const [byScope, setByScope] = useState<StockByScope[] | null>(null)
  useEffect(() => {
    if (!projectsOn) return
    getStockByScope().then(setByScope).catch(() => setByScope(null))
  }, [projectsOn])
  const scopeRows = (() => {
    const m = new Map<string, { scope: string; items: number; value: number; deferred: number; order: number }>()
    for (const it of byScope ?? []) for (const s of it.scopes) {
      if (!(s.quantity > 0)) continue
      const k = `${s.scopeKind}:${s.projectId ?? ""}`
      const r = m.get(k) ?? { scope: s.scope, items: 0, value: 0, deferred: 0, order: s.scopeKind === "General" ? 0 : s.scopeKind === "Project" ? 1 : 2 }
      r.items += 1; r.value += Number(s.acquisitionValue || 0); r.deferred += Number(s.deferredValue || 0)
      m.set(k, r)
    }
    return [...m.values()].sort((a, b) => a.order - b.order || a.scope.localeCompare(b.scope))
  })()

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    let cancelled = false
    ;(async () => {
      try {
        const data = await getInventoryValueReport()
        if (!cancelled) setReport(data)
      } catch (e: any) {
        if (!cancelled) toast({ title: "Could not load report", description: e?.message ?? String(e), variant: "destructive" })
      } finally { if (!cancelled) setLoading(false) }
    })()
    return () => { cancelled = true }
  }, [activeFarmType, router, toast])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <Link href="/generic-reports" className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700 mb-2">
            <ArrowLeft className="h-3 w-3 mr-1" /> Back to reports
          </Link>
          <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2 mb-4">
            <Boxes className="h-6 w-6 text-orange-600" /> Inventory value
          </h1>

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : !report ? null : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
                <Stat title="Total cost value"   value={fmt(report.totalCostValue)} />
                <Stat title="Total retail value" value={fmt(report.totalRetailValue)} accent="emerald" />
                <Stat title="Products"           value={report.productCount.toString()} />
              </div>

              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-base">By category</CardTitle></CardHeader>
                <CardContent className="p-0">
                  {report.byCategory.length === 0 ? (
                    <p className="text-slate-500 text-sm p-4">No tracked products.</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Category</TableHead>
                          <TableHead className="text-right">Products</TableHead>
                          <TableHead className="text-right">Units</TableHead>
                          <TableHead className="text-right">Cost value</TableHead>
                          <TableHead className="text-right">Retail value</TableHead>
                          <TableHead className="text-right">Potential margin</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {report.byCategory.map((r, i) => (
                          <TableRow key={r.genericProductCategoryId ?? `row-${i}`}>
                            <TableCell className="font-medium">{r.categoryName}</TableCell>
                            <TableCell className="text-right">{r.productCount}</TableCell>
                            <TableCell className="text-right">{r.totalUnits}</TableCell>
                            <TableCell className="text-right">{fmt(r.totalCostValue)}</TableCell>
                            <TableCell className="text-right">{fmt(r.totalRetailValue)}</TableCell>
                            <TableCell className="text-right text-emerald-700 font-semibold">{fmt(r.totalRetailValue - r.totalCostValue)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>

              {projectsOn && scopeRows.length > 0 && (
                <Card className="mt-4">
                  <CardHeader className="pb-2"><CardTitle className="text-base">By project / contract</CardTitle></CardHeader>
                  <CardContent className="p-0">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Project / scope</TableHead>
                          <TableHead className="text-right">Items held</TableHead>
                          <TableHead className="text-right">Acquisition value</TableHead>
                          <TableHead className="text-right">Not yet expensed</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {scopeRows.map((r) => (
                          <TableRow key={r.scope}>
                            <TableCell className="font-medium">{r.scope}</TableCell>
                            <TableCell className="text-right">{r.items}</TableCell>
                            <TableCell className="text-right">{fmt(r.value)}</TableCell>
                            <TableCell className="text-right">{fmt(r.deferred)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <p className="px-4 py-2 text-xs text-slate-500">Valued from each item&apos;s own cost records (what it cost), not the product cost price used above.</p>
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  )
}

function Stat({ title, value, accent = "slate" }: { title: string; value: string; accent?: "slate" | "emerald" }) {
  return (
    <Card>
      <CardHeader className="pb-1"><CardTitle className="text-xs uppercase tracking-wide text-slate-500">{title}</CardTitle></CardHeader>
      <CardContent><div className={`text-2xl font-semibold ${accent === "emerald" ? "text-emerald-700" : "text-slate-900"}`}>{value}</div></CardContent>
    </Card>
  )
}
