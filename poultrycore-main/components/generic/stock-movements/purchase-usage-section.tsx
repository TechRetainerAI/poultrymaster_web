"use client"

/**
 * 574: what happened to the stock a purchase brought in -- sold, removed by a
 * manual adjustment, used internally, used in production, still on hand.
 * A purchase can be fully depleted without a single sale; this says which.
 */

import { useEffect, useState } from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import {
  getPurchaseUsage, USAGE_CATEGORY_LABEL, USAGE_STATUS_LABEL, type PurchaseUsage,
} from "@/lib/api/generic-stock-movements"
import { Figure, SectionLabel, fmtQty } from "./impact-panel"

const STATUS_TONE: Record<string, string> = {
  FullyAvailable: "border-emerald-200 bg-emerald-50 text-emerald-700",
  FullySold: "border-blue-200 bg-blue-50 text-blue-700",
  PartiallySold: "border-blue-200 bg-blue-50 text-blue-700",
  DepletedThroughAdjustment: "border-amber-300 bg-amber-50 text-amber-800",
  Reversed: "border-rose-200 bg-rose-50 text-rose-700",
}

export function PurchaseUsageSection({ purchaseId }: { purchaseId: number }) {
  const [rows, setRows] = useState<PurchaseUsage[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setRows(null); setError(null)
    getPurchaseUsage(purchaseId)
      .then((d) => { if (live) setRows(d) })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "Could not load the inventory usage.") })
    return () => { live = false }
  }, [purchaseId])

  return (
    <section>
      <SectionLabel>Inventory usage</SectionLabel>
      {error ? <p className="text-sm text-red-600">{error}</p>
        : !rows ? <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        : rows.length === 0 ? <p className="text-sm text-slate-500">This purchase put no stock into inventory.</p>
        : (
          <div className="space-y-3">
            {rows.map((u) => (
              <div key={u.productId} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900">{u.productName}</div>
                  <Badge variant="outline" className={cn(STATUS_TONE[u.status] ?? "border-slate-200 text-slate-600")}>
                    {USAGE_STATUS_LABEL[u.status] ?? u.status}
                  </Badge>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Figure label="Purchased" value={`${fmtQty(u.purchased)} ${u.unit}`} />
                  <Figure label="Sold" value={fmtQty(u.sold)}
                          hint={u.returnedByCustomers > 0 ? `${fmtQty(u.soldGross)} sold, ${fmtQty(u.returnedByCustomers)} returned` : undefined} />
                  <Figure label="Manual adjustments" value={fmtQty(u.adjusted)} tone={u.adjusted > 0 ? "text-amber-700" : undefined} />
                  <Figure label="Internal use" value={fmtQty(u.internalUse)} />
                  {u.production > 0 && <Figure label="Production" value={fmtQty(u.production)} />}
                  {u.other > 0 && <Figure label="Other use" value={fmtQty(u.other)} />}
                  {u.reversed > 0 && <Figure label="Returned (reversal)" value={fmtQty(u.reversed)} />}
                  <Figure label="Still available" value={`${fmtQty(u.remaining)} ${u.unit}`} tone="text-slate-900" />
                </div>
                {u.uses.filter((x) => x.quantity > 0.0005).length > 0 && (
                  <div className="mt-2 space-y-1">
                    {u.uses.filter((x) => x.quantity > 0.0005).map((x) => (
                      <div key={`${x.movementId}-${x.category}`} className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                        <span>
                          <span className="font-medium text-slate-800">{USAGE_CATEGORY_LABEL[x.category] ?? x.category}</span>
                          {" · "}{x.adjustmentReference ?? x.label} · {fmtDateTime(x.date)}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="tabular-nums">{fmtQty(x.quantity)} {u.unit}</span>
                          {x.category === "Adjustment" && (
                            <Link href={`/generic-stock-movements?movement=${x.movementId}`} className="text-blue-600 hover:underline">
                              View movement
                            </Link>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
    </section>
  )
}
