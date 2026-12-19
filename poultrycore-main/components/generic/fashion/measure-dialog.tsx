"use client"

// Take a client's measurements (migration 693). Saving always adds a new dated set: the
// older ones stay in the client's history. Starts from the client's latest figures, so a
// re-measure only changes what changed.

import { useEffect, useState } from "react"
import { Loader2, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect } from "@/components/generic/fashion/fashion-shell"
import { saveMeasurement, type FashionSettings, type Measurement } from "@/lib/api/generic-fashion"
import { companyToday } from "@/lib/regional/business-time"

export function MeasureDialog({ open, customerId, customerName, latest, settings, onClose, onSaved }: {
  open: boolean
  customerId: number | null
  customerName?: string | null
  latest: Measurement | null
  settings: FashionSettings
  onClose: () => void
  onSaved: (measurementId: number) => void
}) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const [vals, setVals] = useState<Record<string, string>>({})
  const [extra, setExtra] = useState({ name: "", value: "" })
  const [meta, setMeta] = useState({ title: "", unit: settings.measureUnit as string, notes: "", takenOn: "" })

  useEffect(() => {
    if (!open) return
    const v: Record<string, string> = {}
    for (const k of settings.measureFields) v[k] = latest?.measures?.[k] != null ? String(latest.measures[k]) : ""
    for (const [k, x] of Object.entries(latest?.measures ?? {})) if (!(k in v)) v[k] = String(x)
    setVals(v)
    setExtra({ name: "", value: "" })
    setMeta({ title: latest?.title ?? "", unit: latest?.unit ?? settings.measureUnit, notes: "", takenOn: companyToday() })
  }, [open, latest, settings])

  const save = async () => {
    if (!customerId) return
    const measures: Record<string, string> = { ...vals }
    if (extra.name.trim() && extra.value.trim()) measures[extra.name.trim()] = extra.value.trim()
    setBusy(true)
    try {
      const r = await saveMeasurement({ customerId, title: meta.title || null, unit: meta.unit, measures, notes: meta.notes || null, takenOn: meta.takenOn || null })
      toast({ title: "Measurements saved", description: latest ? "The earlier set stays in the history." : undefined })
      onSaved(r.measurementId)
    } catch (e: any) {
      toast({ title: "Not saved", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Measure {customerName ?? "the client"}</DialogTitle></DialogHeader>
        {latest && <p className="text-xs text-slate-500">Starting from the set taken on {latest.takenOn}. Change only what changed.</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          <F label="For" hint="Optional, e.g. “Wedding gown”"><Input value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} /></F>
          <F label="Unit"><NativeSelect value={meta.unit} onChange={(v) => setMeta({ ...meta, unit: v })}><option value="in">Inches</option><option value="cm">Centimetres</option></NativeSelect></F>
          <F label="Taken on"><Input type="date" value={meta.takenOn} onChange={(e) => setMeta({ ...meta, takenOn: e.target.value })} /></F>
        </div>
        <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
          {Object.keys(vals).map((k) => (
            <F key={k} label={k}>
              <Input type="number" min="0" step="0.25" inputMode="decimal" value={vals[k]} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} />
            </F>
          ))}
        </div>
        <div className="grid gap-2 grid-cols-[1fr_120px]">
          <F label="Another measurement" hint="Name it, e.g. “Back width”"><Input value={extra.name} onChange={(e) => setExtra({ ...extra, name: e.target.value })} /></F>
          <F label="Value"><Input type="number" min="0" step="0.25" value={extra.value} onChange={(e) => setExtra({ ...extra, value: e.target.value })} /></F>
        </div>
        <F label="Notes"><Input value={meta.notes} placeholder="Posture, preferences…" onChange={(e) => setMeta({ ...meta, notes: e.target.value })} /></F>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button id="md-save" onClick={save} disabled={busy || !customerId} className="bg-violet-600 hover:bg-violet-700">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save measurements
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
