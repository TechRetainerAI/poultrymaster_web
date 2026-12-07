"use client"

// One livestock payroll run -- poultry's /poultry-payroll/[id]: the run's
// totals and pay date, the employee breakdown, year-to-date totals (overall
// and by staff, from the paid runs of the same year), the staff-pay cost it
// records and its audit trail. Changes are made from the Payroll page (597).

import { useEffect, useMemo, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Banknote, Loader2 } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { getPayroll, listPayrolls, type Payroll, type PayrollLine } from "@/lib/api/livestock"

const STATUS_STYLE: Record<string, string> = {
  Draft: "bg-slate-100 text-slate-700",
  Approved: "bg-blue-100 text-blue-700",
  Paid: "bg-green-100 text-green-700",
  Cancelled: "bg-rose-100 text-rose-700",
  Reversed: "bg-amber-100 text-amber-700",
}
const d = (s?: string | null) => (s ? s.split("T")[0] : "—")
/** Everything taken off a line: itemised deductions, advance repayment, pay kept as credit. */
const lineDeductions = (l: PayrollLine) => Math.max(0, (Number(l.gross) || 0) - (Number(l.net) || 0))
const lineDaily = (l: PayrollLine) => (Number(l.days) || 0) * (Number(l.dailyRate) || 0)

