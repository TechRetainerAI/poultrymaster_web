"use client"

/**
 * 587: Stock by project. What each project, General company inventory and
 * Unassigned holds, per item, valued from its own cost layers. Choosing an
 * item lists its layers; Unassigned stock (and stock entered under the wrong
 * scope that nothing has used yet) can be given its owner here. That is a
 * recording correction with a reason and history, never a transfer: moving
 * stock a project rightly held to another project is a stock transfer.
 * Rendered by the /generic-stock-by-project page.
 */

import { useEffect, useMemo, useState } from "react"
import { ArrowRightLeft, Loader2, PencilLine } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import {
  getStockByScope, reassignLayerScope, type ScopeLayer, type StockByScope,
} from "@/lib/api/generic-stock-movements"
import { fmtQty, SectionLabel } from "./impact-panel"
import { getScopeFlows, type ScopeFlow } from "@/lib/api/generic-project-sales"
import { ScopeFields, scopeFromValue, type ScopeValue } from "./scope-fields"
import { TransferStockDialog, type TransferPrefill } from "./transfer-stock-dialog"
import { TransferDetailsDialog } from "./transfer-details-dialog"
import type { GenericProduct } from "@/lib/api/generic"

const TONE: Record<string, string> = {
  Project: "border-indigo-200 bg-indigo-50 text-indigo-800",
  General: "border-slate-200 bg-slate-50 text-slate-700",
  Unassigned: "border-amber-300 bg-amber-50 text-amber-800",
}

function ScopeChips({ i }: { i: StockByScope }) {
  return (
    <div className="flex flex-wrap gap-1">
      {i.scopes.map((s) => (
        <Badge key={`${s.scopeKind}-${s.projectId ?? ""}`} variant="outline" className={cn("h-6 px-2 text-xs font-normal", TONE[s.scopeKind])}>
          {s.scope}: <span className="ml-1 font-semibold tabular-nums">{fmtQty(s.quantity)}</span>
        </Badge>
      ))}
      {Math.abs(i.notOnLayers) > 0.0005 && (
        <Badge variant="outline" className="h-6 px-2 text-xs font-normal text-slate-500">
          not on cost records: {fmtQty(i.notOnLayers)}
        </Badge>
      )}
    </div>
  )
}

