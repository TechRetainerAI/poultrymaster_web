"use client"

// The period this company's pages open on (migration 690): every report and
// every list page with a Period filter. Shown on every Setup page.
//
// Self-contained like CompanyTimeZoneField: it lives on `farms`, is written by
// its own stored procedure, and saves with its own button, so no setup form has
// to know about it beyond dropping it in.

import { useEffect, useState } from "react"
import { CalendarRange, Check } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getCompanyReportDefaults, setCompanyReportDefaults } from "@/lib/api/company-time"
import { PERIOD_GROUPS, type PeriodKey } from "@/lib/date-ranges"
import { REPORT_DEFAULT_PERIODS, cacheReportDefaults } from "@/lib/reports/report-period-defaults"
import { getUserContext } from "@/lib/api/config"

const DEFAULT = "__default__"
const LABELS = new Map(PERIOD_GROUPS.flatMap((g) => g.options).map((o) => [o.value, o.label]))
const OPTIONS = REPORT_DEFAULT_PERIODS.map((p) => ({ value: p, label: LABELS.get(p) ?? p }))

function PeriodPick({ id, value, onChange, defaultLabel, disabled }: {
  id: string; value: string; onChange: (v: string) => void; defaultLabel: string; disabled?: boolean
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={DEFAULT}>{defaultLabel}</SelectItem>
        {OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

export function ReportDefaultPeriodsField({ className, readOnly }: { className?: string; readOnly?: boolean }) {
  const [saved, setSaved] = useState<{ summary: string; list: string } | null>(null)
  const [summary, setSummary] = useState(DEFAULT)
  const [list, setList] = useState(DEFAULT)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [justSaved, setJustSaved] = useState(false)

  useEffect(() => {
    let cancelled = false
    getCompanyReportDefaults()
      .then((d) => {
        if (cancelled) return
        const s = { summary: d.summaryPeriod ?? DEFAULT, list: d.listPeriod ?? DEFAULT }
        setSaved(s); setSummary(s.summary); setList(s.list)
      })
      .catch((e) => { if (!cancelled) setError(e?.message ?? "Could not load the report defaults.") })
    return () => { cancelled = true }
  }, [])

  const changed = saved != null && (summary !== saved.summary || list !== saved.list)

  const save = async () => {
    setSaving(true); setError(""); setJustSaved(false)
    try {
      const r = await setCompanyReportDefaults({
        summaryPeriod: summary === DEFAULT ? null : summary,
        listPeriod: list === DEFAULT ? null : list,
      })
      // Pages opened from now on use it straight away, without a reload.
      cacheReportDefaults(getUserContext().farmId, r as { summaryPeriod: PeriodKey | null; listPeriod: PeriodKey | null })
      const s = { summary: r.summaryPeriod ?? DEFAULT, list: r.listPeriod ?? DEFAULT }
      setSaved(s); setSummary(s.summary); setList(s.list)
      setJustSaved(true)
    } catch (e: any) {
      setError(e?.message ?? "Could not save the report defaults.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={className}>
      <Label className="flex items-center gap-1.5">
        <CalendarRange className="w-3.5 h-3.5 text-slate-500" />
        Default period
      </Label>
      <p className="mt-1 text-xs text-slate-500">
        The period a page shows when you open it, on every report and every page with a Period filter. You can still change it on the page.
      </p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="report-default-summary" className="text-xs font-medium text-slate-600">
            Summary reports (Profit &amp; Loss, cash flow, totals)
          </Label>
          <PeriodPick id="report-default-summary" value={summary} onChange={setSummary}
            defaultLabel="Year to Date (default)" disabled={readOnly || !saved} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="report-default-list" className="text-xs font-medium text-slate-600">
            Lists (sales, expenses, payments, movements and other records)
          </Label>
          <PeriodPick id="report-default-list" value={list} onChange={setList}
            defaultLabel="Each page's own (default)" disabled={readOnly || !saved} />
        </div>
      </div>

      {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}

      {!readOnly && (
        <div className="mt-2 flex items-center gap-3">
          <Button type="button" size="sm" variant="outline" onClick={save} disabled={!changed || saving}>
            {saving ? "Saving…" : "Save default period"}
          </Button>
          {justSaved && !changed && (
            <span className="flex items-center gap-1 text-xs text-emerald-700"><Check className="w-3.5 h-3.5" /> Saved</span>
          )}
        </div>
      )}
    </div>
  )
}