export default function LivestockPayrollDetailPage() {
  const router = useRouter()
  const params = useParams<{ id: string }>()
  const id = Number(params?.id)
  const { toast } = useToast()
  const gh = useFmt()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()

  const [run, setRun] = useState<Payroll | null>(null)
  const [all, setAll] = useState<Payroll[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Livestock") { router.replace("/dashboard"); return }
    if (id) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, id])

  async function load() {
    setLoading(true)
    try {
      const [r, list] = await Promise.all([getPayroll(id), listPayrolls("Paid").catch(() => [] as Payroll[])])
      setRun(r); setAll(list)
    } catch (e: any) { toast({ title: "Could not load run", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }

  // Year to date: the paid runs of this run's year.
  const ytd = useMemo(() => {
    if (!run) return null
    const year = Number((run.payDate ?? run.periodEnd).slice(0, 4))
    const runs = all.filter((r) => Number((r.payDate ?? r.periodEnd).slice(0, 4)) === year)
    const byStaff = new Map<number, { staffId: number; staffName: string; role: string | null; gross: number; deductions: number; net: number }>()
    for (const r of runs) for (const l of r.lines) {
      const s = byStaff.get(l.staffId) ?? { staffId: l.staffId, staffName: l.staffName, role: l.role, gross: 0, deductions: 0, net: 0 }
      s.gross += Number(l.gross) || 0; s.deductions += lineDeductions(l); s.net += Number(l.net) || 0
      byStaff.set(l.staffId, s)
    }
    return {
      year,
      gross: runs.reduce((t, r) => t + r.gross, 0),
      net: runs.reduce((t, r) => t + r.net, 0),
      runs: runs.length,
      staffPaid: byStaff.size,
      byStaff: [...byStaff.values()].sort((a, b) => b.net - a.net),
    }
  }, [run, all])

  const runDeductions = run ? run.deductions + run.loanRepayments + run.keptAsCredit : 0

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2 text-slate-600">
            <Link href="/livestock-payroll"><ArrowLeft className="h-4 w-4 mr-1" /> Back to Payroll</Link>
          </Button>

          {loading ? (
            <div className="p-6 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : !run ? (
            <div className="p-8 text-center text-slate-500">Payroll run not found.</div>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                  <Banknote className="h-6 w-6 text-amber-700" />
                  Payroll · {d(run.periodStart)} → {d(run.periodEnd)}
                </h1>
                <Badge className={STATUS_STYLE[run.status] ?? ""}>{run.status}</Badge>
                <span className="text-sm text-slate-500">{run.runNumber}{run.templateName ? ` · from ${run.templateName}` : ""}</span>
              </div>

              {/* Run summary */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Gross pay</div><div className="text-xl font-semibold tabular-nums">{gh(run.gross)}</div></CardContent></Card>
                <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Deductions</div><div className="text-xl font-semibold tabular-nums text-rose-600">{gh(runDeductions)}</div></CardContent></Card>
                <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Net pay</div><div className="text-xl font-semibold tabular-nums text-green-700">{gh(run.net)}</div></CardContent></Card>
                <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Pay date</div><div className="text-xl font-semibold">{d(run.payDate)}</div></CardContent></Card>
              </div>

              {/* Employee breakdown */}
              <Card className="mb-4">
                <CardContent className="p-4">
                  <div className="mb-2 font-medium text-slate-700">Employee breakdown</div>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Staff</TableHead><TableHead>Role</TableHead>
                          <TableHead className="text-right">Basic</TableHead><TableHead className="text-right">Daily</TableHead>
                          <TableHead className="text-right">Commission</TableHead><TableHead className="text-right">Bonus</TableHead>
                          <TableHead className="text-right">Deductions</TableHead><TableHead className="text-right">Net</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {run.lines.length === 0 ? (
                          <TableRow><TableCell colSpan={8} className="text-center text-slate-500 py-4">No staff lines.</TableCell></TableRow>
                        ) : run.lines.map((l) => (
                          <TableRow key={l.lineId}>
                            <TableCell className="font-medium">{l.staffName}</TableCell>
                            <TableCell>{l.role ?? "—"}</TableCell>
                            <TableCell className="text-right tabular-nums">{gh(l.basic)}</TableCell>
                            <TableCell className="text-right tabular-nums" title={l.days ? `${l.days} days × ${gh(l.dailyRate ?? 0)}` : undefined}>{gh(lineDaily(l))}</TableCell>
                            <TableCell className="text-right tabular-nums">{gh(l.commission)}</TableCell>
                            <TableCell className="text-right tabular-nums">{gh(l.bonus)}</TableCell>
                            <TableCell className="text-right tabular-nums"
                              title={[...l.deductionItems.map((x) => `${x.description} ${gh(x.amount)}`),
                                l.loanRepayment ? `Advance repayment ${gh(l.loanRepayment)}` : "", l.keepCredit ? `Kept as credit ${gh(l.keepCredit)}` : ""].filter(Boolean).join("\n") || undefined}>
                              {gh(lineDeductions(l))}
                            </TableCell>
                            <TableCell className="text-right tabular-nums font-semibold">{gh(l.net)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>

              {/* YTD */}
              {ytd && (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                    <Card><CardContent className="p-4"><div className="text-xs text-slate-500">YTD gross ({ytd.year})</div><div className="text-lg font-semibold tabular-nums">{gh(ytd.gross)}</div></CardContent></Card>
                    <Card><CardContent className="p-4"><div className="text-xs text-slate-500">YTD net paid</div><div className="text-lg font-semibold tabular-nums text-green-700">{gh(ytd.net)}</div></CardContent></Card>
                    <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Payroll runs</div><div className="text-lg font-semibold">{ytd.runs}</div></CardContent></Card>
                    <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Staff paid</div><div className="text-lg font-semibold">{ytd.staffPaid}</div></CardContent></Card>
                  </div>

                  {ytd.byStaff.length > 0 && (
                    <Card className="mb-4">
                      <CardContent className="p-4">
                        <div className="mb-2 font-medium text-slate-700">Year-to-date by staff ({ytd.year})</div>
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Staff</TableHead><TableHead>Role</TableHead>
                                <TableHead className="text-right">YTD gross</TableHead>
                                <TableHead className="text-right">YTD deductions</TableHead>
                                <TableHead className="text-right">YTD net</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {ytd.byStaff.map((s) => (
                                <TableRow key={s.staffId}>
                                  <TableCell className="font-medium">{s.staffName}</TableCell>
                                  <TableCell>{s.role ?? "—"}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(s.gross)}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(s.deductions)}</TableCell>
                                  <TableCell className="text-right tabular-nums font-semibold">{gh(s.net)}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </>
              )}

              {/* Linked expense + audit */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Card>
                  <CardContent className="p-4">
                    <div className="mb-2 font-medium text-slate-700">Linked expense</div>
                    {run.status === "Paid" ? (
                      <dl className="text-sm space-y-1">
                        <div className="flex justify-between"><dt className="text-slate-500">Category</dt><dd>Staff pay</dd></div>
                        <div className="flex justify-between"><dt className="text-slate-500">Amount</dt><dd className="tabular-nums font-medium">{gh(run.gross)}</dd></div>
                        <div className="flex justify-between"><dt className="text-slate-500">Date</dt><dd>{d(run.payDate)}</dd></div>
                        <div className="flex justify-between"><dt className="text-slate-500">Description</dt><dd className="text-right">Payroll {run.runNumber}</dd></div>
                      </dl>
                    ) : (
                      <p className="text-sm text-slate-500">
                        {run.status === "Reversed" ? "The staff-pay cost was removed when the run was reversed." : "No linked expense (staff pay is recorded when the run is paid)."}
                      </p>
                    )}
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <div className="mb-2 font-medium text-slate-700">Audit</div>
                    <dl className="text-sm space-y-1">
                      <div className="flex justify-between"><dt className="text-slate-500">Created by</dt><dd>{run.createdBy ? `${run.createdBy} · ${d(run.createdAt)}` : d(run.createdAt)}</dd></div>
                      <div className="flex justify-between"><dt className="text-slate-500">Approved</dt><dd>{run.approvedAt ? `${run.approvedBy ?? ""} · ${d(run.approvedAt)}` : "—"}</dd></div>
                      <div className="flex justify-between"><dt className="text-slate-500">Paid</dt><dd>{run.paidAt ? `${run.paidBy ?? ""} · ${d(run.paidAt)}` : "—"}</dd></div>
                      {run.reopenedAt && <div className="flex justify-between"><dt className="text-slate-500">Reopened</dt><dd>{d(run.reopenedAt)}</dd></div>}
                      {run.reopenReason && <div className="flex justify-between"><dt className="text-slate-500">Reopen reason</dt><dd className="text-right">{run.reopenReason}</dd></div>}
                      {run.cancelledAt && <div className="flex justify-between"><dt className="text-slate-500">Cancelled</dt><dd className="text-right">{d(run.cancelledAt)}{run.cancelReason ? ` · ${run.cancelReason}` : ""}</dd></div>}
                      {run.reversedAt && <div className="flex justify-between"><dt className="text-slate-500">Reversed</dt><dd className="text-right">{d(run.reversedAt)}{run.reverseReason ? ` · ${run.reverseReason}` : ""}</dd></div>}
                      <div className="flex justify-between"><dt className="text-slate-500">Cash account</dt><dd>{run.accountName ?? "—"}</dd></div>
                      {run.notes && <div className="flex justify-between gap-4"><dt className="text-slate-500">Notes</dt><dd className="text-right">{run.notes}</dd></div>}
                    </dl>
                  </CardContent>
                </Card>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  )
}
