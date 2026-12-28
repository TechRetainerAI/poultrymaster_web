"use client"

// Advanced Flock Costing -- who changed what.

import { useEffect, useState } from "react"
import { History, Loader2 } from "lucide-react"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { Section } from "@/components/egg-cost/bits"
import { getAdvancedCostingAudit, type AuditEntry } from "@/lib/api/advanced-costing"

const KIND: Record<string, string> = { Settings: "Settings", Batch: "Batch participation", LayingStart: "Laying start", Decision: "Allocation" }
const ACTION: Record<string, string> = {
  Save: "Saved", Clear: "Reset to default", Suggest: "Suggested", Approve: "Approved", Reject: "Rejected", Reopen: "Reopened", Supersede: "Superseded",
}

export function AuditPanel({ refreshKey }: { refreshKey: number }) {
  const [rows, setRows] = useState<AuditEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void getAdvancedCostingAudit().then((r) => {
      if (!live) return
      if (!r.success) { setError(r.message ?? "Could not load the history."); return }
      setRows(r.data ?? [])
    })
    return () => { live = false }
  }, [refreshKey])
  const pg = usePagination(rows ?? [], 25)

  return (
    <Section title="Change history" icon={History} description="Every settings change, batch switch, laying-start change and allocation decision, newest first.">
      {error ? <p className="text-sm text-rose-700">{error}</p> : rows == null ? (
        <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>
      ) : rows.length === 0 ? <p className="text-sm text-slate-500">No changes yet.</p> : (
        <>
          <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm text-slate-900">
            <thead className="text-left text-[11px] uppercase tracking-wide text-slate-700">
              <tr><th className="py-1.5 pr-3 font-medium">When</th><th className="py-1.5 pr-3 font-medium">What</th><th className="py-1.5 pr-3 font-medium">Action</th><th className="py-1.5 pr-3 font-medium">By</th><th className="py-1.5 font-medium">Reason</th></tr>
            </thead>
            <tbody>
              {pg.pageItems.map((a) => (
                <tr key={a.auditId} className="border-t border-slate-100">
                  <td className="py-1.5 pr-3 whitespace-nowrap text-slate-800">{a.changedAt.replace("T", " ").slice(0, 16)}</td>
                  <td className="py-1.5 pr-3">{KIND[a.kind] ?? a.kind}{a.refId != null ? ` #${a.refId}` : ""}</td>
                  <td className="py-1.5 pr-3">{ACTION[a.action] ?? a.action}</td>
                  <td className="py-1.5 pr-3 text-slate-800">{a.changedBy ?? "—"}</td>
                  <td className="py-1.5 text-slate-800">{a.reason ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <DataPagination {...pg.paginationProps} />
        </>
      )}
    </Section>
  )
}
