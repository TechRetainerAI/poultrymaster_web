"use client"

// The company's business time zone, laid out like Generic's "Time zone & week"
// (regional-settings-section.tsx), for pages whose own Save button saves it.
// Used by Poultry's Production Setup > Company settings (user, 7 Dec).
//
// Unlike CompanyTimeZoneField (Hotel, Water, Restaurant, Livestock and the old
// /poultry-company-setup page still use that one), this does not save itself:
// the page calls `save()` on the ref from its own submit, and `reset()` from its
// Discard, so the time zone joins the page's unsaved-changes bar.
//
// Saving goes through the same PUT /CompanyTime/timezone (spcompany_settimezone),
// which validates the id and marks it confirmed. Changing the zone never
// rewrites a recorded date; the preview box says so before saving.

import { forwardRef, useEffect, useImperativeHandle, useState } from "react"
import { AlertTriangle, Check, Clock, Info } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { TimeZonePicker } from "@/components/regional/regional-pickers"
import { businessTodayIn, zonedParts } from "@/lib/regional/business-time"
import { formatUtcOffset, offsetMinutesAt, timeZoneLabel } from "@/lib/regional/timezone-catalog"
import { getCompanyTimeContext, getCompanyTimeZones, setCompanyTimeZone, type CompanyTimeContext } from "@/lib/api/company-time"
import { cacheCompanyTimeZone } from "@/lib/utils/company-datetime"
import { getUserContext } from "@/lib/api/config"

export interface BusinessTimeZoneHandle {
  /** Saves when the zone changed. Throws with the server's reason on refusal. */
  save: () => Promise<boolean>
  /** Puts the picker back to the saved zone. */
  reset: () => void
  dirty: boolean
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

export const BusinessTimeZoneSection = forwardRef<BusinessTimeZoneHandle, {
  readOnly?: boolean
  /** Tells the page when the zone has unsaved changes (for its save bar). */
  onDirtyChange?: (dirty: boolean) => void
}>(function BusinessTimeZoneSection({ readOnly, onDirtyChange }, ref) {
  const [ctx, setCtx] = useState<CompanyTimeContext | null>(null)
  const [draft, setDraft] = useState("")
  const [zones, setZones] = useState<string[]>([])
  const [zonesLoading, setZonesLoading] = useState(true)
  const [error, setError] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [justConfirmed, setJustConfirmed] = useState(false)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    let cancelled = false
    getCompanyTimeContext()
      .then((c) => { if (!cancelled) { setCtx(c); setDraft(c.timeZoneId) } })
      .catch((e) => { if (!cancelled) setError(e?.message ?? "Could not load the company time zone.") })
    getCompanyTimeZones()
      .then((z) => { if (!cancelled) setZones(z.map((x) => x.timeZoneId)) })
      .catch(() => { if (!cancelled) setZones([]) })
      .finally(() => { if (!cancelled) setZonesLoading(false) })
    return () => { cancelled = true }
  }, [])

  // The business clock ticks; across business midnight "today" moves on by itself.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  const dirty = !!ctx && !!draft && draft !== ctx.timeZoneId
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty]) // eslint-disable-line react-hooks/exhaustive-deps

  const persist = async (zone: string) => {
    const r = await setCompanyTimeZone(zone)
    setCtx((prev) => (prev ? { ...prev, timeZoneId: r.timeZoneId, timeZoneConfirmed: r.timeZoneConfirmed, businessDate: r.businessDate } : prev))
    setDraft(r.timeZoneId)
    // Keep the browser's zone cache in step, so "today" on other pages follows at once.
    const { farmId } = getUserContext()
    if (farmId) cacheCompanyTimeZone(farmId, r.timeZoneId)
  }

  useImperativeHandle(ref, () => ({
    dirty,
    reset() { if (ctx) setDraft(ctx.timeZoneId) },
    async save() {
      if (!dirty) return false
      await persist(draft)
      return true
    },
  }), [ctx, draft, dirty]) // eslint-disable-line react-hooks/exhaustive-deps

  // A zone guessed by migration 298 is confirmed in one click, without making the
  // whole page look unsaved.
  const confirm = async () => {
    if (!ctx) return
    setConfirming(true); setError("")
    try { await persist(ctx.timeZoneId); setJustConfirmed(true) }
    catch (e: any) { setError(e?.message ?? "Could not confirm the time zone.") }
    finally { setConfirming(false) }
  }

  if (error && !ctx) return <p className="text-sm text-red-600">{error}</p>
  if (!ctx) return <p className="text-sm text-slate-500">Loading time zone…</p>

  const tzChanged = draft !== ctx.timeZoneId
  const savedToday = businessTodayIn(ctx.timeZoneId, now)
  const draftToday = businessTodayIn(draft, now)

  return (
    <div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
          <Label htmlFor="business-timezone">Business time zone</Label>
          <TimeZonePicker
            id="business-timezone" value={draft} zones={zones} loading={zonesLoading}
            disabled={readOnly} onChange={(tz) => { setDraft(tz); setJustConfirmed(false) }}
          />
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 sm:col-span-2 lg:col-span-1">
          <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-slate-500">
            <Clock className="h-3 w-3" /> {tzChanged ? "After saving" : "Now"}
          </div>
          <div className="text-sm font-semibold text-slate-900">{fmtLongDate(draftToday)}</div>
          <div className="text-[11px] text-slate-500">{fmtClock(draft, now)} · {formatUtcOffset(offsetMinutesAt(draft, now))}</div>
        </div>
      </div>

      {!ctx.timeZoneConfirmed && !tzChanged && (
        <div className="mt-3 flex flex-wrap items-start gap-2 text-xs text-amber-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="flex-1">This time zone was guessed from your currency and has not been confirmed. If it is right, confirm it; if not, pick the right one and save.</span>
          {!readOnly && (
            <Button type="button" size="sm" variant="outline" className="h-7" disabled={confirming} onClick={confirm}>
              {confirming ? "Confirming…" : "Confirm time zone"}
            </Button>
          )}
        </div>
      )}
      {justConfirmed && ctx.timeZoneConfirmed && !tzChanged && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-700"><Check className="h-3.5 w-3.5" /> Time zone confirmed.</p>
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}

      {tzChanged && (
        <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs text-sky-900">
          <div className="mb-1 flex items-center gap-1.5 font-medium"><Info className="h-3.5 w-3.5" /> What changes when you save</div>
          <div className="grid grid-cols-[auto_1fr_1fr] gap-x-3 gap-y-0.5">
            <span />
            <span className="font-medium">Now</span>
            <span className="font-medium">After saving</span>
            <span>Time zone</span><span>{timeZoneLabel(ctx.timeZoneId, now)}</span><span>{timeZoneLabel(draft, now)}</span>
            <span>Today</span><span>{fmtLongDate(savedToday)}</span><span>{fmtLongDate(draftToday)}</span>
          </div>
          <p className="mt-1.5">
            New records will default to the new day, and daily and period reports will start and end at the new
            midnight. Dates already recorded (eggs, feed, sales, expenses) stay exactly as they are.
          </p>
        </div>
      )}
    </div>
  )
})
