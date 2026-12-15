"use client"

// Generic Business profile > Money & time (regional settings, migration 587).
// Also Hotel Company setup and Restaurant Setup (migration 615), via `kind`.
//
// Currency, display symbol, business time zone and first day of week, with a
// live money preview and a live business date/time preview. It saves through
// the page's own "Save changes" button (the page calls `save()` on the ref), so
// there is one save, one source of truth, and the time zone shown is the one
// reports use. Opening cash and business start date stay the page's own fields;
// they are passed in only to sit in this card's grid.
//
// Rules shown here and enforced by spgenericregional_save:
//   - once money is recorded the base currency is locked (no silent relabelling);
//   - symbol / show-symbol are display preferences and always editable;
//   - a time zone change never rewrites past dates (the preview says so).

import { forwardRef, useEffect, useImperativeHandle, useMemo, useState, type ReactNode } from "react"
import { AlertTriangle, Clock, History, Info } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { TimeZonePicker } from "@/components/regional/regional-pickers"
import { CurrencySelect } from "@/components/ui/currency-select"
import { currencyMeta, preferredSymbol, NON_BUSINESS_CODES } from "@/lib/regional/currency-catalog"
import { formatMoneyIn } from "@/lib/regional/money-format"
import { businessTodayIn, zonedParts } from "@/lib/regional/business-time"
import { formatUtcOffset, offsetMinutesAt, timeZoneLabel } from "@/lib/regional/timezone-catalog"
import { getCompanyTimeZones } from "@/lib/api/company-time"
import {
  fetchGenericRegional, fetchGenericRegionalHistory, saveGenericRegional, WEEKDAY_NAMES,
  type GenericRegionalHistoryItem, type GenericRegionalSettings, type RegionalKind,
} from "@/lib/regional/generic-regional"

export interface RegionalSectionHandle {
  /** Saves when something changed. Throws with the server's reason on refusal. */
  save: () => Promise<boolean>
  /** Puts the fields back to what is saved (the page's Discard). */
  reset: () => void
  dirty: boolean
}

// Poultry's currency list (every code the browser knows), minus what the server
// refuses for a Generic company: metals, test and fund codes, and the retired GHC.
const excludeCode = (code: string) => NON_BUSINESS_CODES.has(code) || code === "GHC"

type Draft = { code: string; symbol: string; show: boolean; tz: string; dow: number }

const HISTORY_LABELS: Record<string, string> = {
  BaseCurrencyChange: "Base currency changed",
  CurrencyIdentifierCorrection: "Currency code corrected",
  CurrencyDisplay: "Currency display changed",
  TimeZoneChange: "Time zone changed",
  TimeZoneConfirmed: "Time zone confirmed",
  FirstDayOfWeek: "First day of week changed",
  LegacyDataCorrection: "GHC label corrected to GHS",
}

function fmtLongDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
}
function fmtClock(zone: string, at: Date): string {
  const z = zonedParts(zone, at)
  const h12 = z.hour % 12 || 12
  return `${h12}:${String(z.minute).padStart(2, "0")} ${z.hour < 12 ? "AM" : "PM"}`
}

