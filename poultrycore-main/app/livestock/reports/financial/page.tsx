"use client"

// Financial Dashboard -- poultry's: revenue, expenses and profit, month by
// month, with cash in and out (605).
import { useFmt } from "@/lib/currency"
import { getMonthlyReport, type MonthlyReport } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

type M = MonthlyReport["months"][number]
export default function LivestockFinancialDashboard() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getMonthlyReport(f, t))
  const months = r.data?.months ?? []
  const s = (f: (m: M) => number) => months.reduce((t, m) => t + f(m), 0)
  const rev = s((m) => m.revenue), exp = s((m) => m.expenses), net = s((m) => m.netProfit)
  const peak = Math.max(1, ...months.map((m) => Math.max(m.revenue, m.expenses)))
  return (
    <LivestockReport title="Financial Dashboard" description="Revenue, expenses and net profit or loss, month by month." range={r}
      tiles={[
        { label: "Revenue", value: fmt(rev), accent: "green" },
        { label: "Expenses", value: fmt(exp), accent: "rose" },
        { label: net < 0 ? "Net loss" : "Net profit", value: fmt(net), accent: net < 0 ? "rose" : "green" },
        { label: "Net margin", value: rev ? `${Math.round(net / rev * 1000) / 10}%` : "—", accent: "indigo" },
        { label: "Cash in", value: fmt(s((m) => m.cashIn)) },
        { label: "Cash out", value: fmt(s((m) => m.cashOut)) },
      ]}
      sections={[{ title: "Month by month", rows: months, rowKey: (m) => m.month, cols: [
        { label: "Month", value: (m) => m.month },
        { label: "Revenue", value: (m) => m.revenue, kind: "money", total: true },
        { label: "Expenses", value: (m) => m.expenses, kind: "money", total: true },
        { label: "Net profit", value: (m) => m.netProfit, kind: "money", total: true },
        { label: "Cash in", value: (m) => m.cashIn, kind: "money", total: true },
        { label: "Cash out", value: (m) => m.cashOut, kind: "money", total: true },
        { label: "Eggs", value: (m) => m.eggs, kind: "num", total: true },
        { label: "Milk (L)", value: (m) => m.milk, kind: "num", total: true },
      ] } as RSection<M>]}>
      {months.length > 0 && (
        <div className="mb-4 rounded-lg border bg-white p-4">
          <div className="mb-2 flex gap-4 text-xs text-slate-600">
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Revenue</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-rose-500" /> Expenses</span>
          </div>
          <div className="flex items-end gap-3 h-44 overflow-x-auto">
            {months.map((m) => (
              <div key={m.month} className="flex min-w-[3rem] flex-1 flex-col items-center gap-1">
                <div className="flex h-36 w-full items-end justify-center gap-1">
                  <div className="w-1/3 rounded-t bg-emerald-500" style={{ height: `${(m.revenue / peak) * 100}%` }} title={`Revenue ${fmt(m.revenue)}`} />
                  <div className="w-1/3 rounded-t bg-rose-500" style={{ height: `${(m.expenses / peak) * 100}%` }} title={`Expenses ${fmt(m.expenses)}`} />
                </div>
                <span className="text-[11px] text-slate-500">{m.month}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </LivestockReport>
  )
}
