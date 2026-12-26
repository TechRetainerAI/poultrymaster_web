"use client"

// 720: link an ordinary expense to the stock it related to (an advert for one
// car, a repair on one batch…). Profitability only: the expense stays a running
// cost on the P&L and the stock cost does not change. To make it part of the
// stock cost instead, use "Move into stock".

import { useEffect, useState } from "react"
import { Link2, Loader2, Search, X } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { formatCurrency } from "@/lib/utils/currency"
import { inventoryCostsApi, type CandidateProduct, type ProductCandidates } from "@/lib/api/generic-inventory-costs"

interface Link { productId: number; product: string; batchId: number | null; unitId: number | null; what: string; share: number }

export function ExpenseStockLinkDialog({ expense, onOpenChange, onSaved }: {
  expense: { expenseId: number; amount: number; description?: string | null } | null
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
}) {
  const { toast } = useToast()
  const [links, setLinks] = useState<Link[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState("")
  const [products, setProducts] = useState<CandidateProduct[]>([])
  const [product, setProduct] = useState<ProductCandidates | null>(null)
  const [pick, setPick] = useState("all")

  useEffect(() => {
    if (!expense) return
    setLinks([]); setProduct(null); setSearch(""); setPick("all"); setLoading(true)
    inventoryCostsApi.expenseLinks(expense.expenseId)
      .then((r) => setLinks(r.map((x) => ({ productId: x.productId, product: x.product, batchId: x.batchId, unitId: x.unitId,
        what: x.identifier ?? (x.batch ? `Batch ${x.batch}` : "all of it"), share: Number(x.share) }))))
      .catch(() => setLinks([]))
      .finally(() => setLoading(false))
  }, [expense])

  useEffect(() => {
    if (!expense || product) return
    const h = setTimeout(() => inventoryCostsApi.products(search.trim() || undefined).then((r) => setProducts(r.products)).catch(() => setProducts([])), 250)
    return () => clearTimeout(h)
  }, [expense, search, product])

  function add() {
    if (!product) return
    const p = product.product
    const [kind, id] = pick.split(":")
    const unit = kind === "u" ? product.units.find((u) => u.unitId === Number(id)) : null
    const batch = kind === "b" ? product.batches.find((b) => b.batchId === Number(id)) : null
    const left = Math.max(0, 100 - links.reduce((a, l) => a + l.share, 0))
    setLinks((l) => [...l, { productId: p.productId, product: p.name, batchId: batch?.batchId ?? null, unitId: unit?.unitId ?? null,
      what: unit ? unit.identifier : batch ? `Batch ${batch.lot}` : "all of it", share: left || 100 }])
    setProduct(null); setPick("all"); setSearch("")
  }

  async function save() {
    if (!expense) return
    setSaving(true)
    try {
      await inventoryCostsApi.setExpenseLinks(expense.expenseId, links.map((l) => ({ productId: l.productId, batchId: l.batchId, unitId: l.unitId, share: l.share })))
      toast({ title: links.length ? "Expense linked to stock" : "Links removed", description: "The P&L and the stock cost are unchanged." })
      onSaved?.(); onOpenChange(false)
    } catch (e) {
      toast({ title: "Not saved", description: e instanceof Error ? e.message : String(e), variant: "destructive" })
    } finally { setSaving(false) }
  }

  const total = links.reduce((a, l) => a + l.share, 0)
  return (
    <Dialog open={expense != null} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Link2 className="h-5 w-5" /> Link to stock</DialogTitle>
          <DialogDescription>
            Say which item, batch or product this expense was for{expense?.description ? ` (${expense.description})` : ""}. It stays a running cost;
            it only shows on that stock&apos;s details so you can see what it really cost you. To add it to the stock cost instead, use Move into stock.
          </DialogDescription>
        </DialogHeader>
        {loading ? <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin" /></div> : (
          <div className="space-y-4">
            {links.length > 0 && (
              <ul className="space-y-2">
                {links.map((l, i) => (
                  <li key={i} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{l.product} · {l.what}</span>
                    <NumberInput className="h-8 w-20" min={1} max={100} value={l.share} onChange={(e) => setLinks((ls) => ls.map((x, j) => j === i ? { ...x, share: Number(e.target.value) || 0 } : x))} />
                    <span className="text-xs text-muted-foreground">% = {formatCurrency((expense?.amount ?? 0) * l.share / 100)}</span>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setLinks((ls) => ls.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
                  </li>
                ))}
                {total > 100 && <li className="text-xs text-amber-700">The shares add up to {total}%. They can be at most 100%.</li>}
              </ul>
            )}
            {!product ? (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the item…" />
                </div>
                <div className="max-h-48 overflow-y-auto rounded-md border divide-y">
                  {products.map((p) => (
                    <button key={p.productId} type="button" className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-muted/60"
                      onClick={() => inventoryCostsApi.productCandidates(p.productId).then(setProduct).catch(() => {})}>
                      <span className="font-medium">{p.name}</span><span className="text-xs text-muted-foreground">{p.tracking}</span>
                    </button>
                  ))}
                  {products.length === 0 && <div className="p-3 text-sm text-muted-foreground">No stock found.</div>}
                </div>
              </div>
            ) : (
              <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                <div>
                  <Label className="text-xs">{product.product.name}: which part?</Label>
                  <Select value={pick} onValueChange={setPick}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All of this item</SelectItem>
                      {product.batches.map((b) => <SelectItem key={`b${b.batchId}`} value={`b:${b.batchId}`}>Batch {b.lot}</SelectItem>)}
                      {product.units.map((u) => <SelectItem key={`u${u.unitId}`} value={`u:${u.unitId}`}>{u.identifier}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <Button variant="outline" onClick={() => setProduct(null)}>Back</Button>
                <Button onClick={add}>Add</Button>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || loading || total > 100}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
