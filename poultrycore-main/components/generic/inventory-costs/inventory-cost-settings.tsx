"use client"

// 717/719: the books lock date (nothing can be recorded, changed or reversed on
// or before it) and the one additional-cost setting.

import { useEffect, useState } from "react"
import { Lock } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { useBusinessDate } from "@/hooks/use-business-date"
import { inventoryCostsApi, type BooksLock } from "@/lib/api/generic-inventory-costs"

const day = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString() : "")

export function BooksLockSetting({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast()
  const { businessDate } = useBusinessDate()
  const [lock, setLock] = useState<BooksLock | null>(null)
  const [date, setDate] = useState("")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    inventoryCostsApi.booksLock().then((l) => { setLock(l); setDate(l.lockedDate?.slice(0, 10) ?? "") }).catch(() => setLock(null))
  }, [])

  const changed = (lock?.lockedDate?.slice(0, 10) ?? "") !== date

  async function save(next: string | null) {
    setSaving(true)
    try {
      const l = await inventoryCostsApi.setBooksLock(next, reason)
      setLock(l); setDate(l.lockedDate?.slice(0, 10) ?? ""); setReason("")
      toast({ title: l.lockedDate ? `Books locked up to ${day(l.lockedDate)}` : "Books unlocked" })
    } catch (e) {
      toast({ title: "Could not save", description: e instanceof Error ? e.message : String(e), variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Card className="mt-4">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2"><Lock className="h-4 w-4" /> Books locked up to</CardTitle>
        <CardDescription>
          Once a month is closed, nothing dated on or before this day can be recorded, changed or reversed: sales,
          purchases, expenses, payments, stock movements or tax. A late invoice for that month is recorded on its own
          later date instead, so the closed month never changes.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="text-sm">
          {lock?.lockedDate
            ? <>Locked up to <span className="font-medium">{day(lock.lockedDate)}</span>{lock.updatedBy ? ` · set by ${lock.updatedBy}` : ""}{lock.reason ? ` · ${lock.reason}` : ""}</>
            : <span className="text-slate-500">Not locked. Any date can be used.</span>}
        </div>
        {canEdit && (
          <div className="grid gap-3 sm:grid-cols-[180px_1fr_auto] sm:items-end">
            <div><Label className="text-xs">Lock up to</Label><Input type="date" value={date} max={businessDate} onChange={(e) => setDate(e.target.value)} /></div>
            <div><Label className="text-xs">Why (required when it changes)</Label><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. November closed and reviewed" /></div>
            <div className="flex gap-2">
              <Button onClick={() => save(date || null)} disabled={saving || !changed || !reason.trim()}>Save</Button>
              {lock?.lockedDate && <Button variant="outline" onClick={() => save(null)} disabled={saving || !reason.trim()}>Unlock</Button>}
            </div>
          </div>
        )}
        {(lock?.history.length ?? 0) > 0 && (
          <details className="text-xs text-slate-600">
            <summary className="cursor-pointer">Changes ({lock!.history.length})</summary>
            <ul className="mt-2 space-y-1">
              {lock!.history.map((h, i) => (
                <li key={i}>{day(h.at)} · {h.by ?? ""}: {h.from ? day(h.from) : "not locked"} → {h.to ? day(h.to) : "not locked"}{h.reason ? ` (${h.reason})` : ""}</li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  )
}

export function DeferExtraCostsSetting({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast()
  const [value, setValue] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { inventoryCostsApi.settings().then((s) => setValue(!!s.deferExtraCosts)).catch(() => setValue(false)) }, [])
  async function change(next: boolean) {
    setSaving(true)
    try {
      const s = await inventoryCostsApi.setSettings(next)
      setValue(!!s.deferExtraCosts)
      toast({ title: next ? "Additional costs are now always deferred" : "Additional costs now follow their stock" })
    } catch (e) {
      toast({ title: "Could not save", description: e instanceof Error ? e.message : String(e), variant: "destructive" })
    } finally { setSaving(false) }
  }
  return (
    <Card className="mt-4">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Additional inventory costs</CardTitle>
        <CardDescription>
          By default an additional cost (shipping, duty…) follows the stock it is added to: on stock expensed when it was bought it
          is expensed at once; on deferred stock it waits until that stock is sold. Turn this on to defer it in both cases.
          It applies to costs recorded from now on.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-3">
        <span className="text-sm text-slate-700">Defer additional costs on stock that was expensed when bought</span>
        <Switch checked={!!value} disabled={value === null || saving || !canEdit} onCheckedChange={change} />
      </CardContent>
    </Card>
  )
}
