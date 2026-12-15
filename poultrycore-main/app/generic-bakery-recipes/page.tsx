"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, BookOpen, Trash2, Pencil, ChevronDown, ChevronUp, Clock, DollarSign } from "lucide-react"
import { BakeryShell } from "@/components/generic/bakery/bakery-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { type BakeryRecipe, type RecipeIngredient, getRecipes, createRecipe, updateRecipe, deleteRecipe, addIngredient, deleteIngredient } from "@/lib/api/generic-bakery"
import { getServices as getGenericServices, createService as createGenericService, getProducts, createGenericProduct, type GenericService, type GenericProduct } from "@/lib/api/generic"

export default function RecipesPage() { return <Suspense fallback={null}><Recipes /></Suspense> }

const CATEGORIES = ["Bread", "Pastry", "Cake", "Pie", "Cookie", "Drink", "Other"]

function Recipes() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [recipes, setRecipes] = useState<BakeryRecipe[]>([])
  const [search, setSearch] = useState("")
  const [filterCat, setFilterCat] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<BakeryRecipe | null>(null)
  const [genericServices, setGenericServices] = useState<GenericService[]>([])
  const [genericProducts, setGenericProducts] = useState<GenericProduct[]>([])
  const [form, setForm] = useState({ recipename: "", category: "Bread", yieldsquantity: "1", yieldsunit: "loaves", prepminutes: "0", bakeminutes: "0", sellingprice: "0", instructions: "" })
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [ingDialogOpen, setIngDialogOpen] = useState(false)
  const [ingRecipeId, setIngRecipeId] = useState<number | null>(null)
  const [ingForm, setIngForm] = useState({ ingredientname: "", quantity: "0", unit: "kg", unitcost: "0", totalcost: "0" })

  const load = useCallback(async () => { setLoading(true); try { const [r, gs, gp] = await Promise.all([getRecipes(), getGenericServices().catch(() => [] as GenericService[]), getProducts().catch(() => [] as GenericProduct[])]); setRecipes(r); setGenericServices(gs); setGenericProducts(gp) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ recipename: "", category: "Bread", yieldsquantity: "1", yieldsunit: "loaves", prepminutes: "0", bakeminutes: "0", sellingprice: "0", instructions: "" }); setDialogOpen(true) }
  const openEdit = (r: BakeryRecipe) => { setEditing(r); setForm({ recipename: r.recipename, category: r.category, yieldsquantity: String(r.yieldsquantity), yieldsunit: r.yieldsunit, prepminutes: String(r.prepminutes), bakeminutes: String(r.bakeminutes), sellingprice: String(r.sellingprice), instructions: r.instructions ?? "" }); setDialogOpen(true) }

  const save = async () => {
    if (!form.recipename.trim()) { toast({ title: "Recipe name required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = { ...form, yieldsquantity: parseInt(form.yieldsquantity) || 1, prepminutes: parseInt(form.prepminutes) || 0, bakeminutes: parseInt(form.bakeminutes) || 0, sellingprice: parseFloat(form.sellingprice) || 0 }
      if (editing) { await updateRecipe(editing.genericbakeryrecipeid, data); const matchGs = genericServices.find((gs) => gs.serviceName.toLowerCase() === editing.recipename.toLowerCase()); if (matchGs) { import("@/lib/api/generic").then(({ updateService }) => updateService(matchGs.genericServiceId, { serviceName: data.recipename, defaultPrice: data.sellingprice, estimatedCost: undefined, description: data.instructions || undefined }).catch(() => {})) }; toast({ title: "Updated" }) }
      else {
        await createRecipe(data)
        await createGenericService({ serviceName: data.recipename, defaultPrice: data.sellingprice, pricingUnit: "Per Item", description: `Bakery: ${data.category}`, isActive: true }).catch(() => {})
        // Also create as a product if not already there
        if (!genericProducts.some((p) => p.productName.toLowerCase() === data.recipename.toLowerCase())) {
          await createGenericProduct({ productName: data.recipename, costPrice: 0, sellingPrice: data.sellingprice, openingStock: 0, minimumStockAlert: 0, trackInventory: false, isActive: true, canSell: true, notes: `Bakery ${data.category} — auto-synced from recipes`, itemType: "Product" } as any).catch(() => {})
        }
        toast({ title: "Recipe created (synced to products & services)" })
      }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }

  const handleDelete = async (r: BakeryRecipe) => { if (!confirm(`Delete "${r.recipename}"?`)) return; try { await deleteRecipe(r.genericbakeryrecipeid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const openAddIng = (recipeId: number) => { setIngRecipeId(recipeId); setIngForm({ ingredientname: "", quantity: "0", unit: "kg", unitcost: "0", totalcost: "0" }); setIngDialogOpen(true) }
  const saveIng = async () => {
    if (!ingRecipeId || !ingForm.ingredientname.trim()) return
    try { await addIngredient(ingRecipeId, { ingredientname: ingForm.ingredientname, quantity: parseFloat(ingForm.quantity) || 0, unit: ingForm.unit, unitcost: parseFloat(ingForm.unitcost) || 0, totalcost: parseFloat(ingForm.totalcost) || 0 } as any); toast({ title: "Ingredient added" }); setIngDialogOpen(false); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }
  const handleDeleteIng = async (id: number) => { try { await deleteIngredient(id); toast({ title: "Removed" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const filtered = recipes.filter((r) => { const q = search.toLowerCase(); return (!q || r.recipename.toLowerCase().includes(q) || r.category.toLowerCase().includes(q)) && (filterCat === "all" || r.category === filterCat) })

  return (
    <BakeryShell title="Recipes & Costing" wide subtitle="Define recipes with ingredients, auto-calculate cost per unit and profit margin"
      actions={isAdmin ? <Button className="bg-amber-600 hover:bg-amber-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Recipe</Button> : undefined}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Recipes</p><p className="text-lg font-semibold">{recipes.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Avg Cost/Unit</p><p className="text-lg font-semibold">{fmt(recipes.length > 0 ? recipes.reduce((s, r) => s + r.costperunit, 0) / recipes.length : 0)}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Avg Selling Price</p><p className="text-lg font-semibold">{fmt(recipes.length > 0 ? recipes.reduce((s, r) => s + r.sellingprice, 0) / recipes.length : 0)}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Avg Profit/Unit</p><p className="text-lg font-semibold text-green-700">{fmt(recipes.length > 0 ? recipes.reduce((s, r) => s + r.profitperunit, 0) / recipes.length : 0)}</p></div>
      </div>

      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">Recipes are automatically synced to the main Services page for P&L tracking.</div>
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search recipes..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select value={filterCat} onValueChange={setFilterCat}><SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All types</SelectItem>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select>
      </div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><BookOpen className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{recipes.length === 0 ? "No recipes yet. Add your first recipe to start tracking costs." : "No recipes match."}</p></div>
      : <div className="space-y-2">{filtered.map((r) => {
        const isOpen = expanded === r.genericbakeryrecipeid
        const margin = r.sellingprice > 0 ? Math.round((r.profitperunit / r.sellingprice) * 100) : 0
        return (
          <div key={r.genericbakeryrecipeid} className="rounded-lg border bg-white overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 p-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium text-slate-900">{r.recipename}</span>
                  <Badge variant="outline" className="bg-amber-50 text-amber-800">{r.category}</Badge>
                  {genericServices.some((gs) => gs.serviceName.toLowerCase() === r.recipename.toLowerCase()) && <Badge variant="outline" className="bg-green-50 text-green-700 text-[10px]">Synced</Badge>}
                  {!r.isactive && <Badge variant="outline" className="bg-slate-100">Inactive</Badge>}
                </div>
                <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
                  <span>Yields: {r.yieldsquantity} {r.yieldsunit}</span>
                  <span><Clock className="inline h-3 w-3 mr-0.5" />{r.prepminutes + r.bakeminutes}min ({r.prepminutes} prep + {r.bakeminutes} bake)</span>
                  <span>{r.ingredients.length} ingredient(s)</span>
                </div>
              </div>
              <div className="text-right text-sm space-y-0.5">
                <p>Cost: <span className="font-medium">{fmt(r.costperunit)}</span> | Sell: <span className="font-medium">{fmt(r.sellingprice)}</span></p>
                <p className={`text-xs font-medium ${margin >= 30 ? "text-green-600" : margin >= 15 ? "text-amber-600" : "text-red-600"}`}>
                  Profit: {fmt(r.profitperunit)} ({margin}% margin)
                </p>
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" size="icon" onClick={() => setExpanded(isOpen ? null : r.genericbakeryrecipeid)}>{isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button>
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => openEdit(r)}><Pencil className="h-4 w-4" /></Button>}
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(r)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
              </div>
            </div>
            {isOpen && (
              <div className="border-t bg-amber-50/50 p-3 space-y-2">
                {r.instructions && <p className="text-sm text-slate-600">{r.instructions}</p>}
                <div className="flex items-center justify-between"><span className="text-sm font-medium">Ingredients ({r.ingredients.length})</span>
                  {isAdmin && <Button size="sm" variant="outline" onClick={() => openAddIng(r.genericbakeryrecipeid)}><Plus className="h-3 w-3 mr-1" /> Add</Button>}
                </div>
                {r.ingredients.length > 0 ? <div className="space-y-1">{r.ingredients.map((ing) => (
                  <div key={ing.genericbakeryrecipeingredientid} className="flex items-center gap-2 text-xs bg-white rounded px-2 py-1.5 border">
                    <span className="flex-1 font-medium">{ing.ingredientname}</span>
                    <span>{ing.quantity} {ing.unit}</span><span>@ {fmt(ing.unitcost)}/{ing.unit}</span>
                    <span className="font-medium">{fmt(ing.totalcost)}</span>
                    {isAdmin && <Button variant="ghost" size="icon" className="h-5 w-5" onClick={() => handleDeleteIng(ing.genericbakeryrecipeingredientid)}><Trash2 className="h-3 w-3 text-red-400" /></Button>}
                  </div>
                ))}</div> : <p className="text-xs text-slate-400">No ingredients added — cost will be zero.</p>}
                <div className="text-xs text-right text-slate-600">Batch cost: <strong>{fmt(r.totalcostperunbatch)}</strong> for {r.yieldsquantity} {r.yieldsunit} = <strong>{fmt(r.costperunit)}</strong> each</div>
              </div>
            )}
          </div>
        )
      })}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>{editing ? "Edit Recipe" : "New Recipe"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Label>Recipe Name *</Label><Input value={form.recipename} onChange={(e) => setForm((f) => ({ ...f, recipename: e.target.value }))} placeholder="e.g. White Bread, Chocolate Cake" /></div>
          <div><Label>Category</Label><Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Yields</Label><div className="flex gap-1"><Input type="number" value={form.yieldsquantity} onChange={(e) => setForm((f) => ({ ...f, yieldsquantity: e.target.value }))} className="w-20" /><Input value={form.yieldsunit} onChange={(e) => setForm((f) => ({ ...f, yieldsunit: e.target.value }))} placeholder="loaves" /></div></div>
          <div><Label>Prep (min)</Label><Input type="number" value={form.prepminutes} onChange={(e) => setForm((f) => ({ ...f, prepminutes: e.target.value }))} /></div>
          <div><Label>Bake (min)</Label><Input type="number" value={form.bakeminutes} onChange={(e) => setForm((f) => ({ ...f, bakeminutes: e.target.value }))} /></div>
          <div className="col-span-2"><Label>Selling Price (per unit)</Label><Input type="number" step="0.01" value={form.sellingprice} onChange={(e) => setForm((f) => ({ ...f, sellingprice: e.target.value }))} /></div>
          <div className="col-span-2"><Label>Instructions</Label><Textarea value={form.instructions} onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))} rows={3} placeholder="Baking steps..." /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-amber-600 hover:bg-amber-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create"}</Button></DialogFooter>
      </DialogContent></Dialog>

      <Dialog open={ingDialogOpen} onOpenChange={setIngDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Add Ingredient</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Ingredient *</Label><Input value={ingForm.ingredientname} onChange={(e) => setIngForm({ ...ingForm, ingredientname: e.target.value })} placeholder="e.g. Flour, Sugar, Eggs" /></div>
          <div className="flex gap-2"><div className="flex-1"><Label>Qty</Label><Input type="number" step="0.01" value={ingForm.quantity} onChange={(e) => { const q = parseFloat(e.target.value) || 0; setIngForm({ ...ingForm, quantity: e.target.value, totalcost: String(q * (parseFloat(ingForm.unitcost) || 0)) }) }} /></div><div className="w-20"><Label>Unit</Label><Input value={ingForm.unit} onChange={(e) => setIngForm({ ...ingForm, unit: e.target.value })} /></div></div>
          <div><Label>Cost per unit</Label><Input type="number" step="0.01" value={ingForm.unitcost} onChange={(e) => { const c = parseFloat(e.target.value) || 0; setIngForm({ ...ingForm, unitcost: e.target.value, totalcost: String(c * (parseFloat(ingForm.quantity) || 0)) }) }} /></div>
          <div><Label>Total cost</Label><Input type="number" step="0.01" value={ingForm.totalcost} onChange={(e) => setIngForm({ ...ingForm, totalcost: e.target.value })} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setIngDialogOpen(false)}>Cancel</Button><Button className="bg-amber-600 hover:bg-amber-700" onClick={saveIng}>Add</Button></DialogFooter>
      </DialogContent></Dialog>
    </BakeryShell>
  )
}
