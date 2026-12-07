"use client"

// Clothing -> Bales (bills) (migration 528).
// A bale is bought whole on a normal purchase (an item with "This is a bale" switched on,
// counted in bales). Here the owner OPENS it: sorts it into pieces by type, size and grade,
// counts the rejects, and the bale's cost is shared over the pieces. Each opened bale then
// shows how much of its cost the sold pieces have brought back.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { ChevronDown, ChevronUp, Loader2, PackageOpen, Plus, Trash2, Undo2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { ClothingShell } from "@/components/generic/clothing/clothing-shell"
import {
  getBales, getClothingItems, getClothingStyles, openBale, reverseBale,
  type Bale, type BaleAllocation, type ClothingDepartment, type ClothingGrade, type ClothingItem, type ClothingStyle,
  type WaitingBale,
} from "@/lib/api/generic-clothing"
import { ALLOCATIONS, DEPARTMENTS, GRADES, baleOutlook, labelOf, shareBaleCost, subtypesFor } from "@/lib/generic/clothing"

import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
type PieceLine = { key: number; productId: string; quantity: string; sellingPrice: string }

const today = () => companyToday()

export default function ClothingBalesPage() {
  const { toast } = useToast()
  const fmt = useFmt()
  const [loading, setLoading] = useState(true)
  const [bales, setBales] = useState<Bale[]>([])
  const [waiting, setWaiting] = useState<WaitingBale[]>([])
  const [items, setItems] = useState<ClothingItem[]>([])
  const [styles, setStyles] = useState<ClothingStyle[]>([])
  const [expanded, setExpanded] = useState<number | null>(null)
  const [showReversed, setShowReversed] = useState(false)
  const [reverseTarget, setReverseTarget] = useState<Bale | null>(null)
  const [openFor, setOpenFor] = useState<WaitingBale | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [b, it, st] = await Promise.all([getBales(), getClothingItems(), getClothingStyles().catch(() => [] as ClothingStyle[])])
      setBales(b?.bales ?? []); setWaiting(b?.waiting ?? []); setItems(it); setStyles(st)
    } catch (e: any) {
      toast({ title: "Could not load bales", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  const shown = bales.filter((b) => showReversed || b.status === "Opened")
  const totals = useMemo(() => {
    const live = bales.filter((b) => b.status === "Opened")
    return {
      cost: live.reduce((s, b) => s + b.baleCost, 0),
      recovered: live.reduce((s, b) => s + b.recovered, 0),
      left: live.reduce((s, b) => s + b.leftValue, 0),
    }
  }, [bales])

  return (
    <ClothingShell title="Bales (bills)" wide
      subtitle="Open a bale, sort it into pieces by size and grade, and see what each bale brings back">
      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
      ) : (
        <>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><PackageOpen className="h-4 w-4 text-indigo-600" /> Waiting to be opened</CardTitle></CardHeader>
            <CardContent className="p-3 pt-0">
              {waiting.length === 0 ? (
                <div className="space-y-1 text-sm text-slate-600">
                  <p>No unopened bale in stock.</p>
                  <ol className="list-decimal pl-5 text-xs text-slate-500 space-y-0.5">
                    <li>In <Link className="text-indigo-700 underline" href="/generic-products">Products &amp; Services</Link>, add the bale as an item (e.g. “Mixed T-shirt bale”) and switch on <strong>This is a bale</strong>.</li>
                    <li>Buy it on a purchase in <Link className="text-indigo-700 underline" href="/generic-purchases/new">Inventory &amp; Purchases</Link> (quantity in bales, price per bale) and approve it.</li>
                    <li>Come back here and press <strong>Open a bale</strong>.</li>
                  </ol>
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {waiting.map((w) => (
                    <div key={w.genericProductId} className="rounded-md border p-2.5">
                      <div className="font-medium">{w.productName}</div>
                      <div className="text-xs text-slate-500">
                        {w.currentStock} {w.baseUnit}{w.currentStock === 1 ? "" : "s"} in stock
                        {(w.lastUnitCost ?? w.costPrice) > 0 && <> · last cost {fmt(w.lastUnitCost ?? w.costPrice)}</>}
                        {w.grade && w.grade !== "Ungraded" && <> · {labelOf(GRADES, w.grade)}</>}
                      </div>
                      <Button size="sm" className="mt-2 bg-indigo-600 hover:bg-indigo-700" onClick={() => setOpenFor(w)}>
                        <PackageOpen className="h-4 w-4 mr-1" /> Open a bale
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-2 sm:grid-cols-3">
            <Stat label="Cost of opened bales" value={fmt(totals.cost)} />
            <Stat label="Brought back so far (est.)" value={fmt(totals.recovered)} tone={totals.recovered >= totals.cost ? "good" : undefined} />
            <Stat label="Pieces left, at selling price" value={fmt(totals.left)} />
          </div>

          <Card>
            <CardHeader className="pb-2 flex-row items-center justify-between">
              <CardTitle className="text-base">Opened bales</CardTitle>
              <label className="flex items-center gap-2 text-xs text-slate-500">
                <input type="checkbox" checked={showReversed} onChange={(e) => setShowReversed(e.target.checked)} /> Show reversed
              </label>
            </CardHeader>
            <CardContent className="p-3 pt-0 space-y-2">
              {shown.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">No bale opened yet.</p>
              ) : shown.map((b) => {
                const pct = b.baleCost > 0 ? Math.min(100, Math.round((b.recovered / b.baleCost) * 100)) : 0
                const open = expanded === b.genericClothingBaleId
                const rejectPct = b.piecesGood + b.piecesReject > 0 ? Math.round((b.piecesReject / (b.piecesGood + b.piecesReject)) * 100) : 0
                return (
                  <div key={b.genericClothingBaleId} className={`rounded-md border p-2.5 ${b.status === "Reversed" ? "opacity-60" : ""}`}>
                    <div className="flex flex-wrap items-start gap-2">
                      <button className="flex-1 min-w-0 text-left" onClick={() => setExpanded(open ? null : b.genericClothingBaleId)}>
                        <div className="flex items-center gap-1.5 font-medium">
                          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                          {b.baleCode} · {b.baleProductName}
                          {b.status === "Reversed" && <span className="rounded bg-slate-200 px-1.5 text-[11px]">Reversed</span>}
                        </div>
                        <div className="text-xs text-slate-500">
                          Opened {fmtBusinessDate(b.openedDate)} · {labelOf(GRADES, b.grade)}
                          {b.weightKg ? ` · ${b.weightKg} kg` : ""} · {b.piecesGood} good, {b.piecesReject} reject ({rejectPct}%)
                          {b.invoiceNumber ? ` · purchase ${b.invoiceNumber}` : ""}
                        </div>
                      </button>
                      <div className="text-right text-sm">
                        <div>Cost <strong>{fmt(b.baleCost)}</strong></div>
                        <div className={`text-xs ${b.recovered >= b.baleCost ? "text-emerald-700" : "text-slate-500"}`}>
                          back {fmt(b.recovered)} ({pct}%) · {b.piecesLeft} left
                        </div>
                      </div>
                      {b.status === "Opened" && b.piecesGone === 0 && (
                        <Button variant="ghost" size="sm" title="Undo this opening" onClick={() => setReverseTarget(b)}><Undo2 className="h-4 w-4" /></Button>
                      )}
                    </div>
                    <div className="mt-1.5 h-1.5 rounded bg-slate-100"><div className="h-1.5 rounded bg-indigo-500" style={{ width: `${pct}%` }} /></div>
                    {open && (
                      <table className="mt-2 w-full text-xs">
                        <thead className="text-slate-500"><tr>
                          <th className="py-1 text-left">Piece</th><th className="text-left">Grade</th>
                          <th className="text-right">Pieces</th><th className="text-right">Cost each</th><th className="text-right">Price</th>
                          <th className="text-right">Gone</th><th className="text-right">Left</th>
                        </tr></thead>
                        <tbody>
                          {b.pieces.map((p) => (
                            <tr key={p.genericProductId} className="border-t">
                              <td className="py-1">{p.productName}</td>
                              <td>{p.grade ? labelOf(GRADES, p.grade) : "—"}</td>
                              <td className="text-right">{p.quantity}</td>
                              <td className="text-right">{fmt(p.unitCost)}</td>
                              <td className="text-right">{fmt(p.sellingPrice)}</td>
                              <td className="text-right">{p.quantityGone}</td>
                              <td className="text-right">{p.quantityLeft}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {open && b.notes && <p className="mt-1 text-xs text-slate-500">{b.notes}</p>}
                  </div>
                )
              })}
              <p className="text-[11px] text-slate-500">
                “Brought back” is an estimate: pieces that have left stock × the price each item has actually sold for
                (its selling price when it has not sold yet). Pieces written off as damaged also count as gone.
              </p>
            </CardContent>
          </Card>
        </>
      )}

      <OpenBaleDialog bale={openFor} items={items} styles={styles} onClose={() => setOpenFor(null)}
        onOpened={() => { setOpenFor(null); load() }} />

      <ConfirmDeleteDialog
        open={!!reverseTarget}
        onOpenChange={(o) => { if (!o) setReverseTarget(null) }}
        title={`Undo opening bale ${reverseTarget?.baleCode ?? ""}?`}
        description="Its pieces come out of stock and the bale goes back into stock unopened. Only possible while none of its pieces has been sold."
        confirmLabel="Undo opening"
        busyLabel="Undoing…"
        successTitle="Opening undone"
        errorTitle="Could not undo the opening"
        onConfirm={async () => { if (reverseTarget) await reverseBale(reverseTarget.genericClothingBaleId) }}
        onSuccess={() => { setReverseTarget(null); load() }}
      />
    </ClothingShell>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "good" }) {
  return (
    <div className="rounded-lg border bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-lg font-semibold ${tone === "good" ? "text-emerald-700" : "text-slate-900"}`}>{value}</div>
    </div>
  )
}

function OpenBaleDialog({ bale, items, styles, onClose, onOpened }: {
  bale: WaitingBale | null
  items: ClothingItem[]
  styles: ClothingStyle[]
  onClose: () => void
  onOpened: () => void
}) {
  const { toast } = useToast()
  const fmt = useFmt()
  const [saving, setSaving] = useState(false)
  const [code, setCode] = useState("")
  const [cost, setCost] = useState("")
  const [weight, setWeight] = useState("")
  const [grade, setGrade] = useState<ClothingGrade>("Ungraded")
  const [department, setDepartment] = useState<ClothingDepartment | "">("")
  const [subtype, setSubtype] = useState("")
  const [allocation, setAllocation] = useState<BaleAllocation>("BySellingPrice")
  const [date, setDate] = useState(today())
  const [rejects, setRejects] = useState("")
  const [notes, setNotes] = useState("")
  const [lines, setLines] = useState<PieceLine[]>([])
  const [styleToAdd, setStyleToAdd] = useState("")
  const [nextKey, setNextKey] = useState(1)

  useEffect(() => {
    if (!bale) return
    setCode(""); setCost(String(bale.lastUnitCost ?? bale.costPrice ?? "")); setWeight("")
    setGrade(bale.grade ?? "Ungraded"); setDepartment(bale.department ?? ""); setSubtype(bale.subtype ?? "")
    setAllocation("BySellingPrice"); setDate(today()); setRejects(""); setNotes("")
    setLines([{ key: 0, productId: "", quantity: "", sellingPrice: "" }]); setNextKey(1); setStyleToAdd("")
  }, [bale])

  const pieceItems = useMemo(
    () => items.filter((i) => i.isActive && i.canSell && !i.isBale && i.trackInventory && i.genericProductId !== bale?.genericProductId),
    [items, bale])
  const itemOf = (id: string) => pieceItems.find((i) => String(i.genericProductId) === id)
  const priceOf = (l: PieceLine) => l.sellingPrice !== "" ? Number(l.sellingPrice) || 0 : itemOf(l.productId)?.sellingPrice ?? 0

  const valid = lines.filter((l) => l.productId && Number(l.quantity) > 0)
  const costNum = Number(cost) || 0
  const shares = shareBaleCost(costNum, valid.map((l) => ({ quantity: Number(l.quantity), sellingPrice: priceOf(l) })), allocation)
  const outlook = baleOutlook(costNum, valid.map((l) => ({ quantity: Number(l.quantity), sellingPrice: priceOf(l) })))

  const addLine = () => { setLines((ls) => [...ls, { key: nextKey, productId: "", quantity: "", sellingPrice: "" }]); setNextKey((k) => k + 1) }
  const setLine = (key: number, patch: Partial<PieceLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const addStyle = (id: string) => {
    const st = styles.find((s) => String(s.genericClothingStyleId) === id)
    if (!st) return
    const have = new Set(lines.map((l) => l.productId))
    const add = st.variants.filter((v) => v.genericProductId && !have.has(String(v.genericProductId)))
    let k = nextKey
    setLines((ls) => [...ls.filter((l) => l.productId), ...add.map((v) => ({ key: k++, productId: String(v.genericProductId), quantity: "", sellingPrice: "" }))])
    setNextKey(k); setStyleToAdd("")
  }

  const submit = async () => {
    if (!bale) return
    if (valid.length === 0) return toast({ title: "Add the pieces", description: "Pick an item and how many pieces of it came out of the bale.", variant: "destructive" })
    const dup = valid.find((l, i) => valid.findIndex((x) => x.productId === l.productId) !== i)
    if (dup) return toast({ title: "The same item is on two lines", description: itemOf(dup.productId)?.productName, variant: "destructive" })
    if (cost !== "" && (Number.isNaN(Number(cost)) || Number(cost) < 0)) return toast({ title: "The bale cost must be 0 or more", variant: "destructive" })
    setSaving(true)
    try {
      const r = await openBale({
        baleProductId: bale.genericProductId, baleCode: code.trim() || null,
        genericPurchaseId: bale.lastPurchaseId ?? null,
        baleCost: cost === "" ? null : Number(cost), weightKg: weight === "" ? null : Number(weight),
        grade, department: department || null, subtype: subtype.trim() || null, allocation,
        openedDate: date || null, rejects: rejects === "" ? 0 : Number(rejects), notes: notes.trim() || null,
        pieces: valid.map((l) => ({ genericProductId: Number(l.productId), quantity: Number(l.quantity), sellingPrice: l.sellingPrice === "" ? null : Number(l.sellingPrice) })),
      })
      toast({ title: "Bale opened", description: `${outlook.pieces} pieces are now in stock (bale #${r?.genericClothingBaleId}).` })
      onOpened()
    } catch (e: any) {
      toast({ title: "Could not open the bale", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Dialog open={!!bale} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="w-[95vw] sm:max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><PackageOpen className="h-5 w-5 text-indigo-600" /> Open a bale: {bale?.productName}</DialogTitle>
          <DialogDescription>
            One bale comes out of stock and its pieces go in. Count the good pieces by item (type, size, grade);
            torn or stained pieces are rejects. The bale's cost is shared over the good pieces.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-4">
          <div><Label className="text-xs">Bale code</Label><Input value={code} maxLength={40} placeholder="Automatic if empty" onChange={(e) => setCode(e.target.value)} /></div>
          <div><Label className="text-xs">Bale cost *</Label><NumberInput min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} />
            <p className="mt-0.5 text-[11px] text-slate-500">{bale?.lastInvoiceNumber ? `From purchase ${bale.lastInvoiceNumber}` : "What one bale cost you"}</p></div>
          <div><Label className="text-xs">Weight (kg)</Label><NumberInput min="0" step="0.1" value={weight} placeholder="e.g. 55" onChange={(e) => setWeight(e.target.value)} /></div>
          <div><Label className="text-xs">Date opened</Label><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></div>
          <div><Label className="text-xs">Bale grade</Label>
            <Select value={grade} onValueChange={(v) => setGrade(v as ClothingGrade)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{GRADES.filter((g) => g.value !== "New").map((g) => <SelectItem key={g.value} value={g.value}>{g.label}</SelectItem>)}</SelectContent>
            </Select></div>
          <div><Label className="text-xs">Department</Label>
            <Select value={department || "__none"} onValueChange={(v) => { setDepartment(v === "__none" ? "" : v as ClothingDepartment); setSubtype("") }}>
              <SelectTrigger><SelectValue placeholder="Mixed" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">Mixed</SelectItem>
                {DEPARTMENTS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
              </SelectContent>
            </Select></div>
          <div><Label className="text-xs">Type of item</Label>
            <Select value={subtype || "__none"} onValueChange={(v) => setSubtype(v === "__none" ? "" : v)}>
              <SelectTrigger><SelectValue placeholder="Mixed" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">Mixed</SelectItem>
                {subtypesFor(department || null).map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select></div>
          <div><Label className="text-xs">Rejects (pieces)</Label><NumberInput min="0" step="1" value={rejects} placeholder="0" onChange={(e) => setRejects(e.target.value)} /></div>
        </div>

        <div className="rounded-md border">
          <div className="flex flex-wrap items-center gap-2 border-b bg-slate-50 p-2">
            <span className="text-sm font-medium">Good pieces</span>
            <div className="flex-1" />
            {styles.length > 0 && (
              <Select value={styleToAdd} onValueChange={addStyle}>
                <SelectTrigger className="h-8 w-56"><SelectValue placeholder="Add all sizes of a style…" /></SelectTrigger>
                <SelectContent>{styles.map((s) => <SelectItem key={s.genericClothingStyleId} value={String(s.genericClothingStyleId)}>{s.styleName}</SelectItem>)}</SelectContent>
              </Select>
            )}
            <Button size="sm" variant="outline" onClick={addLine}><Plus className="h-3.5 w-3.5 mr-1" /> Line</Button>
          </div>
          {pieceItems.length === 0 ? (
            <p className="p-3 text-sm text-slate-500">
              No items to sort into yet. Add them first, e.g. “T-shirt Grade A - M”, in{" "}
              <Link className="text-indigo-700 underline" href="/generic-products">Products &amp; Services</Link> or{" "}
              <Link className="text-indigo-700 underline" href="/generic-clothing-styles">Styles &amp; sizes</Link>.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500"><tr>
                <th className="p-2 text-left">Item (type / size / grade)</th><th className="p-2 text-right">Pieces</th>
                <th className="p-2 text-right">Selling price</th><th className="p-2 text-right">Cost each</th><th />
              </tr></thead>
              <tbody>
                {lines.map((l) => {
                  const vi = valid.indexOf(l)
                  const it = itemOf(l.productId)
                  return (
                    <tr key={l.key} className="border-t">
                      <td className="p-1.5">
                        <Select value={l.productId} onValueChange={(v) => setLine(l.key, { productId: v })}>
                          <SelectTrigger className="h-8"><SelectValue placeholder="Pick the item" /></SelectTrigger>
                          <SelectContent>
                            {pieceItems.map((i) => (
                              <SelectItem key={i.genericProductId} value={String(i.genericProductId)}>
                                {i.productName}{i.isClothing && i.grade && i.grade !== "New" ? ` · ${labelOf(GRADES, i.grade)}` : ""}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {it && <div className="mt-0.5 text-[11px] text-slate-500">in stock now: {it.currentStock}</div>}
                      </td>
                      <td className="p-1.5"><NumberInput className="h-8 w-20 ml-auto text-right" min="0" step="1" value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} /></td>
                      <td className="p-1.5"><NumberInput className="h-8 w-24 ml-auto text-right" min="0" step="0.01" value={l.sellingPrice}
                        placeholder={it ? String(it.sellingPrice) : ""} onChange={(e) => setLine(l.key, { sellingPrice: e.target.value })} /></td>
                      <td className="p-1.5 text-right text-slate-600">{vi >= 0 ? fmt(shares[vi]) : "—"}</td>
                      <td className="p-1.5"><Button variant="ghost" size="sm" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4 text-red-500" /></Button></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
          <div><Label className="text-xs">Share the bale's cost</Label>
            <Select value={allocation} onValueChange={(v) => setAllocation(v as BaleAllocation)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{ALLOCATIONS.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}</SelectContent>
            </Select>
            <p className="mt-0.5 text-[11px] text-slate-500">{ALLOCATIONS.find((a) => a.value === allocation)?.hint} A blank selling price uses the item's own price.</p></div>
          <div className="rounded-md bg-slate-50 p-2 text-sm">
            <div className="flex justify-between"><span>Good pieces</span><strong>{outlook.pieces}</strong></div>
            <div className="flex justify-between"><span>Average cost per piece</span><span>{fmt(outlook.costPerPiece)}</span></div>
            <div className="flex justify-between"><span>If all sell at these prices</span><span>{fmt(outlook.value)}</span></div>
            <div className={`flex justify-between font-semibold ${outlook.profit < 0 ? "text-rose-600" : "text-emerald-700"}`}><span>Profit on the bale</span><span>{fmt(outlook.profit)}</span></div>
          </div>
        </div>
        <div><Label className="text-xs">Notes</Label><Input value={notes} maxLength={500} placeholder="e.g. Many stains on the whites" onChange={(e) => setNotes(e.target.value)} /></div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving || valid.length === 0} className="bg-indigo-600 hover:bg-indigo-700">
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Open bale · {outlook.pieces} pieces in
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
