"use client"

// Clothing -> Styles & sizes (migration 528).
// Every style with its size x colour grid: stock and price of each cell, low / out of stock
// in colour. New style / Edit open the grid builder (components/generic/clothing/style-dialog).
// The shop settings (new / second-hand / both, selling below cost, slow-stock days) live here.

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ClothingAddGuide } from "@/components/generic/clothing/add-guide"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Loader2, Pencil, Plus, Search, Settings, Shirt, Trash2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { usePermissions } from "@/hooks/use-permissions"
import { ClothingShell } from "@/components/generic/clothing/clothing-shell"
import { StyleDialog } from "@/components/generic/clothing/style-dialog"
import { getProductCategories, type GenericProductCategory } from "@/lib/api/generic"
import {
  deleteClothingStyle, getClothingSettings, getClothingStyles, saveClothingSettings,
  type ClothingSettings, type ClothingStyle,
} from "@/lib/api/generic-clothing"
import { DEMOGRAPHICS, DEPARTMENTS, GRADES, STOCK_MODES, labelOf } from "@/lib/generic/clothing"

export default function ClothingStylesPage() {
  return <Suspense fallback={null}><ClothingStyles /></Suspense>
}

function ClothingStyles() {
  const { toast } = useToast()
  const fmt = useFmt()
  const params = useSearchParams()
  const router = useRouter()
  // Setup writes are owner/admin only on the API (SetupAdminOnly); staff see the grid only.
  const canSetup = usePermissions().isAdmin
  const [loading, setLoading] = useState(true)
  const [styles, setStyles] = useState<ClothingStyle[]>([])
  const [categories, setCategories] = useState<GenericProductCategory[]>([])
  const [settings, setSettings] = useState<ClothingSettings>({ stockMode: "Both", allowBelowCost: false, slowDays: 60, saved: false })
  const [search, setSearch] = useState("")
  const [dep, setDep] = useState("all")
  const [editing, setEditing] = useState<ClothingStyle | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<ClothingStyle | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [draft, setDraft] = useState(settings)
  const [savingSettings, setSavingSettings] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [st, cs, se] = await Promise.all([
        getClothingStyles(), getProductCategories().catch(() => [] as GenericProductCategory[]), getClothingSettings(),
      ])
      setStyles(st); setCategories(cs); setSettings(se)
    } catch (e: any) {
      toast({ title: "Could not load styles", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }, [toast])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (params.get("new") === "1") { setEditing(null); setDialogOpen(true) }
  }, [params])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return styles.filter((s) =>
      (dep === "all" || s.department === dep) &&
      (!q || [s.styleName, s.subtype, s.brand, ...s.variants.map((v) => v.barcode)].some((x) => (x ?? "").toLowerCase().includes(q))))
  }, [styles, search, dep])

  const summary = useMemo(() => {
    const vs = styles.flatMap((s) => s.variants)
    return {
      styles: styles.length,
      items: vs.length,
      pieces: vs.reduce((n, v) => n + Math.max(v.currentStock ?? 0, 0), 0),
      value: vs.reduce((n, v) => n + Math.max(v.currentStock ?? 0, 0) * (v.costPrice ?? 0), 0),
      out: vs.filter((v) => (v.currentStock ?? 0) <= 0).length,
    }
  }, [styles])

  const saveSettings = async () => {
    setSavingSettings(true)
    try {
      await saveClothingSettings({ stockMode: draft.stockMode, allowBelowCost: draft.allowBelowCost, slowDays: draft.slowDays })
      setSettings({ ...draft, saved: true }); setSettingsOpen(false)
      toast({ title: "Shop settings saved" })
    } catch (e: any) {
      toast({ title: "Could not save settings", description: e?.message, variant: "destructive" })
    } finally { setSavingSettings(false) }
  }

  const doDelete = async () => {
    if (deleteTarget) await deleteClothingStyle(deleteTarget.genericClothingStyleId)
  }

  return (
    <ClothingShell title="Styles & sizes" wide
      subtitle="Each style in its sizes and colours: what is in stock and the price of each"
      actions={canSetup ? (
        <>
          <Button variant="outline" onClick={() => { setDraft(settings); setSettingsOpen(true) }}><Settings className="h-4 w-4 mr-1" /> Shop settings</Button>
          <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={() => { setEditing(null); setDialogOpen(true) }}><Plus className="h-4 w-4 mr-1" /> New style</Button>
        </>
      ) : undefined}>

      {!settings.saved && canSetup && (
        <div className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-800">
          First, say what you sell: <button className="underline font-medium" onClick={() => { setDraft(settings); setSettingsOpen(true) }}>Shop settings</button>{" "}
          (new stock, second-hand bales, or both).
        </div>
      )}

      {canSetup && (
        <ClothingAddGuide onNewStyle={() => { setEditing(null); setDialogOpen(true) }}
          onNewItem={() => router.push("/generic-products?new=item")} />
      )}

      {!loading && styles.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Summary label="Styles" value={String(summary.styles)} />
          <Summary label="Size / colour items" value={String(summary.items)} />
          <Summary label="Pieces in stock" value={String(summary.pieces)} sub={`worth ${fmt(summary.value)} at cost`} />
          <Summary label="Sold out" value={String(summary.out)} tone={summary.out > 0 ? "bad" : undefined} sub="size / colour items" />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-56">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="pl-8" placeholder="Search style, type, brand or barcode…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={dep} onValueChange={setDep}>
          <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All departments</SelectItem>
            {DEPARTMENTS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
      ) : visible.length === 0 ? (
        <Card className="py-0"><CardContent className="py-12 text-center text-sm text-slate-500">
          <Shirt className="mx-auto mb-2 h-8 w-8 text-slate-300" />
          {styles.length === 0
            ? <>No styles yet. Create one with <strong>New style</strong>: pick the sizes and colours and set the prices in one grid.</>
            : "No style matches the search."}
          <div className="mt-2 text-xs">Single items and bales are added in <Link className="text-indigo-700 underline" href="/generic-products">Products &amp; Services</Link>.</div>
        </CardContent></Card>
      ) : (
        <div className="space-y-3">
          {visible.map((s) => <StyleCard key={s.genericClothingStyleId} s={s} fmt={fmt} canSetup={canSetup}
            onEdit={() => { setEditing(s); setDialogOpen(true) }} onDelete={() => setDeleteTarget(s)} />)}
        </div>
      )}

      <StyleDialog open={dialogOpen} onOpenChange={setDialogOpen} style={editing} stockMode={settings.stockMode}
        categories={categories} onSaved={load} />

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Shop settings</DialogTitle>
            <DialogDescription>How this clothing and shoe shop works.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div><Label className="text-xs">What you sell</Label>
              <Select value={draft.stockMode} onValueChange={(v) => setDraft((d) => ({ ...d, stockMode: v as ClothingSettings["stockMode"] }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{STOCK_MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
              <p className="mt-1 text-xs text-slate-500">{STOCK_MODES.find((m) => m.value === draft.stockMode)?.hint}</p></div>
            <div className="flex items-center justify-between gap-3">
              <div><Label className="text-sm">Allow selling below cost</Label>
                <p className="text-xs text-slate-500">When off, the till stops a price below the item's cost (an item's own lowest price always applies).</p></div>
              <Switch checked={draft.allowBelowCost} onCheckedChange={(v) => setDraft((d) => ({ ...d, allowBelowCost: v }))} />
            </div>
            <div><Label className="text-xs">Slow stock after (days without a sale)</Label>
              <NumberInput min="7" max="730" step="1" value={draft.slowDays} onChange={(e) => setDraft((d) => ({ ...d, slowDays: Number(e.target.value) || 60 }))} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>Cancel</Button>
            <Button onClick={saveSettings} disabled={savingSettings}>{savingSettings && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}
        title={`Remove the style “${deleteTarget?.styleName ?? ""}”?`}
        description="Only the grouping goes. Its size and colour items stay in Products & Services with their stock and sales history."
        confirmLabel="Remove style"
        successTitle="Style removed"
        successDescription="Its items stay in Products & Services with their stock and history."
        errorTitle="Could not remove the style"
        onConfirm={doDelete}
        onSuccess={() => { setDeleteTarget(null); load() }}
      />
    </ClothingShell>
  )
}


const NO_COLOUR = "\u0000"

function StyleCard({ s, fmt, canSetup, onEdit, onDelete }: {
  s: ClothingStyle; fmt: (n: number) => string; canSetup: boolean; onEdit: () => void; onDelete: () => void
}) {
  // Sizes in the order they were created (the scale's order); colours likewise.
  const sizes: string[] = []
  const colours: string[] = []
  for (const v of s.variants) {
    const z = v.size ?? "One size"
    if (!sizes.includes(z)) sizes.push(z)
    const c = v.colour ?? NO_COLOUR
    if (!colours.includes(c)) colours.push(c)
  }
  const at = (z: string, c: string) => s.variants.find((v) => (v.size ?? "One size") === z && (v.colour ?? NO_COLOUR) === c)
  const total = s.variants.reduce((n, v) => n + Math.max(v.currentStock ?? 0, 0), 0)
  const value = s.variants.reduce((n, v) => n + Math.max(v.currentStock ?? 0, 0) * (v.costPrice ?? 0), 0)
  const prices = s.variants.map((v) => v.sellingPrice)
  const lo = prices.length ? Math.min(...prices) : 0
  const hi = prices.length ? Math.max(...prices) : 0
  const out = s.variants.filter((v) => (v.currentStock ?? 0) <= 0).length
  const low = s.variants.filter((v) => (v.currentStock ?? 0) > 0 && (v.currentStock ?? 0) <= (v.minimumStockAlert ?? 0)).length
  const oneColour = colours.length === 1 && colours[0] === NO_COLOUR

  return (
    <Card className="gap-0 overflow-hidden py-0">
      {/* Header: what the style is */}
      <div className="flex flex-wrap items-center gap-3 border-b bg-slate-50/60 px-4 py-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-indigo-100 text-indigo-700"><Shirt className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-semibold text-slate-900">
            {s.styleName}{s.brand ? <span className="font-normal text-slate-500"> · {s.brand}</span> : null}
          </div>
          <div className="mt-1 flex flex-wrap gap-1 text-[11px]">
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">{labelOf(DEPARTMENTS, s.department)}</span>
            {s.subtype && <span className="rounded-full bg-white px-2 py-0.5 text-slate-700 ring-1 ring-slate-200">{s.subtype}</span>}
            {s.demographic && <span className="rounded-full bg-white px-2 py-0.5 text-slate-700 ring-1 ring-slate-200">{labelOf(DEMOGRAPHICS, s.demographic)}</span>}
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800 ring-1 ring-amber-200">{labelOf(GRADES, s.grade)}</span>
          </div>
        </div>
        {canSetup && (
          <div className="flex gap-1.5">
            <Button variant="outline" size="sm" onClick={onEdit}><Pencil className="h-3.5 w-3.5 mr-1" /> Edit sizes &amp; prices</Button>
            <Button variant="ghost" size="sm" onClick={onDelete} title="Remove the style"><Trash2 className="h-4 w-4 text-red-500" /></Button>
          </div>
        )}
      </div>

      {/* Figures */}
      <div className="grid grid-cols-2 divide-x border-b text-center sm:grid-cols-4">
        <Fig label="In stock" value={String(total)} />
        <Fig label={lo === hi ? "Price" : "Prices"} value={lo === hi ? fmt(lo) : `${fmt(lo)} – ${fmt(hi)}`} />
        <Fig label="Sizes × colours" value={`${sizes.length} × ${oneColour ? 1 : colours.length}`} />
        <Fig label="Stock value (cost)" value={fmt(value)} />
      </div>

      {/* One row per colour, one tile per size */}
      <div className="space-y-3 px-4 py-3">
        {colours.map((c) => (
          <div key={c} className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3">
            <div className="w-28 shrink-0 pt-1 text-xs font-medium text-slate-600">{c === NO_COLOUR ? (oneColour ? "Sizes" : "No colour") : c}</div>
            <div className="flex flex-wrap gap-2">
              {sizes.map((z) => {
                const v = at(z, c)
                if (!v) return null
                const st = v.currentStock ?? 0
                const isLow = st > 0 && st <= (v.minimumStockAlert ?? 0)
                const tone = st <= 0 ? "border-rose-200 bg-rose-50" : isLow ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50/60"
                const num = st <= 0 ? "text-rose-600" : isLow ? "text-amber-700" : "text-emerald-700"
                return (
                  <div key={z} className={`w-[88px] rounded-lg border px-2 py-1.5 text-center ${tone}`}
                    title={`${v.productName}${v.barcode ? ` · barcode ${v.barcode}` : ""}`}>
                    <div className="truncate text-xs font-semibold text-slate-700">{z}</div>
                    <div className={`text-lg font-bold leading-tight ${num}`}>{st}</div>
                    <div className="truncate text-[11px] text-slate-500">{fmt(v.sellingPrice)}</div>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
        {(out > 0 || low > 0) && (
          <div className="flex flex-wrap gap-2 text-xs">
            {out > 0 && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700 ring-1 ring-rose-200">{out} sold out</span>}
            {low > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800 ring-1 ring-amber-200">{low} running low</span>}
          </div>
        )}
      </div>
    </Card>
  )
}

function Summary({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "bad" }) {
  return (
    <div className="rounded-xl border bg-white px-3 py-2.5">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-xl font-bold ${tone === "bad" ? "text-rose-600" : "text-slate-900"}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-500">{sub}</div>}
    </div>
  )
}

function Fig({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className="truncate text-sm font-semibold text-slate-900">{value}</div>
    </div>
  )
}
