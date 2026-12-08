"use client"

/**
 * 610: which project(s) a Generic customer / supplier payment paid, per sale
 * or purchase it settled. Without an assignment the payment follows the
 * document's lines in proportion (as before). "Assign to projects" records
 * that it paid, e.g., Contract 2's part only: project receivables / payables
 * and project cash follow it. The database checks that the parts add up to
 * what was paid and that no project is paid more than it owed.
 * Renders nothing when projects are off or no settled document has a project.
 */

import { useCallback, useEffect, useState } from "react"
import { Briefcase, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { NumberInput } from "@/components/ui/number-input"
import { useFmt } from "@/lib/currency"
import { useToast } from "@/hooks/use-toast"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import {
  getPaymentSplits, setPaymentSplit, type PaymentSide, type PaymentSplitDocument,
} from "@/lib/api/generic-project-sales"

const GENERAL = "general"

export function PaymentProjectSplitPanel({ side, paymentId, reversed, canEdit }: {
  side: PaymentSide
  paymentId: number
  reversed?: boolean
  canEdit: boolean
}) {
  const { enabled } = useProjectsEnabled()
  const gh = useFmt()
  const { toast } = useToast()
  const [docs, setDocs] = useState<PaymentSplitDocument[] | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    if (!enabled || !Number.isFinite(paymentId)) return
    getPaymentSplits(side, paymentId).then((r) => setDocs(r.documents)).catch(() => setDocs([]))
  }, [enabled, side, paymentId])
  useEffect(() => { load() }, [load])

  if (!enabled || !docs) return null
  const withProjects = docs.filter((d) => d.projects.length > 0)
  if (withProjects.length === 0) return null

  const proportional = (d: PaymentSplitDocument) => {
    const parts = d.projects.map((p) => ({ key: String(p.projectId), label: p.label, amount: Math.round(d.applied * p.share * 100) / 100 }))
    const general = Math.round((d.applied - parts.reduce((t, p) => t + p.amount, 0)) * 100) / 100
    return Math.abs(general) >= 0.01 ? [...parts, { key: GENERAL, label: "General", amount: general }] : parts
  }

  function startEdit(d: PaymentSplitDocument) {
    const v: Record<string, string> = {}
    const source = d.splits.length
      ? d.splits.map((s) => ({ key: s.projectId == null ? GENERAL : String(s.projectId), amount: s.amount }))
      : proportional(d)
    for (const p of source) v[p.key] = String(p.amount)
    setValues(v); setError(null); setEditing(d.documentId)
  }

  async function save(d: PaymentSplitDocument, clear = false) {
    setBusy(true); setError(null)
    try {
      const splits = clear ? [] : Object.entries(values)
        .map(([k, v]) => ({ projectId: k === GENERAL ? null : Number(k), amount: Number(v) || 0 }))
        .filter((s) => s.amount > 0)
      const r = await setPaymentSplit(side, paymentId, d.documentId, splits)
      setDocs(r.documents); setEditing(null)
      toast({ title: clear ? "Back to proportional" : "Project parts saved" })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  const docWord = side === "Customer" ? "Sale" : "Purchase"
  return (
    <div className="mt-2 space-y-2 rounded-md border border-indigo-200 bg-indigo-50/40 p-2 text-xs">
      <div className="flex items-center gap-1 font-semibold uppercase tracking-wide text-indigo-800">
        <Briefcase className="h-3 w-3" /> Projects paid
      </div>
      {withProjects.map((d) => {
        const shown = d.splits.length
          ? d.splits.map((s) => ({ key: String(s.projectId ?? GENERAL), label: s.label, amount: s.amount }))
          : proportional(d)
        const keys = [...d.projects.map((p) => ({ key: String(p.projectId), label: p.label })), { key: GENERAL, label: "General" }]
        const sum = Object.values(values).reduce((t, v) => t + (Number(v) || 0), 0)
        return (
          <div key={d.documentId} className="rounded border border-indigo-100 bg-white p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-700">{docWord} #{d.documentId} · {gh(d.applied)}</span>
              <span className="text-slate-500">{d.splits.length ? "Assigned" : "In proportion to its lines"}</span>
            </div>
            {editing !== d.documentId ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                {shown.map((p) => <span key={p.key}>{p.label}: <strong>{gh(p.amount)}</strong></span>)}
                {canEdit && !reversed && (
                  <Button type="button" variant="link" size="sm" className="h-auto px-0 text-xs" onClick={() => startEdit(d)}>
                    Assign to projects
                  </Button>
                )}
                {canEdit && !reversed && d.splits.length > 0 && (
                  <Button type="button" variant="link" size="sm" className="h-auto px-0 text-xs text-slate-500" disabled={busy}
                          onClick={() => save(d, true)}>Back to proportional</Button>
                )}
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {keys.map((k) => (
                    <label key={k.key} className="space-y-0.5">
                      <span className="text-slate-500">{k.label}</span>
                      <NumberInput className="h-8 text-right" value={values[k.key] ?? ""} placeholder="0"
                                   onChange={(e) => setValues((s) => ({ ...s, [k.key]: e.target.value }))} />
                    </label>
                  ))}
                </div>
                <div className={Math.abs(sum - d.applied) > 0.005 ? "text-amber-700" : "text-slate-500"}>
                  {gh(sum)} of {gh(d.applied)} assigned
                </div>
                {error && <div className="text-red-700">{error}</div>}
                <div className="flex gap-2">
                  <Button type="button" size="sm" disabled={busy || Math.abs(sum - d.applied) > 0.005} onClick={() => save(d)}>
                    {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Save
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
