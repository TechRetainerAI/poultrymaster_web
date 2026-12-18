"use client"

// Advanced Flock Costing -- "Bird cost check", under the establishment tile.
// A batch's bird cost reaches the tile only through a live flock; this shows
// the batch records against what reached the flocks, and why each batch differs.

import { useEffect, useState } from "react"
import { AlertTriangle, CheckCircle2, ChevronDown } from "lucide-react"
import { useMoney } from "@/components/egg-cost/bits"
import { cn } from "@/lib/utils"
import { getBirdCostCheck, type BirdCostCheck as Check, type BirdCostReason } from "@/lib/api/advanced-costing"

const REASON: Record<BirdCostReason, { label: string; fix: string }> = {
  Matches: { label: "Matches", fix: "" },
  NoFlock: { label: "No flock placed", fix: "Place the birds in a flock, or reverse the batch if it was never received." },
  FlocksDeleted: { label: "Its flocks were deleted", fix: "Every flock of this batch was deleted, so its bird cost has nowhere to sit." },
  NotPlacedYet: { label: "Flocks start later", fix: "Its flocks start after this date; the cost arrives when they do." },
  NotEligible: { label: "Bird cost unticked in Settings", fix: "Tick Bird acquisition under Settings → Flock cost to count it." },
  Other: { label: "Check the flocks", fix: "Open this batch on the Flock cost tab to see each flock's cost lines." },
}

export function BirdCostCheck({ asOf }: { asOf: string }) {
  const { money } = useMoney()
  const [data, setData] = useState<Check | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!asOf) return
    let live = true
    void getBirdCostCheck(asOf).then((r) => { if (live) setData(r.success && r.data ? r.data : null) })
    return () => { live = false }
  }, [asOf])

  // stays out of the way when the check can't load (e.g. an API without it yet)
  if (!data || data.batches.length === 0) return null

  const diffs = data.batches.filter((b) => b.reason !== "Matches")
  const ok = diffs.length === 0

  return (
    <div className={cn("rounded-lg border px-4 py-3", ok ? "border-emerald-200 bg-emerald-50/50" : "border-amber-200 bg-amber-50/60")}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex items-center gap-2">
          {ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <AlertTriangle className="h-4 w-4 text-amber-600" />}
          <p className="text-sm font-medium text-slate-900">
            Bird cost check
            <span className="ml-1 font-normal text-slate-600">
              {ok ? "· all bird cost on the batch records is in the flocks" : `· ${diffs.length} batch${diffs.length === 1 ? "" : "es"} not fully in the investment figure`}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm tabular-nums">
          <span className="text-slate-600">On batch records <span className="font-semibold text-slate-900">{money(data.onRecord)}</span></span>
          <span className="text-slate-600">In flocks <span className="font-semibold text-slate-900">{money(data.inFlocks)}</span></span>
          <span className="text-slate-600">Difference <span className={cn("font-semibold", ok ? "text-emerald-700" : "text-amber-800")}>{money(data.difference)}</span></span>
          {!ok && (
            <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-1 text-xs font-medium text-amber-900 hover:underline print:hidden">
              {open ? "Hide" : "Show"} batches<ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
            </button>
          )}
        </div>
      </div>

      {!ok && open && (
        <div className="mt-3 overflow-x-auto rounded-md border border-amber-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Batch</th>
                <th className="px-3 py-2 text-right font-medium">On record</th>
                <th className="px-3 py-2 text-right font-medium">In flocks</th>
                <th className="px-3 py-2 text-right font-medium">Difference</th>
                <th className="px-3 py-2 font-medium">Why</th>
              </tr>
            </thead>
            <tbody>
              {diffs.map((b) => (
                <tr key={b.batchId} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2 font-medium text-slate-900">
                    {b.batchCode}
                    {b.isHistorical && <span className="block text-[11px] font-normal text-slate-500">Bought before tracking</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(b.onRecord)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(b.inFlocks)}</td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums text-amber-800">{money(b.difference)}</td>
                  <td className="px-3 py-2">
                    <p className="font-medium text-slate-800">{REASON[b.reason].label}</p>
                    <p className="text-xs text-slate-500">{REASON[b.reason].fix}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[11px] text-slate-500">
        Birds only, up to {data.asOf}. The investment figure above also includes pre-lay feed, medication and labour.
      </p>
    </div>
  )
}
