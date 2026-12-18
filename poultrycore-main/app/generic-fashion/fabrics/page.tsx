"use client"

// Fashion -> Fabrics (migration 693): every cloth on the shelf with the yards left, its price per
// yard and the other ways it is sold (piece, half piece, strip). Add or change one here; buying
// more is a normal purchase. Trims and accessories (zips, buttons, lining) are ordinary stock
// items on the Products page.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { AlertTriangle, Loader2, Plus, Search, ShoppingCart } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, FashionShell } from "@/components/generic/fashion/fashion-shell"
import { FabricDialog } from "@/components/generic/fashion/fabric-dialog"
import { getFashionCatalog, type Fabric, type FashionCatalog } from "@/lib/api/generic-fashion"
import { qty } from "@/lib/generic/fashion"
import { fmtMoney } from "@/lib/currency"
import { cn } from "@/lib/utils"

export default function FashionFabricsPage() {
  const { toast } = useToast()
  const [cat, setCat] = useState<FashionCatalog | null>(null)
  const [find, setFind] = useState("")
  const [dialog, setDialog] = useState<{ fabric: Fabric | null } | null>(null)

  const load = useCallback(() => {
    getFashionCatalog().then(setCat).catch((e) => { setCat({ fabrics: [], trims: [], styles: [] }); toast({ title: "Could not load the fabrics", description: e?.message, variant: "destructive" }) })
  }, [toast])
  useEffect(() => { load() }, [load])

  const shown = useMemo(() => {
    const t = find.trim().toLowerCase()
    return (cat?.fabrics ?? []).filter((f) => !t || [f.name, f.kind, f.colour].some((x) => (x ?? "").toLowerCase().includes(t)))
  }, [cat, find])

  const low = shown.filter((f) => f.minYards > 0 && f.yardsInStock <= f.minYards).length
  const value = shown.reduce((s, f) => s + f.yardsInStock * f.costPerYard, 0)

  return (
    <FashionShell title="Fabrics" subtitle="Cloth on the shelf, sold by the yard or by the piece."
      actions={<>
        <Link href="/generic-inventory?tab=purchases"><Button variant="outline"><ShoppingCart className="h-4 w-4" /> Buy more</Button></Link>
        <Button id="fab-add" className="bg-violet-600 hover:bg-violet-700" onClick={() => setDialog({ fabric: null })}><Plus className="h-4 w-4" /> Add a fabric</Button>
      </>}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="pl-8" placeholder="Find a fabric…" value={find} onChange={(e) => setFind(e.target.value)} />
        </div>
        <span className="text-sm text-slate-500">{shown.length} fabrics · worth {fmtMoney(value)} at cost</span>
        {low > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800"><AlertTriangle className="h-3 w-3" /> {low} running low</span>}
      </div>

      {cat === null ? (
        <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : shown.length === 0 ? (
        <Card><p className="text-sm text-slate-500">No fabrics yet. Add your Kente, lace, Ankara… with the yards you have and the price per yard.</p></Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((f) => {
            const isLow = f.minYards > 0 && f.yardsInStock <= f.minYards
            return (
              <button key={f.productId} onClick={() => setDialog({ fabric: f })}
                className="rounded-lg border bg-white p-3 text-left hover:border-violet-300 hover:shadow-sm">
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-slate-900 truncate">{f.name}</div>
                    <div className="text-xs text-slate-500">{f.kind}{f.colour ? ` · ${f.colour}` : ""}{f.widthInches ? ` · ${f.widthInches}" wide` : ""}</div>
                  </div>
                  <div className={cn("text-right", isLow ? "text-amber-700" : "text-slate-900")}>
                    <div className="text-lg font-semibold tabular-nums">{qty(f.yardsInStock)}</div>
                    <div className="text-[11px]">yards left</div>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-1 text-xs">
                  <span className="rounded bg-violet-50 px-1.5 py-0.5 text-violet-800">Yard {fmtMoney(f.pricePerYard)}</span>
                  {f.units.map((u) => <span key={u.unit} className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">{u.unit} ({qty(u.yards)} yd) {fmtMoney(u.price)}</span>)}
                </div>
              </button>
            )
          })}
        </div>
      )}

      <p className="text-xs text-slate-500">
        Zips, buttons, lining and thread are ordinary stock items: add them on <Link className="text-violet-700 underline" href="/generic-products">Products</Link>.
        Sewing prices (Kaba &amp; Slit, Kaftan, Suit…) are services on the same page.
      </p>

      <FabricDialog open={!!dialog} fabric={dialog?.fabric ?? null} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); load() }} />
    </FashionShell>
  )
}
