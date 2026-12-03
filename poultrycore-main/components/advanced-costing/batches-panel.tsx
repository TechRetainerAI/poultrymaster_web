"use client"

// Advanced Flock Costing -- which batches take part, and when each flock
// started commercial laying.

import { useState } from "react"
import { CalendarClock, Layers, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Section, num, useMoney } from "@/components/egg-cost/bits"
import {
  saveBatchParticipation, saveLayingStart,
  type AdvancedCostingBatch, type AdvancedCostingFlock, type LayingBasis,
} from "@/lib/api/advanced-costing"

const LAYING_LABEL: Record<LayingBasis, string> = {
  Stated: "Stated",
  StatedEstimate: "Estimated",
  FirstEggRecord: "First eggs recorded",
  Unknown: "Not laying yet",
  NotApplicable: "Broiler",
}

export function BatchesPanel({ batches, partial, canManageParticipation, canEdit, onChanged }: {
  batches: AdvancedCostingBatch[]
  partial: boolean
  canManageParticipation: boolean
  canEdit: boolean
  onChanged: () => void
}) {
  const { toast } = useToast()
  const { money } = useMoney()
  const [busy, setBusy] = useState<number | null>(null)
  const [editing, setEditing] = useState<AdvancedCostingFlock | null>(null)

  async function setParticipation(b: AdvancedCostingBatch, v: string) {
    setBusy(b.batchId)
    const r = await saveBatchParticipation(b.batchId, v === "default" ? null : v === "on")
    setBusy(null)
    if (!r.success) { toast({ title: "Not saved", description: r.message, variant: "destructive" }); return }
    onChanged()
  }

  const analysed = batches.filter((b) => b.participates).length

  return (
    <Section title="Batches and laying start" icon={Layers}
      description="Batch is the unit every advanced figure is reported by; flocks supply the detail. A flock's laying start splits rearing (establishment) cost from production cost.">
      <p className={`mb-3 rounded-md border px-3 py-2 text-xs ${partial ? "border-amber-200 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-600"}`}>
        {analysed} of {batches.length} batch(es) are analysed.{partial && " Farm-wide advanced figures will be labelled as covering only these batches."}
      </p>
      {batches.length === 0 ? <p className="text-sm text-slate-500">No batches recorded yet.</p> : (
        <div className="space-y-3">
          {batches.map((b) => (
            <div key={b.batchId} className="rounded-lg border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/60 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">
                    {b.batchCode}{b.batchName && b.batchName !== b.batchCode ? ` · ${b.batchName}` : ""}
                    {b.isHistorical && <Badge variant="outline" className="ml-2 text-[10px]">Bought before tracking</Badge>}
                  </p>
                  <p className="text-xs text-slate-500">
                    Started {b.startDate?.slice(0, 10)} · {num(b.numberOfBirds)} birds · bird cost {money(b.totalCost)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className={b.participates ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 text-slate-500"}>
                    {b.participates ? "Analysed" : "Not analysed"} · {b.participationBasis}
                  </Badge>
                  {canManageParticipation && (
                    <Select value="" onValueChange={(v) => void setParticipation(b, v)} disabled={busy === b.batchId}>
                      <SelectTrigger className="h-8 w-36 text-xs"><SelectValue placeholder={busy === b.batchId ? "Saving…" : "Change…"} /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="on">Analyse this batch</SelectItem>
                        <SelectItem value="off">Don&apos;t analyse</SelectItem>
                        <SelectItem value="default">Company default</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </div>
              </div>
              {b.flocks.length === 0 ? <p className="px-3 py-2 text-xs text-slate-500">No flocks placed from this batch.</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-3 py-1.5 font-medium">Flock</th>
                        <th className="px-3 py-1.5 font-medium">Placed</th>
                        <th className="px-3 py-1.5 text-right font-medium">Birds placed / live</th>
                        <th className="px-3 py-1.5 font-medium">Laying start</th>
                        <th className="px-3 py-1.5" />
                      </tr>
                    </thead>
                    <tbody>
                      {b.flocks.map((f) => (
                        <tr key={f.flockId} className="border-t border-slate-100">
                          <td className="px-3 py-1.5">
                            {f.name}
                            {f.flockType === "Broiler" && <span className="ml-1 text-xs text-slate-400">(broiler)</span>}
                            {f.closedDate && <span className="ml-1 text-xs text-slate-400">closed {f.closedDate.slice(0, 10)}</span>}
                          </td>
                          <td className="px-3 py-1.5 text-slate-600">{f.startDate?.slice(0, 10) ?? "—"}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{num(f.originallyPlaced)} / {num(f.liveBirds)}</td>
                          <td className="px-3 py-1.5">
                            {f.layingStartDate ? f.layingStartDate.slice(0, 10) : "—"}{" "}
                            <span className={`text-xs ${f.layingBasis === "StatedEstimate" ? "text-violet-700" : "text-slate-500"}`}>({LAYING_LABEL[f.layingBasis]})</span>
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            {canEdit && f.flockType !== "Broiler" && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setEditing(f)}>
                                <CalendarClock className="mr-1 h-3.5 w-3.5" />Set
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <LayingStartDialog flock={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged() }} />
    </Section>
  )
}

function LayingStartDialog({ flock, onClose, onSaved }: { flock: AdvancedCostingFlock | null; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast()
  const [date, setDate] = useState("")
  const [estimated, setEstimated] = useState(false)
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const [lastId, setLastId] = useState<number | null>(null)
  if (flock && flock.flockId !== lastId) {
    setLastId(flock.flockId)
    const stated = flock.layingBasis === "Stated" || flock.layingBasis === "StatedEstimate"
    setDate(stated ? (flock.layingStartDate ?? "").slice(0, 10) : (flock.firstEggDate ?? "").slice(0, 10))
    setEstimated(flock.layingIsEstimated)
    setReason(flock.layingReason ?? "")
  }

  async function save(clear: boolean) {
    if (!flock) return
    if (!clear && !date) { toast({ title: "Choose a date", variant: "destructive" }); return }
    setSaving(true)
    const r = await saveLayingStart(flock.flockId, clear ? null : date, clear ? false : estimated, reason || null)
    setSaving(false)
    if (!r.success) { toast({ title: "Not saved", description: r.message, variant: "destructive" }); return }
    onSaved()
  }

  const stated = flock && (flock.layingBasis === "Stated" || flock.layingBasis === "StatedEstimate")
  return (
    <Dialog open={flock != null} onOpenChange={(o) => { if (!o) { setLastId(null); onClose() } }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Laying start · {flock?.name}</DialogTitle>
          <DialogDescription>
            The day this flock entered commercial egg production. Costs before it build the flock&apos;s establishment cost;
            costs from it are production costs. Without a stated date the first production record with eggs is used
            {flock?.firstEggDate ? ` (${flock.firstEggDate.slice(0, 10)})` : " (none recorded yet)"}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="afc-lay-date" className="text-xs">Laying start date</Label>
            <Input id="afc-lay-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={estimated} onCheckedChange={(v) => setEstimated(v === true)} />
            This date is an estimate
          </label>
          <div className="space-y-1">
            <Label htmlFor="afc-lay-reason" className="text-xs">{estimated ? "What the estimate is based on (required)" : "Note (optional)"}</Label>
            <Textarea id="afc-lay-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>
        <DialogFooter className="gap-2">
          {stated && <Button variant="outline" disabled={saving} onClick={() => void save(true)}>Use first eggs recorded</Button>}
          <Button disabled={saving} onClick={() => void save(false)}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