export const RegionalSettingsSection = forwardRef<RegionalSectionHandle, {
  farmId: string
  /** Which endpoint to use: Generic (587, default) or Hotel / Restaurant (615). */
  kind?: RegionalKind
  readOnly?: boolean
  /** Generic's opening cash / start date fields; the section is left out when not given. */
  openingCashField?: ReactNode
  startDateField?: ReactNode
  /** Tells the page which currency is chosen (for the opening cash label and its own save). */
  onCurrencyChange?: (code: string) => void
  /** Tells the page when these fields have unsaved changes (for its save bar). */
  onDirtyChange?: (dirty: boolean) => void
}>(function RegionalSettingsSection({ farmId, kind = "generic", readOnly, openingCashField, startDateField, onCurrencyChange, onDirtyChange }, ref) {
  const [saved, setSaved] = useState<GenericRegionalSettings | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [zones, setZones] = useState<string[]>([])
  const [zonesLoading, setZonesLoading] = useState(true)
  const [error, setError] = useState("")
  const [history, setHistory] = useState<GenericRegionalHistoryItem[] | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [now, setNow] = useState(() => new Date())

  const load = async () => {
    try {
      const s = await fetchGenericRegional(farmId, kind)
      setSaved(s)
      setDraft({ code: s.currencyCode, symbol: s.currencySymbol, show: s.showCurrencySymbol, tz: s.timeZoneId, dow: s.firstDayOfWeek })
      setError("")
    } catch (e: any) {
      setError(e?.message ?? "Could not load money & time settings.")
    }
  }

  useEffect(() => {
    void load()
    getCompanyTimeZones().then((z) => setZones(z.map((x) => x.timeZoneId))).catch(() => setZones([])).finally(() => setZonesLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmId, kind])

  // The business clock ticks; across business midnight "today" moves on by itself.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => { if (draft) onCurrencyChange?.(draft.code) }, [draft?.code]) // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = !!saved && !!draft && (
    draft.code !== saved.currencyCode || draft.symbol !== saved.currencySymbol || draft.show !== saved.showCurrencySymbol ||
    draft.tz !== saved.timeZoneId || draft.dow !== saved.firstDayOfWeek || !saved.timeZoneConfirmed)

  useEffect(() => { onDirtyChange?.(dirty) }, [dirty]) // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    dirty,
    reset() {
      if (saved) setDraft({ code: saved.currencyCode, symbol: saved.currencySymbol, show: saved.showCurrencySymbol, tz: saved.timeZoneId, dow: saved.firstDayOfWeek })
    },
    async save() {
      if (!saved || !draft || !dirty) return false
      const next = await saveGenericRegional(farmId, {
        currencyCode: draft.code,
        currencySymbol: draft.symbol.trim() || preferredSymbol(draft.code),
        showCurrencySymbol: draft.show,
        timeZoneId: draft.tz,
        firstDayOfWeek: draft.dow,
      }, kind)
      setSaved(next)
      setDraft({ code: next.currencyCode, symbol: next.currencySymbol, show: next.showCurrencySymbol, tz: next.timeZoneId, dow: next.firstDayOfWeek })
      setHistory(null)
      return true
    },
  }), [saved, draft, dirty, farmId, kind])

  const records = useMemo(() => saved?.activity.filter((a) => a.category === "records") ?? [], [saved])
  const setupAmounts = useMemo(() => saved?.activity.filter((a) => a.category === "setup") ?? [], [saved])

  if (error && !saved) return <p className="text-sm text-red-600">{error}</p>
  if (!saved || !draft) return <p className="text-sm text-slate-500">Loading money &amp; time…</p>

  const locked = saved.currencyLocked
  const codeChanged = draft.code !== saved.currencyCode
  const tzChanged = draft.tz !== saved.timeZoneId
  const meta = currencyMeta(draft.code)
  const style = { code: draft.code, symbol: draft.symbol.trim() || preferredSymbol(draft.code), showSymbol: draft.show }
  const savedToday = businessTodayIn(saved.timeZoneId, now)
  const draftToday = businessTodayIn(draft.tz, now)

  const loadHistory = async () => {
    setShowHistory((v) => !v)
    if (history === null) setHistory(await fetchGenericRegionalHistory(farmId, 20, kind).catch(() => []))
  }

  const Heading = ({ title, hint }: { title: string; hint: string }) => (
    <div className="mb-3">
      <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
      <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{hint}</p>
    </div>
  )

  return (
    <div className="divide-y divide-slate-100">
      {/* Currency ---------------------------------------------------------------- */}
      <section className="pb-6">
        <Heading title="Currency" hint="The currency your books are kept in and how amounts look. Formatting only: amounts are never converted." />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-currency`}>Currency</Label>
            <CurrencySelect
              id={`${kind}-currency`} value={draft.code} disabled={readOnly} exclude={excludeCode}
              onChange={(o) => setDraft({ ...draft, code: o.code, symbol: preferredSymbol(o.code) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-symbol`}>Symbol</Label>
            <Input
              id={`${kind}-symbol`} value={draft.symbol} maxLength={10} disabled={readOnly}
              placeholder={preferredSymbol(draft.code)}
              onChange={(e) => setDraft({ ...draft, symbol: e.target.value })}
              onBlur={() => { if (!draft.symbol.trim()) setDraft({ ...draft, symbol: preferredSymbol(draft.code) }) }}
            />
          </div>
          <label htmlFor={`${kind}-show-symbol`} className="flex items-center gap-3 self-end rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 sm:col-span-2 lg:col-span-1">
            <Switch id={`${kind}-show-symbol`} checked={draft.show} disabled={readOnly} onCheckedChange={(v) => setDraft({ ...draft, show: v })} />
            <span className="text-sm font-medium text-slate-700">Show symbol on amounts</span>
          </label>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 sm:col-span-2 lg:col-span-1">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Preview</div>
            <div className="text-base font-semibold text-slate-900">{formatMoneyIn(15000, style)}</div>
            <div className="text-[11px] text-slate-500">
              {formatMoneyIn(-500, style)}{meta ? ` · ${meta.minorUnits} decimal${meta.minorUnits === 1 ? "" : "s"}` : ""}
            </div>
          </div>
        </div>
        {/* Always pickable, like Poultry (user, 7 Dec; server rule 589). With records
            in the books the change is allowed but warned about and recorded. */}
        {codeChanged && locked ? (
          <p className="mt-3 flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              This company already has records in {saved.currencyCode}
              {records.length > 0 && <> ({records.map((r) => `${r.source} ${r.records}`).join(", ")})</>}.
              They keep the same numbers and will be shown in {draft.code}. Nothing is converted. The change is kept in
              the history.
            </span>
          </p>
        ) : codeChanged && setupAmounts.length > 0 ? (
          <p className="mt-3 flex items-start gap-1.5 text-xs text-amber-700">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Amounts typed during setup ({setupAmounts.map((r) => r.source.toLowerCase()).join(", ")}) keep the same
              numbers, now read as {draft.code}. Nothing is converted. Correct any of them by hand if needed.
            </span>
          </p>
        ) : null}
      </section>

      {/* Time zone & week ------------------------------------------------------------ */}
      <section className="py-6">
        <Heading title="Time zone & week" hint="Decides which day new records fall on, and where Today, This Week and reports start and end." />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={`${kind}-timezone`}>Business time zone</Label>
            <TimeZonePicker
              id={`${kind}-timezone`} value={draft.tz} zones={zones} loading={zonesLoading}
              disabled={readOnly} onChange={(tz) => setDraft({ ...draft, tz })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-dow`}>First day of week</Label>
            <Select value={String(draft.dow)} disabled={readOnly} onValueChange={(v) => setDraft({ ...draft, dow: Number(v) })}>
              <SelectTrigger id={`${kind}-dow`}><SelectValue /></SelectTrigger>
              <SelectContent>
                {[1, 0, 6].map((d) => <SelectItem key={d} value={String(d)}>{WEEKDAY_NAMES[d]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
            <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-slate-500">
              <Clock className="h-3 w-3" /> {tzChanged ? "After saving" : "Now"}
            </div>
            <div className="text-sm font-semibold text-slate-900">{fmtLongDate(draftToday)}</div>
            <div className="text-[11px] text-slate-500">{fmtClock(draft.tz, now)} · {formatUtcOffset(offsetMinutesAt(draft.tz, now))}</div>
          </div>
        </div>
        {!saved.timeZoneConfirmed && !tzChanged && (
          <p className="mt-3 flex items-start gap-1.5 text-xs text-amber-700">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>This time zone was guessed and has not been confirmed. Check it, then save to confirm.</span>
          </p>
        )}
        {tzChanged && (
          <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs text-sky-900">
            <div className="mb-1 flex items-center gap-1.5 font-medium"><Info className="h-3.5 w-3.5" /> What changes when you save</div>
            <div className="grid grid-cols-[auto_1fr_1fr] gap-x-3 gap-y-0.5">
              <span />
              <span className="font-medium">Now</span>
              <span className="font-medium">After saving</span>
              <span>Time zone</span><span>{timeZoneLabel(saved.timeZoneId, now)}</span><span>{timeZoneLabel(draft.tz, now)}</span>
              <span>Today</span><span>{fmtLongDate(savedToday)}</span><span>{fmtLongDate(draftToday)}</span>
            </div>
            <p className="mt-1.5">
              New records will default to the new day, and Today / This Week / reports will start and end at the new
              midnight. Dates already recorded (sales, expenses, payroll, invoices) stay exactly as they are.
            </p>
          </div>
        )}
      </section>

      {/* Opening balance ------------------------------------------------------------- */}
      {(openingCashField || startDateField) && <section className="py-6">
        <Heading title="Opening balance" hint="Where the books start." />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-1 lg:col-span-2">{openingCashField}</div>
          <div className="sm:col-span-1 lg:col-span-2">{startDateField}</div>
        </div>
      </section>}

      <div className="pt-4">
      <button type="button" onClick={loadHistory} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700">
        <History className="h-3.5 w-3.5" /> {showHistory ? "Hide" : "Show"} change history
      </button>
      {showHistory && (
        <div className="max-h-48 overflow-y-auto rounded-md border border-slate-200 text-xs">
          {history === null ? <p className="p-2 text-slate-500">Loading…</p> : history.length === 0 ? (
            <p className="p-2 text-slate-500">No changes recorded yet.</p>
          ) : (
            <table className="w-full">
              <tbody>
                {history.map((h) => (
                  <tr key={h.id} className="border-b border-slate-100 last:border-0 align-top">
                    <td className="whitespace-nowrap p-2 text-slate-500">{new Date(h.changedAtUtc).toLocaleString("en-GB", { timeZone: saved.timeZoneId, dateStyle: "medium", timeStyle: "short" })}</td>
                    <td className="p-2">
                      <div className="font-medium text-slate-700">{HISTORY_LABELS[h.changeKind] ?? h.changeKind}</div>
                      <div className="text-slate-500">{h.oldValue ?? "—"} → {h.newValue ?? "—"}{h.note ? ` · ${h.note}` : ""}</div>
                    </td>
                    <td className="whitespace-nowrap p-2 text-slate-500">{h.changedBy ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      </div>
    </div>
  )
})
