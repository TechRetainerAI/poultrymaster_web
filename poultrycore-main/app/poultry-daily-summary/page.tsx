"use client"

/**
 * Daily Business Summary — poultry.
 *
 * Ported from the Water side (/water-reports/daily-summary): one day's income,
 * production, purchases, expenses, losses and cash position on a single
 * read-only page. Assembled client-side from existing list endpoints, so no new
 * backend surface was needed — the same trade-off the Water version makes.
 *
 * Income prefers the day's CLOSING, which is authoritative: it already merges
 * storefront and delivery-run sales without double counting, and carries the
 * cash / MoMo / bank split. With no closing yet, it falls back to the day's
 * driver returns, and says so in a footnote rather than quietly reporting a
 * smaller number as if it were the whole picture.
 *
 * PDF export goes through the browser's print pipeline; the chrome is excluded
 * with `print:hidden`.
 */

import { PrintLogo } from "@/components/company/company-logo"
import { useEffect, useState } from "react"
import { useEggBoxesSuffix } from "@/components/poultry/egg-quantity"
import { EGGS_PER_CRATE } from "@/lib/production/production-record-calc"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Loader2, Printer, ArrowLeft } from "lucide-react"
import Link from "next/link"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  listPoultryDailyClosings, listPoultryLossRecords, listPoultryRawMaterialPurchases,
} from "@/lib/api/poultry-inventory"
import { listPoultryDriverReturns } from "@/lib/api/poultry-distribution"
import { getEggProductions } from "@/lib/api/egg-production"
import { getExpenses } from "@/lib/api/expense"
import { getUserContext } from "@/lib/api/config"
import { useFmt, useFarmSettingsStore } from "@/lib/currency"

function isoDate(d: Date) { return d.toISOString().split("T")[0] }

type Summary = {
  eggsProduced: number
  brokenEggs: number
  productionCost: number
  closingStock: number
  mortality: number
  feedUsed: number
  rawMaterialPurchase: number
  expenses: number
  expensesByCategory: Record<string, number>
  losses: number
  closingStatus: string | null
  cashDifference: number | null
  income: {
    total: number
    cash: number
    moMo: number
    bank: number
    creditSales: number
    customerCollections: number
    eggsSold: number
    driverShortages: number
    /** Where the income figures came from, for the footnote. */
    source: "closing" | "returns" | "none"
  }
}

const EMPTY_INCOME = {
  total: 0, cash: 0, moMo: 0, bank: 0, creditSales: 0,
  customerCollections: 0, eggsSold: 0, driverShortages: 0, source: "none" as const,
}

