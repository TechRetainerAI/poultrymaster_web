"use client"

// 567: Profit Sharing Method (Partnership Setup). Two modes, chosen per
// company; the server enforces them when profit is distributed:
//   Automatic -- partners' shares come live from the P&L; no allocation run.
//   Formal    -- estimates are shown, but only APPROVED allocations can be paid.
// A switch takes effect today, shows its effect first and moves no money.

import { useEffect, useState } from "react"
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useToast } from "@/hooks/use-toast"
import { invalidateGenericModules } from "@/hooks/use-generic-modules"
import { useFmt } from "@/lib/currency"
import {
  getSharingMode, previewSharingMode, setSharingMode,
  type SharingMode, type SharingModePreview, type SharingModeState,
} from "@/lib/api/generic-partners"

export const SHARING_MODES: { value: SharingMode; label: string; recommended?: boolean; description: string }[] = [
  {
    value: "AUTOMATIC", label: "Automatic Profit Sharing", recommended: true,
    description: "Automatically calculate each partner's share of profit or loss based on your business performance and profit-sharing agreements. No manual profit allocation is required.",
  },
  {
    value: "FORMAL", label: "Formal Profit Allocation",
    description: "Review and formally approve profit allocations before making profits available for distribution to partners. Recommended for businesses that require greater financial control.",
  },
]

export const sharingModeLabel = (m?: string | null) => SHARING_MODES.find((x) => x.value === m)?.label ?? m ?? ""

export function SharingModeSection({ canEdit }: { canEdit: boolean }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [state, setState] = useState<SharingModeState | null>(null)
  const [choice, setChoice] = useState<SharingMode>("AUTOMATIC")
  const [preview, setPreview] = useState<SharingModePreview | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)

  const load = () => getSharingMode().then((s) => { setState(s); setChoice(s.mode); setPreview(null); setReason("") })
    .catch((e) => toast({ title: "Could not load the profit-sharing method", description: e?.message, variant: "destructive" }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])

  const changing = !!state && (choice !== state.mode || !state.confirmed)
  useEffect(() => {
    if (!state || !changing) { setPreview(null); return }
    setLoadingPreview(true)
    previewSharingMode(choice).then(setPreview).catch(() => setPreview(null)).finally(() => setLoadingPreview(false))
  }, [choice, state, changing])

  async function save() {
    setSaving(true)
    try {
      const r = await setSharingMode(choice, reason.trim() || undefined)
      toast({ title: `${sharingModeLabel(r.mode)} is on`, description: r.effectiveFrom ? `From ${r.effectiveFrom}. No money moved.` : "No change." })
      invalidateGenericModules()   // 586: the Profit allocations menu item follows the mode
      await load()
    } catch (e: any) {
      toast({ title: "Not changed", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setSaving(false) }
  }

  const needsReason = !!state?.confirmed && choice !== state.mode

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Profit Sharing Method</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!state ? <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div> : (
          <>
            {!state.confirmed && (
              <div className="flex gap-2 rounded border border-sky-200 bg-sky-50 p-2 text-xs text-sky-900">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                No method has been chosen yet, so profit is shared automatically (as it has been). Choose one to confirm it.
              </div>
            )}
            <div className="space-y-2">
              {SHARING_MODES.map((m) => {
                const selected = choice === m.value
                return (
                  <button key={m.value} type="button" disabled={!canEdit} onClick={() => setChoice(m.value)}
                    className={`w-full rounded-lg border p-3 text-left transition ${selected ? "border-emerald-500 bg-emerald-50" : "border-slate-200 hover:border-slate-300"} ${!canEdit ? "cursor-not-allowed opacity-70" : ""}`}>
                    <div className="flex items-start gap-3">
                      <span className={`mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 ${selected ? "border-emerald-600 bg-emerald-600" : "border-slate-300"}`} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-900">{m.label}</span>
                          {m.recommended && <Badge variant="secondary" className="text-xs">Recommended</Badge>}
                          {state.mode === m.value && state.confirmed && <Badge variant="outline" className="border-emerald-300 text-emerald-800 text-xs"><CheckCircle2 className="mr-1 h-3 w-3" />Current</Badge>}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-600">{m.description}</p>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>

            {changing && canEdit && (
              <div className="space-y-2 rounded border border-amber-200 bg-amber-50 p-3">
                <div className="text-xs text-amber-900">
                  {choice === "FORMAL"
                    ? "From today, new profit can be distributed only after a profit allocation is approved. Profit already shared and payments already made stay as they are."
                    : "From today, partners' profit shares come straight from the P&L. Approved allocations and payments stay on record; nothing is counted twice."}
                  {" "}No money moves and no profit is created.
                </div>
                {loadingPreview && <div className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3 w-3 animate-spin" /> Working out the effect…</div>}
                {preview && preview.partners.length > 0 && (
                  <div className="overflow-x-auto rounded border bg-white">
                    <Table className="text-xs">
                      <TableHeader><TableRow>
                        <TableHead>Partner</TableHead><TableHead className="text-right">Estimated share</TableHead>
                        <TableHead className="text-right">Approved</TableHead><TableHead className="text-right">Distributed</TableHead>
                        <TableHead className="text-right">Eligible now</TableHead><TableHead className="text-right">Eligible after</TableHead>
                      </TableRow></TableHeader>
                      <TableBody>
                        {preview.partners.map((p) => (
                          <TableRow key={p.partnerId}>
                            <TableCell>{p.name}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmt(p.estimated)}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmt(p.approved)}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmt(p.distributed)}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmt(p.eligibleNow)}</TableCell>
                            <TableCell className="text-right font-semibold tabular-nums">{fmt(p.eligibleAfter)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
                {needsReason && <Textarea rows={2} placeholder="Reason for changing how profit is shared" value={reason} onChange={(e) => setReason(e.target.value)} />}
                <div className="flex justify-end gap-2">
                  {state.confirmed && <Button variant="ghost" size="sm" onClick={() => setChoice(state.mode)} disabled={saving}>Cancel</Button>}
                  <Button size="sm" onClick={save} disabled={saving || (needsReason && !reason.trim())}>
                    {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{state.confirmed ? `Switch to ${sharingModeLabel(choice)}` : `Use ${sharingModeLabel(choice)}`}
                  </Button>
                </div>
              </div>
            )}

            {state.history.length > 0 && (
              <div className="text-xs text-slate-500">
                Changes: {state.history.slice(0, 3).map((h) => `${sharingModeLabel(h.mode)} from ${h.effectiveFrom}${h.setBy ? ` (${h.setBy})` : ""}`).join(" · ")}
              </div>
            )}
            {!canEdit && <p className="text-xs text-slate-500">You can see this setting but not change it.</p>}
          </>
        )}
      </CardContent>
    </Card>
  )
}
