"use client"

/**
 * 613: Inventory & Supply Purchases -> Items -> eye icon / click on "In stock".
 * Read-only: what the company holds of one item, what each project / contract,
 * General and Unassigned hold, the remaining acquisition value and deferred cost,
 * and the remaining source layers (which purchase or movement the stock came
 * from, and how it reached its current owner). Every figure is the cost layers
 * (spgenericstock_inventorydetails): the same stock Adjust Stock and Transfer
 * stock work from. Nothing is written. Read modal pattern: stacked sections and
 * cards, no wide tables.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { Boxes, Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { RecognitionBadge } from "@/components/generic/purchase-details-dialog"
import { getInventoryDetails, type InventoryDetails, type InventorySource } from "@/lib/api/generic-inventory-visibility"
import type { ProjectFilterValue } from "@/lib/generic/project-math"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"

function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{children}</div>
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-md border border-slate-200 bg-white p-2.5">
      <div className="text-[11px] leading-tight text-slate-500">{label}</div>
      <div className={cn("text-base font-semibold tabular-nums leading-snug", tone)}>{value}</div>
    </div>
  )
}

const qty = (n?: number | null) => Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 4 })

/** Does a scope row belong to the selected filter? */
function inFilter(kind: string, projectId: number | null, f: ProjectFilterValue): boolean {
  if (f.kind === "all") return false
  if (f.kind === "general") return kind === "General"
  return kind === "Project" && projectId != null && f.ids.includes(projectId)
}