export default function PoultryDailyBusinessSummaryPage() {
  const eggBoxes = useEggBoxesSuffix()   // 393: " (≈ 20 boxes)" on a box farm, else ""
  const fmtMoney = useFmt()
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const farmName = useAuthStore((s) => s.activeFarmName)
  const farmSettings = useFarmSettingsStore((s) => s.settings)
  const logout = useLogout()
  const { toast } = useToast()

  const [date, setDate] = useState(isoDate(new Date()))
  const [busy, setBusy] = useState(false)
  const [summary, setSummary] = useState<Summary | null>(null)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Poultry") { router.replace("/dashboard"); return }
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, date])

  async function load() {
    setBusy(true)
    try {
      // Match on the date part only — these endpoints return timestamps, and
      // some rows carry a time component while others do not.
      const onDate = (d?: string | null) => (d ?? "").slice(0, 10) === date

      // getEggProductions and getExpenses only scope to a farm when they are GIVEN
      // one — called bare they query unscoped and come back empty. The other
      // poultry pages pass getUserContext(), so this does too.
      const { farmId, userId } = getUserContext()
      if (!farmId) {
        toast({
          title: "No company selected",
          description: "Open a poultry company first — this report is scoped to one.",
          variant: "destructive",
        })
        setSummary(null)
        return
      }

      const [closings, productionsRes, expensesRes, losses, purchases, returns] = await Promise.all([
        listPoultryDailyClosings({ fromDate: date, toDate: date }).catch(() => []),
        getEggProductions(userId, farmId).catch(() => ({ success: false, data: [] as any[] })),
        getExpenses(userId, farmId).catch(() => ({ success: false, data: [] as any[] })),
        listPoultryLossRecords({ fromDate: date, toDate: date }).catch(() => []),
        listPoultryRawMaterialPurchases({ fromDate: date, toDate: date }).catch(() => []),
        listPoultryDriverReturns({ fromDate: date, toDate: date }).catch(() => []),
      ])

      const closing = (closings ?? []).find((c: any) => onDate(c.closingDate))

      // Production: the closing is authoritative once it exists (it is what the
      // manager signed off). Before that, fall back to the day's raw egg
      // production rows.
      const dayProductions = ((productionsRes as any)?.data ?? []).filter((p: any) => onDate(p.productionDate))
      const eggsProduced = closing?.quantityProduced ?? dayProductions.reduce((s: number, p: any) => s + (p.totalProduction ?? 0), 0)
      const brokenEggs = closing?.quantityDamaged ?? dayProductions.reduce((s: number, p: any) => s + (p.brokenEggs ?? 0), 0)

      const dayExpenses = ((expensesRes as any)?.data ?? []).filter((e: any) => onDate(e.expenseDate))
      const expensesTotal = dayExpenses.reduce((s: number, e: any) => s + (e.amount ?? 0), 0)
      const expensesByCategory: Record<string, number> = {}
      for (const e of dayExpenses) {
        const k = (e.category ?? "Uncategorised") as string
        expensesByCategory[k] = (expensesByCategory[k] ?? 0) + (e.amount ?? 0)
      }

      const rawMaterialPurchase = (purchases ?? [])
        .filter((p: any) => onDate(p.purchaseDate))
        .reduce((s: number, p: any) => s + ((p.totalCost ?? ((p.quantity ?? 0) * (p.unitCost ?? 0))) ?? 0), 0)

      // Only approved losses count — a pending loss record is a claim, not a cost.
      const lossesTotal = (losses ?? [])
        .filter((l: any) => l.status === "Approved")
        .reduce((s: number, l: any) => s + (l.estimatedValue ?? 0), 0)

      const dayReturns = (returns ?? []).filter(
        (r: any) => onDate(r.returnDate) && (r.status === "Approved" || r.status === "Draft"),
      )

      const income = closing
        ? {
            total: closing.totalIncome ?? 0,
            cash: closing.cashCollected ?? closing.cashAtHand ?? 0,
            moMo: closing.moMoCollected ?? closing.moMoBalance ?? 0,
            bank: closing.bankCollected ?? closing.bankBalance ?? 0,
            creditSales: closing.creditSales ?? 0,
            customerCollections: closing.customerCollections ?? 0,
            eggsSold: closing.eggsSold ?? 0,
            driverShortages: dayReturns.reduce((s: number, r: any) => s + (r.shortageAmount ?? 0), 0),
            source: "closing" as const,
          }
        : dayReturns.length
          ? {
              total: dayReturns.reduce((s: number, r: any) => s + (r.cashCollected ?? 0) + (r.moMoCollected ?? 0) + (r.bankCollected ?? 0) + (r.creditSalesAmount ?? 0), 0),
              cash: dayReturns.reduce((s: number, r: any) => s + (r.cashCollected ?? 0), 0),
              moMo: dayReturns.reduce((s: number, r: any) => s + (r.moMoCollected ?? 0), 0),
              bank: dayReturns.reduce((s: number, r: any) => s + (r.bankCollected ?? 0), 0),
              creditSales: dayReturns.reduce((s: number, r: any) => s + (r.creditSalesAmount ?? 0), 0),
              customerCollections: 0,
              // Driver returns count CRATES; "eggs sold" is eggs. Was adding the
              // crates as if they were eggs (50 crates read as 50 eggs).
              eggsSold: dayReturns.reduce((s: number, r: any) => s + (r.cratesSold ?? 0) * EGGS_PER_CRATE, 0),
              driverShortages: dayReturns.reduce((s: number, r: any) => s + (r.shortageAmount ?? 0), 0),
              source: "returns" as const,
            }
          : EMPTY_INCOME

      setSummary({
        eggsProduced,
        brokenEggs,
        productionCost: closing?.totalProductionCost ?? 0,
        closingStock: closing?.closingStock ?? 0,
        mortality: closing?.mortality ?? 0,
        feedUsed: closing?.feedUsedQty ?? 0,
        rawMaterialPurchase,
        expenses: expensesTotal,
        expensesByCategory,
        losses: lossesTotal,
        closingStatus: closing?.status ?? null,
        cashDifference: closing ? (closing.cashDifference ?? 0) : null,
        income,
      })
    } catch (e: any) {
      toast({ title: "Could not load daily summary", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <div className="flex h-screen bg-slate-50 print:bg-white">
      <div className="print:hidden"><DashboardSidebar onLogout={logout} /></div>
      <div className="flex-1 flex flex-col min-w-0">
        <div className="print:hidden"><DashboardHeader /></div>

        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 pb-16 print:p-0 min-w-0">
          <div className="mb-4 flex items-center justify-between gap-2 flex-wrap print:hidden">
            <Button asChild variant="outline" size="sm">
              <Link href="/poultry/reports"><ArrowLeft className="h-4 w-4 mr-1" /> Reports</Link>
            </Button>
            <Button onClick={() => window.print()} size="sm" className="gap-1">
              <Printer className="h-4 w-4" /> Export PDF
            </Button>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-6 print:border-0 print:p-0">
            <header className="mb-4 border-b pb-4 print:pb-3">
              <PrintLogo />
              <h1 className="text-2xl font-semibold text-slate-900">Daily Business Summary</h1>
              <div className="text-sm text-slate-500 mt-1">
                <div><span className="font-medium">Company:</span> {farmName ?? "—"}</div>
                <div><span className="font-medium">Date:</span> {date}</div>
                <div><span className="font-medium">Currency:</span> {farmSettings?.currencyCode ?? "GHS"} ({farmSettings?.currencySymbol ?? "GHC"})</div>
                <div><span className="font-medium">Generated:</span> {new Date().toLocaleString()}</div>
              </div>
            </header>

            <div className="print:hidden mb-4 flex items-end gap-2 flex-wrap">
              <div>
                <Label className="text-xs">Date</Label>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />
              </div>
              <Button variant="outline" size="sm" onClick={load} disabled={busy}>Refresh</Button>
            </div>

            {busy ? (
              <div className="p-6 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
            ) : !summary ? (
              <p className="text-slate-500 text-sm">No data for this date.</p>
            ) : (
              <>
                <section className="mb-4">
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-600 mb-2">Income</h2>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 print:gap-2">
                    <SumCard label="Total income" value={fmtMoney(summary.income.total)} accent="green" />
                    <SumCard label="Cash" value={fmtMoney(summary.income.cash)} />
                    <SumCard label="MoMo" value={fmtMoney(summary.income.moMo)} />
                    <SumCard label="Bank" value={fmtMoney(summary.income.bank)} />
                    <SumCard label="Credit sales" value={fmtMoney(summary.income.creditSales)} />
                    <SumCard label="Customer collections" value={fmtMoney(summary.income.customerCollections)} />
                    <SumCard label="Eggs sold" value={`${summary.income.eggsSold.toLocaleString()}${eggBoxes(summary.income.eggsSold)}`} />
                    <SumCard label="Driver shortages" value={fmtMoney(summary.income.driverShortages)} accent={summary.income.driverShortages ? "rose" : undefined} />
                  </div>
                  <p className="text-xs text-slate-500 mt-2">
                    {summary.income.source === "closing"
                      ? "Income figures are taken from the day's closing (storefront and delivery sales combined)."
                      : summary.income.source === "returns"
                        ? "No closing for this day yet — income is computed from the day's driver returns. Create the closing for the full picture."
                        : "No driver returns or closing recorded for this date."}
                  </p>
                </section>

                <section className="mb-4">
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-600 mb-2">Production</h2>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 print:gap-2">
                    <SumCard label="Eggs produced" value={`${summary.eggsProduced.toLocaleString()}${eggBoxes(summary.eggsProduced)}`} />
                    <SumCard label="Broken eggs" value={summary.brokenEggs.toLocaleString()} accent={summary.brokenEggs ? "rose" : undefined} />
                    <SumCard label="Closing egg stock" value={`${summary.closingStock.toLocaleString()}${eggBoxes(summary.closingStock)}`} />
                    <SumCard label="Mortality" value={summary.mortality.toLocaleString()} accent={summary.mortality ? "rose" : undefined} />
                  </div>
                </section>

                <section className="mb-4">
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-600 mb-2">Costs and cash</h2>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 print:gap-2">
                    <SumCard label="Production cost" value={fmtMoney(summary.productionCost)} />
                    <SumCard label="Feed used" value={summary.feedUsed.toLocaleString()} />
                    <SumCard label="Raw material purchases" value={fmtMoney(summary.rawMaterialPurchase)} />
                    <SumCard label="Expenses" value={fmtMoney(summary.expenses)} />
                    <SumCard label="Loss value" value={fmtMoney(summary.losses)} accent={summary.losses ? "rose" : undefined} />
                    <SumCard label="Closing status" value={summary.closingStatus ?? "Not closed"} />
                    <SumCard
                      label="Cash difference"
                      value={summary.cashDifference === null ? "—" : fmtMoney(summary.cashDifference)}
                      accent={summary.cashDifference ? "rose" : undefined}
                    />
                  </div>
                </section>

                <section className="mb-4">
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-600 mb-2">Expense breakdown</h2>
                  {Object.keys(summary.expensesByCategory).length === 0 ? (
                    <p className="text-sm text-slate-500">No expenses recorded on this date.</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Category</TableHead>
                          <TableHead className="text-right">Amount</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {Object.entries(summary.expensesByCategory)
                          .sort(([, a], [, b]) => b - a)
                          .map(([cat, amt]) => (
                            <TableRow key={cat}>
                              <TableCell>{cat}</TableCell>
                              <TableCell className="text-right tabular-nums">{fmtMoney(amt)}</TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  )}
                </section>

                <footer className="text-xs text-slate-500 pt-3 border-t print:pt-2">
                  Built from the day's production, expense, purchase, loss and closing records for {date}.
                  Cash, production cost and closing stock come from the day's closing, so they read as zero until it is created.
                </footer>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}

function SumCard({ label, value, accent }: { label: string; value: string; accent?: "rose" | "green" }) {
  const accentClass = accent === "rose" ? "text-rose-700" : accent === "green" ? "text-emerald-700" : ""
  return (
    <Card className="print:border print:shadow-none">
      <CardContent className="p-4 print:p-3">
        <div className="text-xs uppercase tracking-wider text-slate-500">{label}</div>
        <div className={`text-lg sm:text-xl font-semibold tabular-nums mt-1 ${accentClass}`}>{value}</div>
      </CardContent>
    </Card>
  )
}
