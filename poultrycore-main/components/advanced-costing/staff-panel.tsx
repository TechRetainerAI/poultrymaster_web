"use client"

// Advanced Flock Costing -- which batch each person works on. Payroll runs are
// split by these percentages (user-defined attribution); pay of people with no
// assignment stays unallocated at farm level. Payroll itself never changes.

import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2, Plus, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { Section } from "@/components/egg-cost/bits"
import {
  assignStaff, endStaffAssignment, getStaffAssignments,
  type AdvancedCostingBatch, type StaffWithAssignments,
} from "@/lib/api/advanced-costing"

export function StaffPanel({ batches, canEdit, today }: { batches: AdvancedCostingBatch[]; canEdit: boolean; today: string }) {
  const { toast } = useToast()
  const [staff, setStaff] = useState<StaffWithAssignments[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ staffId: "", batchId: "", flockId: "", pct: "", from: "", to: "" })
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  const [ending, setEnding] = useState<{ id: number; date: string } | null>(null)

  const load = useCallback(async () => {
    const r = await getStaffAssignments()
    if (!r.success || !r.data) { setError(r.message ?? "Could not load staff."); return }
    setStaff(r.data.staff)
  }, [])
  useEffect(() => { void load() }, [load])

  async function add() {
    if (!form.staffId || !form.batchId || !form.pct) { toast({ title: "Choose the person, the batch and the share", variant: "destructive" }); return }
    if (busy.current) return
    busy.current = true
    setSaving(true)
    const r = await assignStaff({
      staffId: Number(form.staffId), batchId: Number(form.batchId), flockId: form.flockId ? Number(form.flockId) : null,
      pct: Number(form.pct), effectiveFrom: form.from || today, effectiveTo: form.to || null,
    })
    setSaving(false)
    busy.current = false
    if (!r.success) { toast({ title: "Not saved", description: r.message, variant: "destructive" }); return }
    setForm({ ...form, batchId: "", flockId: "", pct: "", to: "" })
    void load()
  }

  async function end() {
    if (!ending || busy.current) return
    busy.current = true
    const r = await endStaffAssignment(ending.id, ending.date)
    busy.current = false
    if (!r.success) { toast({ title: "Not ended", description: r.message, variant: "destructive" }); return }
    toast({ title: "Assignment ended", description: ending.date >= today
      ? `The last day is ${ending.date}. It still counts in "Assigned today" until that day is over.`
      : `The last day was ${ending.date}.` })
    setEnding(null)
    void load()
  }

  const flocks = batches.find((b) => String(b.batchId) === form.batchId)?.flocks ?? []
  const current = (s: StaffWithAssignments) => s.assignments.filter((a) => !a.effectiveTo || a.effectiveTo >= today)
  const assignedPct = (s: StaffWithAssignments) => current(s).filter((a) => a.effectiveFrom <= today).reduce((t, a) => t + a.pct, 0)

  return (
    <Section title="Labour: who works on which batch" icon={Users}
      description="Each approved payroll run is split by these shares of each person's gross pay. Pay of anyone without an assignment stays at farm level. Payroll, payments and the P&L are not changed.">
      {error ? <p className="text-sm text-rose-700">{error}</p> : staff == null ? (
        <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>
      ) : (
        <div className="space-y-4">
          {canEdit && (
            <div className="grid gap-2 rounded-md border border-slate-200 p-3 sm:grid-cols-2 lg:grid-cols-7">
              <div className="space-y-1 lg:col-span-2">
                <Label className="text-xs">Person</Label>
                <Select value={form.staffId} onValueChange={(v) => setForm({ ...form, staffId: v })}>
                  <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>{staff.filter((s) => s.isActive).map((s) => <SelectItem key={s.staffId} value={String(s.staffId)}>{s.name}{s.role ? ` · ${s.role}` : ""}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Batch</Label>
                <Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v, flockId: "" })}>
                  <SelectTrigger><SelectValue placeholder="Batch" /></SelectTrigger>
                  <SelectContent>{batches.map((b) => <SelectItem key={b.batchId} value={String(b.batchId)}>{b.batchCode}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Flock (optional)</Label>
                <Select value={form.flockId || "all"} onValueChange={(v) => setForm({ ...form, flockId: v === "all" ? "" : v })} disabled={!form.batchId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">Whole batch</SelectItem>{flocks.map((f) => <SelectItem key={f.flockId} value={String(f.flockId)}>{f.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1"><Label className="text-xs">Share %</Label><Input type="number" min={0} max={100} step="0.5" value={form.pct} onChange={(e) => setForm({ ...form, pct: e.target.value })} /></div>
              <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={form.from || today} onChange={(e) => setForm({ ...form, from: e.target.value })} /></div>
              <div className="flex items-end"><Button className="w-full" disabled={saving} onClick={() => void add()}>{saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />}Assign</Button></div>
            </div>
          )}
          {staff.length === 0 ? <p className="text-sm text-slate-500">No staff recorded. Add people under Payroll first.</p> : (
            <table className="w-full text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                <tr><th className="py-1.5 pr-3 font-medium">Person</th><th className="py-1.5 pr-3 font-medium">Assignments in force or upcoming</th><th className="py-1.5 text-right font-medium">Assigned today</th></tr>
              </thead>
              <tbody>
                {staff.map((s) => (
                  <tr key={s.staffId} className="border-t border-slate-100 align-top">
                    <td className="py-1.5 pr-3">{s.name}<span className="block text-xs text-slate-400">{s.role ?? ""}{s.isActive ? "" : " (inactive)"}</span></td>
                    <td className="py-1.5 pr-3">
                      {current(s).length === 0 ? <span className="text-xs text-slate-400">None -- pay stays at farm level</span> : (
                        <ul className="space-y-1">
                          {current(s).map((a) => (
                            <li key={a.assignmentId} className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-medium">{a.pct}%</span> {a.batchCode}{a.flockName ? ` · ${a.flockName}` : ""}
                              <span className="text-slate-500">from {a.effectiveFrom.slice(0, 10)}{a.effectiveTo ? ` to ${a.effectiveTo.slice(0, 10)}${a.effectiveTo.slice(0, 10) === today ? " (last day today)" : ""}` : ""}</span>
                              {canEdit && (ending?.id === a.assignmentId ? (
                                <span className="flex flex-wrap items-center gap-1">
                                  <span className="text-slate-600">Last day</span>
                                  <Input type="date" className="h-7 w-36 text-xs" value={ending.date} onChange={(e) => setEnding({ id: a.assignmentId, date: e.target.value })} />
                                  <Button size="sm" className="h-7 text-xs" onClick={() => void end()}>{a.effectiveTo ? "Save" : "End assignment"}</Button>
                                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEnding(null)}>Cancel</Button>
                                </span>
                              ) : (
                                <button type="button" className="text-sky-700 underline" onClick={() => setEnding({ id: a.assignmentId, date: a.effectiveTo?.slice(0, 10) ?? today })}>{a.effectiveTo ? "change last day" : "end"}</button>
                              ))}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className={`py-1.5 text-right tabular-nums ${assignedPct(s) > 0 && assignedPct(s) < 100 ? "text-amber-800" : ""}`}>{assignedPct(s)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Section>
  )
}