export function InventoryDetailsDialog({ productId, projectFilter, onClose }: {
  productId: number | null
  /** the Items tab's Project / Contract filter: highlighted, and the default for Sources */
  projectFilter: ProjectFilterValue
  onClose: () => void
}) {
  const gh = useFmt()
  const [data, setData] = useState<InventoryDetails | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [onlySelected, setOnlySelected] = useState(true)

  useEffect(() => {
    setData(null); setError(null); setOnlySelected(true)
    if (productId == null) return
    getInventoryDetails(productId).then(setData).catch((e) => setError(e?.message ?? String(e)))
  }, [productId])

  const filtered = projectFilter.kind !== "all"
  const selected = useMemo(() => {
    if (!data || !filtered) return null
    const rows = data.scopes.filter((s) => inFilter(s.scopeKind, s.projectId, projectFilter))
    return {
      label: projectFilter.kind === "general" ? "General" : rows.map((r) => r.scope).join(", ") || "the selected project",
      quantity: rows.reduce((t, r) => t + Number(r.quantity || 0), 0),
      value: rows.reduce((t, r) => t + Number(r.acquisitionValue || 0), 0),
      deferred: rows.reduce((t, r) => t + Number(r.deferredValue || 0), 0),
    }
  }, [data, filtered, projectFilter])

  const sources: InventorySource[] = useMemo(() => {
    if (!data) return []
    return filtered && onlySelected ? data.sources.filter((s) => inFilter(s.scopeKind, s.projectId, projectFilter)) : data.sources
  }, [data, filtered, onlySelected, projectFilter])

  return (
    <Dialog open={productId != null} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Boxes className="h-5 w-5 text-blue-600" /> Inventory details{data ? ` — ${data.productName}` : ""}</DialogTitle>
          <DialogDescription>
            What is on hand now and who it belongs to, from the remaining stock records. Read-only: nothing here changes stock or money.
          </DialogDescription>
        </DialogHeader>

        {error ? <p className="text-sm text-rose-600">{error}</p>
        : !data ? <div className="flex items-center gap-2 py-6 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        : (
          <div className="space-y-4">
            {selected && (
              <section className="rounded-md border border-indigo-200 bg-indigo-50 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-indigo-700">Selected: {selected.label}</div>
                <div className="mt-1 text-2xl font-semibold tabular-nums text-indigo-900">{qty(selected.quantity)} <span className="text-sm font-normal">{data.unit}</span></div>
                <div className="text-xs text-indigo-800">
                  {gh(selected.value)} acquisition value · {gh(selected.deferred)} not yet expensed · company holds {qty(data.companyStock)} {data.unit}
                </div>
              </section>
            )}

            <section>
              <SectionLabel>Company</SectionLabel>
              <div className="mb-2 text-xs text-slate-500">
                {data.sku ? <>SKU {data.sku} · </> : null}Unit {data.unit} · costing {data.costingMethod}
                {data.minimumStockAlert ? <> · low-stock alert at {qty(data.minimumStockAlert)} (company-wide)</> : null}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Figure label="Company stock" value={`${qty(data.companyStock)} ${data.unit}`} />
                <Figure label="Remaining acquisition value" value={gh(data.acquisitionValue)} />
                <Figure label="Not yet expensed (deferred)" value={gh(data.deferredValue)} tone={data.deferredValue > 0 ? "text-amber-700" : undefined} />
                <Figure label="Projects holding stock" value={String(data.projectsHolding)} />
                <Figure label="General" value={`${qty(data.general)} ${data.unit}`} />
                <Figure label="Unassigned" value={`${qty(data.unassigned)} ${data.unit}`} tone={data.unassigned > 0 ? "text-amber-700" : undefined} />
              </div>
              {Math.abs(data.notOnLayers) > 0.0005 && (
                <p className="mt-2 text-xs text-amber-700">
                  {qty(data.notOnLayers)} {data.unit} of recorded stock has no stock record behind it (history from before costing,
                  or a shortfall), so it has no owner or value here.
                </p>
              )}
            </section>

            <section>
              <SectionLabel>Stock by project / contract</SectionLabel>
              {data.scopes.length === 0 ? <p className="text-sm text-slate-500">Nothing on hand.</p> : (
                <div className="space-y-2">
                  {data.scopes.map((s) => {
                    const hit = inFilter(s.scopeKind, s.projectId, projectFilter)
                    return (
                      <div key={`${s.scopeKind}:${s.projectId ?? ""}`}
                        className={cn("flex items-center justify-between gap-3 rounded-md border p-3", hit ? "border-indigo-300 bg-indigo-50" : "border-slate-200")}>
                        <div className="min-w-0">
                          <div className="truncate font-medium text-slate-800">{s.scope}{hit && <Badge variant="outline" className="ml-2 border-indigo-300 text-indigo-700">selected</Badge>}</div>
                          <div className="text-xs text-slate-500">
                            {gh(s.acquisitionValue)} acquired · {gh(s.deferredValue)} deferred · {gh(s.alreadyExpensed)} already expensed · {s.sources} source{s.sources === 1 ? "" : "s"}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-semibold tabular-nums">{qty(s.quantity)} <span className="text-xs font-normal text-slate-500">{data.unit}</span></div>
                      </div>
                    )
                  })}
                  <div className="flex items-center justify-between gap-3 rounded-md bg-slate-50 px-3 py-2 text-sm">
                    <span className="font-medium">Total</span>
                    <span className="tabular-nums">{qty(data.onLayers)} {data.unit} · {gh(data.acquisitionValue)} · {gh(data.deferredValue)} deferred</span>
                  </div>
                </div>
              )}
            </section>

            <section>
              <div className="flex items-center justify-between gap-2">
                <SectionLabel>Inventory sources</SectionLabel>
                {filtered && (
                  <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setOnlySelected((v) => !v)}>
                    {onlySelected ? "Show every scope" : "Only the selected scope"}
                  </Button>
                )}
              </div>
              {sources.length === 0 ? <p className="text-sm text-slate-500">No remaining stock{filtered && onlySelected ? " in the selected scope" : ""}.</p> : (
                <div className="space-y-2">
                  {sources.map((s) => (
                    <div key={s.layerId} className={cn("rounded-md border p-3 text-sm", inFilter(s.scopeKind, s.projectId, projectFilter) ? "border-indigo-200" : "border-slate-200")}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800">
                            {s.purchaseId
                              ? <Link className="text-blue-700 hover:underline" href={`/generic-purchases/${s.purchaseId}`}>{s.source}</Link>
                              : s.source}
                            {s.supplier ? <span className="font-normal text-slate-500"> · {s.supplier}</span> : null}
                          </div>
                          <div className="text-xs text-slate-500">
                            Acquired {fmtBusinessDate(s.acquired)} · now {s.scope}
                            {s.originalScope !== s.scope ? <> · originally {s.originalScope}</> : null}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-semibold tabular-nums">{qty(s.remaining)} <span className="text-xs font-normal text-slate-500">of {qty(s.original)} {data.unit}</span></div>
                          <div className="text-xs tabular-nums text-slate-500">{gh(s.unitCost)} each · {gh(s.remainingCost)}</div>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                        <RecognitionBadge policy={s.recognitionPolicy} />
                        <Badge variant="outline" className={s.costStatus === "Estimated" ? "border-amber-300 bg-amber-50 text-amber-700" : "border-slate-200 text-slate-600"}>
                          {s.costStatus === "Estimated" ? "Estimated cost" : "Actual cost"}
                        </Badge>
                        {s.deferredRemaining > 0 && <span className="text-amber-700">{gh(s.deferredRemaining)} not yet expensed</span>}
                        {s.arrivedBy === "Transfer" && <span className="text-slate-500">· moved here by {s.transferReference} from {s.transferredFrom}</span>}
                        {s.arrivedBy === "PurchaseReassign" && <span className="text-slate-500">· moved by a purchase project change ({s.transferReference}) from {s.transferredFrom}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
