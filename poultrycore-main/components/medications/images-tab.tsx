"use client"

// Medication Images tab on /poultry-medications: every medicine with its
// pictures (up to 3, the first is the main one). Click a picture to see it
// full size; "Add images" / "Edit" opens the product details dialog, where
// pictures are added, removed or reordered.

import { useEffect, useMemo, useState } from "react"
import { ImageIcon, Loader2, Pencil, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { listMedicineImages, MAX_MEDICINE_IMAGES, type MedicineStockRow } from "@/lib/api/medications"
import { Empty, Panel } from "./bits"
import { ImageViewer } from "./medicine-images"
import { ProductDetailsDialog } from "./product-details-dialog"

export function ImagesTab({ stock, canEdit, onChanged }: { stock: MedicineStockRow[]; canEdit: boolean; onChanged: () => void }) {
  const [images, setImages] = useState<Map<number, string[]>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [show, setShow] = useState<"all" | "with" | "without">("all")
  const [viewer, setViewer] = useState<{ item: MedicineStockRow; index: number } | null>(null)
  const [editing, setEditing] = useState<MedicineStockRow | null>(null)

  useEffect(() => {
    setLoading(true); setError(null)
    listMedicineImages()
      .then((rows) => {
        const m = new Map<number, string[]>()
        for (const r of [...rows].sort((a, b) => a.sortorder - b.sortorder)) m.set(r.itemid, [...(m.get(r.itemid) ?? []), r.imageurl])
        setImages(m)
      })
      .catch((e) => setError(e?.message ?? "Could not load the pictures."))
      .finally(() => setLoading(false))
  }, [stock])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return stock
      .filter((s) => !q || s.itemname.toLowerCase().includes(q) || (s.manufacturer ?? "").toLowerCase().includes(q))
      .filter((s) => show === "all" || (show === "with") === (images.get(s.itemid)?.length ?? 0) > 0)
  }, [stock, search, show, images])
  const withCount = stock.filter((s) => (images.get(s.itemid)?.length ?? 0) > 0).length

  return (
    <Panel title="Medication images" right={<span className="text-xs text-slate-500">{withCount} of {stock.length} medicines have pictures</span>}>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2">
        <div className="relative">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search medicine or manufacturer…" className="h-9 w-64 pl-8" />
        </div>
        <Select value={show} onValueChange={(v) => setShow(v as typeof show)}>
          <SelectTrigger className="h-9 w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All medicines</SelectItem>
            <SelectItem value="with">With pictures</SelectItem>
            <SelectItem value="without">Without pictures</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
        : error ? <p className="px-4 py-6 text-sm text-rose-700">{error}</p>
        : shown.length === 0 ? <Empty title={stock.length ? "No medicines match" : "No medicines yet"} />
        : (
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {shown.map((s) => {
              const imgs = images.get(s.itemid) ?? []
              return (
                <div key={s.itemid} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900">{s.itemname}</div>
                      <div className="truncate text-xs text-slate-500">{[s.category, s.strength, s.productform, s.manufacturer].filter(Boolean).join(" · ")}</div>
                    </div>
                    <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2" onClick={() => setEditing(s)}
                      title={canEdit ? "Add, remove or reorder pictures" : "View details"}>
                      <Pencil className="mr-1 h-3.5 w-3.5" />{canEdit ? (imgs.length ? "Edit" : "Add images") : "Details"}
                    </Button>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {Array.from({ length: MAX_MEDICINE_IMAGES }).map((_, i) => imgs[i] ? (
                      <button key={i} type="button" onClick={() => setViewer({ item: s, index: i })} className="relative block" aria-label={`View picture ${i + 1} of ${s.itemname}`}>
                        <img src={imgs[i]} alt={`${s.itemname} picture ${i + 1}`} className="aspect-square w-full rounded-lg border object-cover hover:opacity-90" />
                        {i === 0 && <span className="absolute bottom-1 left-1 rounded bg-violet-600 px-1.5 text-[10px] font-medium text-white">Main</span>}
                      </button>
                    ) : (
                      <div key={i} className="flex aspect-square w-full items-center justify-center rounded-lg border-2 border-dashed border-slate-200 text-slate-300">
                        <ImageIcon className="h-6 w-6" />
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )}

      <ImageViewer images={viewer ? images.get(viewer.item.itemid) ?? [] : []} index={viewer?.index ?? null}
        onIndex={(i) => setViewer(i == null || !viewer ? null : { item: viewer.item, index: i })} title={viewer?.item.itemname} />
      <ProductDetailsDialog product={editing} canEdit={canEdit} onClose={() => setEditing(null)} onSaved={onChanged} />
    </Panel>
  )
}
