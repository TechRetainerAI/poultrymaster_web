"use client"

// Report 10: break-even.
//
//   customers needed = monthly fixed costs / average monthly revenue per customer
//
// The page shows the arithmetic rather than only the answer. A number like
// "36 members" is only trustworthy if you can see the 1,800 and the 50 it came
// from, and see which months were averaged.
//
// Two things it is careful to say out loud:
//   - The current month is NOT in the average. On the 2nd it holds two days of
//     costs, which would halve the answer.
//   - "Fixed" means total operating expenses. There is no fixed/variable flag
//     on an expense in this system, and inventing one from category names would
//     be a guess the owner cannot see.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { getBreakEven, type GenericBreakEven } from "@/lib/api/generic-reports"
import { fmtDate } from "@/components/generic/report-shell"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect } from "@/components/generic/reports/report-parts"
import { useFmt } from "@/lib/currency"

interface Step { label: string; value: string; note: string }

export default function BreakEvenReportPage() {
  const fmt = useFmt()
  const { labels } = useGenericModules()
  const [months, setMonths] = useState(3)
  const [data, setData] = useState<GenericBreakEven | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    getBreakEven(null, months)
      .then((d) => { if (alive) setData(d) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [months])

  const covered = data ? data.customerSurplus >= 0 && data.breakEvenCustomers > 0 : false
  const short = data ? Math.max(0, -data.customerSurplus) : 0
  const customersLower = labels.customerPlural.toLowerCase()

  // The arithmetic, as rows: the screen draws it as a worked sum, the PDF /
  // Excel / email carry it as a table so the copy someone receives shows it too.
  const steps: Step[] = data ? [
    { label: "Monthly costs", value: fmt(data.monthlyFixedCosts),
      note: `Averaged over ${data.monthsAveraged} month(s): ${fmtDate(data.periodStart)} – ${fmtDate(data.periodEnd)}` },
    { label: "Monthly recurring revenue", value: fmt(data.monthlyRecurringRevenue),
      note: `${data.activeSubscriptions} active ${labels.subscriptionPlural.toLowerCase()}` },
    { label: `Average per ${labels.customer.toLowerCase()}`, value: fmt(data.avgRevenuePerCustomer),
      note: `MRR ÷ ${data.activeCustomers} paying ${customersLower}` },
    { label: `${labels.customerPlural} needed`, value: data.breakEvenCustomers === 0 ? "—" : String(data.breakEvenCustomers),
      note: `${fmt(data.monthlyFixedCosts)} ÷ ${fmt(data.avgRevenuePerCustomer)}` },
    { label: covered ? "Surplus" : "Short by", value: String(covered ? data.customerSurplus : short),
      note: covered ? `${customersLower} above break-even` : `more ${customersLower} needed` },
    { label: "Monthly surplus", value: fmt(data.monthlySurplus), note: "MRR less monthly costs" },
  ] : []

  const columns = useMemo<GridColumn<Step>[]>(() => [
    { key: "label", header: "Step", value: (r) => r.label, primary: true, noSort: true },
    { key: "value", header: "Figure", value: (r) => r.value, align: "right", noSort: true },
    { key: "note", header: "How it is worked out", value: (r) => r.note, noSort: true },
  ], [])
  const grid = useReportGrid(columns, steps)

  const monthsLabel: Record<number, string> = {
    1: "The last complete month", 3: "The last 3 complete months", 6: "The last 6 complete months", 12: "The last 12 complete months",
  }

  return (
    <GenericReportShell
      title="Break-even"
      description={`How many paying ${customersLower} it takes to cover a month.`}
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      filters={
        <FilterSelect id="be-months" label="Average costs over" value={String(months)} onChange={(v) => setMonths(Number(v))}>
          {[1, 3, 6, 12].map((m) => <option key={m} value={m}>{monthsLabel[m]}</option>)}
        </FilterSelect>
      }
      onClearFilters={() => setMonths(3)}
      filterSummary={{ "Costs averaged over": monthsLabel[months] }}
      summary={data ? <>
        <KpiTile label={`${labels.customerPlural} needed`} value={data.breakEvenCustomers === 0 ? "—" : data.breakEvenCustomers.toLocaleString()}
          hint={data.breakEvenCustomers === 0 ? "Not enough data yet" : "To cover a month"} />
        <KpiTile label="Paying now" value={data.activeCustomers.toLocaleString()}
          hint={`${data.activeSubscriptions} ${labels.subscriptionPlural.toLowerCase()}`} />
        <KpiTile label={covered ? "Surplus" : "Short by"} value={(covered ? data.customerSurplus : short).toLocaleString()}
          tone={covered ? "good" : "bad"}
          hint={covered ? `${customersLower} above break-even` : `more ${customersLower} needed`} />
        <KpiTile label="Monthly surplus" value={fmt(data.monthlySurplus)} tone={data.monthlySurplus >= 0 ? "good" : "bad"}
          hint="MRR less monthly costs" />
      </> : undefined}
      pdf={data ? () => grid.pdf({ title: "Break-even", recordLabel: "steps", orientation: "portrait" }) : undefined}
      mobileCards={false}
    >
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">The arithmetic</h2>
            <dl className="space-y-3 text-sm">
              {steps.slice(0, 3).map((s) => <Line key={s.label} label={s.label} value={s.value} note={s.note} />)}
              <div className="border-t pt-3 flex items-baseline justify-between gap-3">
                <span className="font-medium">{fmt(data.monthlyFixedCosts)} ÷ {fmt(data.avgRevenuePerCustomer)}</span>
                <span className="text-lg font-semibold">
                  {data.breakEvenCustomers === 0 ? "—" : `${data.breakEvenCustomers} ${customersLower}`}
                </span>
              </div>
            </dl>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 text-sm text-slate-600 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">What this does and does not count</h2>
            <p>
              <strong>The current month is excluded.</strong> Costs are averaged over complete months only:
              a part-finished month would understate the average and make break-even look closer than it is.
            </p>
            <p>
              <strong>&ldquo;Costs&rdquo; means every approved operating expense</strong>, including recurring bills and
              anything paid to staff through an expense. There is no fixed/variable flag on an expense here,
              and guessing one from category names would be a number you could not check.
            </p>
            <p>
              <strong>Only recurring revenue counts.</strong> One-off fees are real income but they do not
              repeat, so including them would make next month look covered when it is not. See the{" "}
              <Link href="/generic-reports/mrr" className="text-emerald-700 hover:underline">MRR report</Link>.
            </p>
            {data.breakEvenCustomers === 0 && (
              <p className="text-amber-700">
                There is no answer yet: it needs at least one active {labels.subscription.toLowerCase()} with a
                recurring price. Add one and this fills in.
              </p>
            )}
          </section>
        </div>
      )}
    </GenericReportShell>
  )
}

function Line({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <div className="min-w-0">
        <dt className="text-slate-700">{label}</dt>
        {note && <dd className="text-xs text-slate-500">{note}</dd>}
      </div>
      <dd className="font-semibold shrink-0 tabular-nums">{value}</dd>
    </div>
  )
}
