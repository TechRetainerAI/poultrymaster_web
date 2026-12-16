"use client"

// Daily Business Summary: a snapshot of today and the last 7 days, from the
// dashboard API -- sales, spending, profit, cash, stock, what is owed, and what
// needs attention. A snapshot, so it has no date range.

import { useCallback, useEffect, useMemo, useState } from "react"
import { Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, type Finding } from "@/components/generic/reports/report-parts"
import { getDashboard, type GenericDashboard } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

type Account = GenericDashboard["cashAccounts"][number]

export default function DailyBusinessSummaryPage() {
  const fmt = useFmt()
  const [data, setData] = useState<GenericDashboard | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setBusy(true); setError(null)
    try { setData(await getDashboard()) }
    catch (e: any) { setError(e?.message ?? String(e)) }
    finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const t = data?.today
  const w = data?.week
  const a = data?.alerts
  const accts = useMemo(() => (data?.cashAccounts ?? []).filter((x) => x.isActive), [data])

  const columns = useMemo<GridColumn<Account>[]>(() => [
    { key: "account", header: "Account", value: (x) => x.accountName, primary: true },
    { key: "type", header: "Type", value: (x) => x.accountType, cellClassName: "text-slate-500" },
    { key: "balance", header: "Balance now", value: (x) => x.currentBalance, format: "money", total: "sum",
      cellClassName: (x) => (x.currentBalance < 0 ? "text-rose-700 font-semibold" : "font-semibold") },
  ], [])
  const grid = useReportGrid(columns, accts, { sort: { key: "balance", dir: "desc" }, totalsLabel: "Total cash" })

  const findings: Finding[] = []
  if (a) {
    if (a.lowStockCount > 0) findings.push({ tone: "warn", text: <>{a.lowStockCount} product{a.lowStockCount === 1 ? " is" : "s are"} running low on stock.</> })
    if (a.customersOwingCount > 0) findings.push({ tone: "warn", text: <>{a.customersOwingCount} customer{a.customersOwingCount === 1 ? " owes" : "s owe"} you money ({fmt(t?.customerDebt ?? 0)}).</> })
    if (a.suppliersOwedCount > 0) findings.push({ tone: "info", text: <>You owe {a.suppliersOwedCount} supplier{a.suppliersOwedCount === 1 ? "" : "s"} ({fmt(t?.supplierDebt ?? 0)}).</> })
    if (a.pendingClosingsCount > 0) findings.push({ tone: "info", text: <>{a.pendingClosingsCount} daily closing{a.pendingClosingsCount === 1 ? " is" : "s are"} waiting for approval.</> })
    if (a.draftSalesCount > 0) findings.push({ tone: "info", text: <>{a.draftSalesCount} sale{a.draftSalesCount === 1 ? " is" : "s are"} still in draft.</> })
    if (a.draftExpensesCount > 0) findings.push({ tone: "info", text: <>{a.draftExpensesCount} expense{a.draftExpensesCount === 1 ? " is" : "s are"} still in draft.</> })
  }

  const metricRows: [string, string][] = t ? [
    ["Today: sales", fmt(t.todaySales)],
    ["Today: expenses", fmt(t.todayExpenses)],
    ["Today: gross profit", fmt(t.todayGrossProfit)],
    ["Today: purchases paid", fmt(t.todayPurchasesPaid)],
    ["Cash at hand", fmt(t.cashAtHand)],
    ["Stock value", fmt(t.inventoryValue)],
    ["Owed by customers", fmt(t.customerDebt)],
    ["Owed to suppliers", fmt(t.supplierDebt)],
    ["Last 7 days: sales", fmt(w?.weekSales ?? 0)],
    ["Last 7 days: expenses", fmt(w?.weekExpenses ?? 0)],
    ["Last 7 days: gross profit", fmt(w?.weekGrossProfit ?? 0)],
    ["Last 7 days: purchases paid", fmt(w?.weekPurchasesPaid ?? 0)],
    ...(w?.topSellingItem ? [["Top selling item (7 days)", `${w.topSellingItem} (${w.topSellingQuantity} units)`] as [string, string]] : []),
    ...(w?.topExpenseCategory ? [["Top expense category (7 days)", `${w.topExpenseCategory} (${fmt(w.topExpenseAmount)})`] as [string, string]] : []),
  ] : []

  const sales = t?.todaySales ?? 0
  const yesterday = t?.yesterdaySales ?? 0

  return (
    <GenericReportShell
      title="Daily business summary"
      description="Today's snapshot and the last 7 days at a glance."
      busy={busy && !data}
      error={error}
      onClearError={() => setError(null)}
      actions={
        <Button size="sm" variant="outline" className="gap-1" onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Refresh
        </Button>
      }
      summary={data ? <>
        <KpiTile label="Sales today" value={fmt(sales)} change={yesterday ? ((sales - yesterday) / Math.abs(yesterday)) * 100 : null}
          hint={`${fmt(yesterday)} yesterday`} />
        <KpiTile label="Expenses today" value={fmt(t?.todayExpenses ?? 0)} />
        <KpiTile label="Gross profit today" value={fmt(t?.todayGrossProfit ?? 0)} tone={(t?.todayGrossProfit ?? 0) >= 0 ? "good" : "bad"} />
        <KpiTile label="Cash at hand" value={fmt(t?.cashAtHand ?? 0)} hint="All active accounts" />
      </> : undefined}
      pdf={() => ({
        title: "Daily business summary",
        filename: "daily-summary",
        recordLabel: "figures",
        columns: [{ header: "Figure" }, { header: "Value", align: "right" }],
        rows: metricRows,
      })}
      mobileCards={false}
    >
      {!data ? (
        <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-slate-500">No data available.</div>
      ) : (
        <div className="space-y-6">
          <section>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Position today</h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <KpiTile label="Stock value" value={fmt(t?.inventoryValue ?? 0)} />
              <KpiTile label="Owed by customers" value={fmt(t?.customerDebt ?? 0)} />
              <KpiTile label="Owed to suppliers" value={fmt(t?.supplierDebt ?? 0)} />
              <KpiTile label="Purchases paid today" value={fmt(t?.todayPurchasesPaid ?? 0)} />
            </div>
          </section>

          <section>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Last 7 days</h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <KpiTile label="Sales" value={fmt(w?.weekSales ?? 0)} />
              <KpiTile label="Expenses" value={fmt(w?.weekExpenses ?? 0)} />
              <KpiTile label="Gross profit" value={fmt(w?.weekGrossProfit ?? 0)} tone={(w?.weekGrossProfit ?? 0) >= 0 ? "good" : "bad"} />
              <KpiTile label="Purchases paid" value={fmt(w?.weekPurchasesPaid ?? 0)} />
            </div>
            {(w?.topSellingItem || w?.topExpenseCategory) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                {w?.topSellingItem && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                    <div className="text-xs font-medium text-emerald-700">Top selling item</div>
                    <div className="text-base font-semibold text-emerald-900 mt-1">{w.topSellingItem}</div>
                    <div className="text-xs text-emerald-700">{w.topSellingQuantity} units sold</div>
                  </div>
                )}
                {w?.topExpenseCategory && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                    <div className="text-xs font-medium text-amber-700">Top expense category</div>
                    <div className="text-base font-semibold text-amber-900 mt-1">{w.topExpenseCategory}</div>
                    <div className="text-xs text-amber-700">{fmt(w.topExpenseAmount)}</div>
                  </div>
                )}
              </div>
            )}
          </section>

          <div className="grid gap-4 lg:grid-cols-2 items-start">
            {accts.length > 0 && <ReportGrid grid={grid} caption="Cash accounts" rowKey={(x) => x.genericCashAccountId} />}
            <Findings items={findings.length ? findings : [{ tone: "good", text: "Nothing needs your attention right now." }]} />
          </div>
        </div>
      )}
    </GenericReportShell>
  )
}