export function StockByProjectView({ canEdit, canTransfer = false, canReverse = false, products = [], initialProductId, onProductChange }: {
  canEdit: boolean
  /** 589: transfer stock between projects (generic.stock.create) */
  canTransfer?: boolean
  canReverse?: boolean
  products?: GenericProduct[]
  /** open this item first (from ?product=) */
  initialProductId?: number | null
  onProductChange?: (productId: number | null) => void
}) {
  const { toast } = useToast()
  const gh = useFmt()
  const [items, setItems] = useState<StockByScope[] | null>(null)
  const [item, setItem] = useState<StockByScope | null>(null)
  const [loadingItem, setLoadingItem] = useState(false)
  const [search, setSearch] = useState("")
  const [onlyUnassigned, setOnlyUnassigned] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fix, setFix] = useState<ScopeLayer | null>(null)
  const [to, setTo] = useState<ScopeValue>("")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [transfer, setTransfer] = useState<TransferPrefill | null>(null)
  const [transferId, setTransferId] = useState<number | null>(null)
  // 610: how each scope's stock came and went
  const [flows, setFlows] = useState<ScopeFlow[] | null>(null)

  useEffect(() => {
    getStockByScope().then(setItems).catch((e) => { setError(e?.message ?? String(e)); setItems([]) })
    if (initialProductId) void openItem(initialProductId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function openItem(productId: number) {
    setError(null); setFix(null); setLoadingItem(true)
    onProductChange?.(productId)
    setFlows(null)
    getScopeFlows(productId).then(setFlows).catch(() => setFlows([]))
    try { setItem((await getStockByScope(productId))[0] ?? null) }
    catch (e: any) { setError(e?.message ?? String(e)) }
    finally { setLoadingItem(false) }
  }

  async function saveFix() {
    if (!fix || !item) return
    const s = scopeFromValue(to)
    if (s.kind !== "General" && s.kind !== "Project") { setError("Choose General or a project."); return }
    if (reason.trim().length < 3) { setError("Give a reason for the correction."); return }
    setBusy(true); setError(null)
    try {
      const res = await reassignLayerScope(fix.layerId, s.kind, s.kind === "Project" ? s.projectId ?? null : null, reason.trim())
      setItem(res[0] ?? null); setFix(null); setReason(""); setTo("")
      toast({ title: "Stock re-attributed", description: `${fmtQty(fix.remaining)} ${item.unit} of ${item.productName} corrected.` })
      getStockByScope().then(setItems).catch(() => {})
    } catch (e: any) { setError(e?.message ?? String(e)) }
    finally { setBusy(false) }
  }

  function refresh() {
    getStockByScope().then(setItems).catch(() => {})
    if (item) void openItem(item.productId)
  }

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (items ?? []).filter((i) => (!q || i.productName.toLowerCase().includes(q)) && (!onlyUnassigned || i.unassigned > 0))
  }, [items, search, onlyUnassigned])

  const totals = useMemo(() => {
    const by = new Map<string, { scope: string; kind: string; quantity: number; value: number }>()
    for (const i of items ?? []) for (const s of i.scopes) {
      const k = `${s.scopeKind}-${s.projectId ?? ""}`
      const t = by.get(k) ?? { scope: s.scope, kind: s.scopeKind, quantity: 0, value: 0 }
      t.quantity += s.quantity; t.value += s.acquisitionValue
      by.set(k, t)
    }
    return [...by.values()].sort((a, b) =>
      (a.kind === "Project" ? 0 : a.kind === "General" ? 1 : 2) - (b.kind === "Project" ? 0 : b.kind === "General" ? 1 : 2) || a.scope.localeCompare(b.scope))
  }, [items])
  const unassignedItems = (items ?? []).filter((i) => i.unassigned > 0).length

  return (
    <div className="space-y-3">
      {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {totals.length > 0 && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
          {totals.map((t) => (
            <Card key={`${t.kind}-${t.scope}`} className={cn("border", t.kind === "Unassigned" && "border-amber-300")}>
              <CardContent className="p-3">
                <div className="truncate text-[11px] uppercase tracking-wide text-slate-500" title={t.scope}>{t.scope}</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">{gh(t.value)}</div>
                <div className="text-xs text-slate-500">{fmtQty(t.quantity)} units on hand</div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card className="min-w-0">
          <CardHeader className="space-y-2 pb-2">
            <CardTitle className="text-base">Items</CardTitle>
            <Input placeholder="Search items…" value={search} onChange={(e) => setSearch(e.target.value)} />
            {unassignedItems > 0 && (
              <label className="flex items-center gap-2 text-xs text-amber-800">
                <input type="checkbox" checked={onlyUnassigned} onChange={(e) => setOnlyUnassigned(e.target.checked)} />
                Only items with unassigned stock ({unassignedItems})
              </label>
            )}
          </CardHeader>
          <CardContent className="space-y-2">
            {items == null ? (
              <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
            ) : shown.length === 0 ? (
              <p className="text-sm text-slate-500">No stock on record.</p>
            ) : shown.map((i) => (
              <button key={i.productId} type="button" onClick={() => void openItem(i.productId)}
                      className={cn("w-full rounded-md border bg-white p-2.5 text-left transition hover:bg-slate-50",
                        item?.productId === i.productId && "border-blue-400 ring-1 ring-blue-400")}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-slate-900">{i.productName}</span>
                  <span className="text-sm tabular-nums text-slate-600">{fmtQty(i.companyStock)} {i.unit} · {gh(i.acquisitionValue)}</span>
                </div>
                <div className="mt-1.5"><ScopeChips i={i} /></div>
                {i.unassigned > 0 && (
                  <p className="mt-1 text-xs text-amber-700">{fmtQty(i.unassigned)} {i.unit} unassigned: open to give it its owner.</p>
                )}
              </button>
            ))}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardContent className="space-y-4 p-4">
            {loadingItem ? (
              <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
            ) : !item ? (
              <p className="text-sm text-slate-500">Choose an item to see which project holds it and where it came from.</p>
            ) : (
              <>
                <section>
                  <SectionLabel>{item.productName}: {fmtQty(item.companyStock)} {item.unit} in stock</SectionLabel>
                  <div className="overflow-x-auto rounded-md border bg-white">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 text-[11px] text-slate-500">
                        <tr>
                          <th className="px-2.5 py-1.5 text-left font-medium">Project / scope</th>
                          <th className="px-2.5 py-1.5 text-right font-medium">Quantity</th>
                          <th className="px-2.5 py-1.5 text-right font-medium">Acquisition value</th>
                          <th className="px-2.5 py-1.5 text-right font-medium">Not yet expensed</th>
                          {canTransfer && <th className="px-2.5 py-1.5" />}
                        </tr>
                      </thead>
                      <tbody>
                        {item.scopes.map((s) => (
                          <tr key={`${s.scopeKind}-${s.projectId ?? ""}`} className="border-t">
                            <td className="px-2.5 py-1.5 font-medium">{s.scope}</td>
                            <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtQty(s.quantity)}</td>
                            <td className="px-2.5 py-1.5 text-right tabular-nums">{gh(s.acquisitionValue)}</td>
                            <td className="px-2.5 py-1.5 text-right tabular-nums">{gh(s.deferredValue)}</td>
                            {canTransfer && (
                              <td className="px-2.5 py-1.5 text-right">
                                {s.quantity > 0 && (
                                  <Button size="sm" variant="ghost" className="h-7 text-blue-700"
                                          onClick={() => setTransfer({ productId: item.productId,
                                            from: s.scopeKind === "Project" ? `p:${s.projectId}` : s.scopeKind === "General" ? "general" : "unassigned" })}>
                                    <ArrowRightLeft className="mr-1 h-3.5 w-3.5" /> Transfer
                                  </Button>
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {Math.abs(item.notOnLayers) > 0.0005 && (
                    <p className="mt-1 text-xs text-slate-500">
                      {fmtQty(item.notOnLayers)} {item.unit} of recorded stock has no cost record (stock sold before it was bought,
                      or history before costing) and belongs to no project.
                    </p>
                  )}
                </section>

                {flows && flows.length > 0 && (
                  <section>
                    <SectionLabel>Stock flow by project ({item.unit})</SectionLabel>
                    <div className="overflow-x-auto rounded-md border bg-white">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-50 text-[11px] text-slate-500">
                          <tr>
                            <th className="px-2.5 py-1.5 text-left font-medium">Project / scope</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Acquired</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Transferred in</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Transferred out</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Sold</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Used</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Lost / adjusted</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Returned to supplier</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Holds now</th>
                          </tr>
                        </thead>
                        <tbody>
                          {flows.map((f) => (
                            <tr key={`${f.scopeKind}-${f.projectId ?? ""}`} className="border-t">
                              <td className="px-2.5 py-1.5 font-medium">{f.scope}</td>
                              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtQty(f.acquired)}</td>
                              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtQty(f.transferredIn)}</td>
                              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtQty(f.transferredOut)}</td>
                              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtQty(f.sold)}</td>
                              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtQty(f.used)}</td>
                              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtQty(f.lost)}</td>
                              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtQty(f.returnedToSupplier)}</td>
                              <td className="px-2.5 py-1.5 text-right font-semibold tabular-nums">{fmtQty(f.held)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">Sold and used are net of returns. Acquired + transferred in = transferred out + sold + used + lost + returned + holds now.</p>
                  </section>
                )}

                <section>
                  <SectionLabel>Stock sources</SectionLabel>
                  <div className="space-y-1.5">
                    {(item.layers ?? []).map((l) => {
                      const correctable = canEdit && !l.transferId && (l.scopeKind === "Unassigned" || (l.untouched && l.referenceType !== "Purchase"))
                      return (
                        <div key={l.layerId} className="rounded-md border bg-white px-2.5 py-2 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-medium text-slate-800">{l.source}</span>{" "}
                              <Badge variant="outline" className={cn("ml-1 h-5 px-1.5 text-[10px]", TONE[l.scopeKind])}>{l.scope}</Badge>
                            </div>
                            {correctable && fix?.layerId !== l.layerId && (
                              <Button size="sm" variant="outline" onClick={() => { setFix(l); setTo(""); setReason(""); setError(null) }}>
                                <PencilLine className="mr-1 h-3.5 w-3.5" /> {l.scopeKind === "Unassigned" ? "Assign" : "Correct scope"}
                              </Button>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-600">
                            {fmtQty(l.remaining)} of {fmtQty(l.original)} {item.unit} left @ {gh(l.unitCost)}
                            {l.originalScope !== l.scope && <> · originally {l.originalScope}</>}
                            {l.transferId && (
                              <> · transferred from {l.transferredFrom}{" "}
                                <button type="button" className="text-blue-600 hover:underline" onClick={() => setTransferId(l.transferId!)}>
                                  {l.transferReference}
                                </button>
                              </>
                            )}
                          </div>
                          {fix?.layerId === l.layerId && (
                            <div className="mt-2 space-y-2 rounded-md border border-blue-200 bg-blue-50/40 p-2">
                              <ScopeFields removal={false} value={to} onChange={setTo} split={false} onSplitChange={() => {}}
                                           splitRows={[]} onSplitRowsChange={() => {}} allowSplit={false} quantity={l.remaining} unit={item.unit} />
                              <Input placeholder="Reason (required)" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
                              <p className="text-xs text-slate-500">
                                A recording correction for the {fmtQty(l.remaining)} {item.unit} left; stock already used keeps the scope it was used under.
                                Moving stock a project rightly held to another project is a transfer.
                              </p>
                              <div className="flex justify-end gap-2">
                                <Button size="sm" variant="ghost" onClick={() => setFix(null)} disabled={busy}>Cancel</Button>
                                <Button size="sm" onClick={saveFix} disabled={busy}>
                                  {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}Save correction
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </section>
              </>
            )}
          </CardContent>
        </Card>
      </div>
      <TransferStockDialog open={transfer != null} onOpenChange={(o) => { if (!o) setTransfer(null) }} products={products}
                           prefill={transfer} onPosted={refresh} />
      <TransferDetailsDialog transferId={transferId} canReverse={canReverse} onClose={() => setTransferId(null)} onReversed={refresh} />
    </div>
  )
}
