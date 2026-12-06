"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Repeat, Trash2, Pencil, ChevronDown, ChevronUp } from "lucide-react"
import { GroceryShell } from "@/components/generic/grocery/grocery-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type ReorderTemplate, getReorderTemplates, createReorderTemplate, updateReorderTemplate, addReorderItem, deleteReorderTemplate } from "@/lib/api/generic-grocery"

export default function ReorderPage() { return <Suspense fallback={null}><Reorder /></Suspense> }

const FREQUENCIES = ["Daily", "Weekly", "BiWeekly", "Monthly"]

function Reorder() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [templates, setTemplates] = useState<ReorderTemplate[]>([]); const [search, setSearch] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<ReorderTemplate | null>(null); const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ templatename: "", suppliername: "", frequency: "Weekly" })
  const [expanded, setExpanded] = useState<number | null>(null)
  const [itemDialogOpen, setItemDialogOpen] = useState(false); const [itemTemplateId, setItemTemplateId] = useState<number | null>(null)
  const [itemForm, setItemForm] = useState({ productname: "", defaultqty: "1", unitcost: "0" })

  const load = useCallback(async () => { setLoading(true); try { setTemplates(await getReorderTemplates()) } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ templatename: "", suppliername: "", frequency: "Weekly" }); setDialogOpen(true) }
  const openEdit = (t: ReorderTemplate) => { setEditing(t); setForm({ templatename: t.templatename, suppliername: t.suppliername ?? "", frequency: t.frequency }); setDialogOpen(true) }
  const save = async () => {
    if (!form.templatename.trim()) { toast({ title: "Template name required", variant: "destructive" }); return }
    setSaving(true); try {
      if (editing) { await updateReorderTemplate(editing.genericgroceryreordertemplateid, form); toast({ title: "Updated" }) }
      else { await createReorderTemplate(form); toast({ title: "Template created" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }
  const handleDelete = async (t: ReorderTemplate) => { if (!confirm(`Delete "${t.templatename}"?`)) return; try { await deleteReorderTemplate(t.genericgroceryreordertemplateid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const openAddItem = (templateId: number) => { setItemTemplateId(templateId); setItemForm({ productname: "", defaultqty: "1", unitcost: "0" }); setItemDialogOpen(true) }
  const saveItem = async () => {
    if (!itemTemplateId || !itemForm.productname.trim()) return
    try { await addReorderItem(itemTemplateId, { productname: itemForm.productname, defaultqty: parseInt(itemForm.defaultqty) || 1, unitcost: parseFloat(itemForm.unitcost) || 0 } as any); toast({ title: "Item added" }); setItemDialogOpen(false); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const filtered = templates.filter((t) => { const q = search.toLowerCase(); return !q || t.templatename.toLowerCase().includes(q) || (t.suppliername ?? "").toLowerCase().includes(q) })
  const totalItems = templates.reduce((s, t) => s + t.items.length, 0)
  const totalValue = templates.reduce((s, t) => s + t.items.reduce((s2, i) => s2 + i.defaultqty * i.unitcost, 0), 0)

  return (
    <GroceryShell title="Quick Reorder Templates" wide subtitle="Save reorder templates — same items from the same suppliers, one click to reorder"
      actions={isAdmin ? <Button className="bg-green-600 hover:bg-green-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Template</Button> : undefined}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Templates</p><p className="text-lg font-semibold">{templates.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Items</p><p className="text-lg font-semibold">{totalItems}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Est. Order Value</p><p className="text-lg font-semibold">{fmt(totalValue)}</p></div>
      </div>

      <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search templates..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Repeat className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{templates.length === 0 ? "No reorder templates yet." : "No matches."}</p></div>
      : <div className="space-y-2">{filtered.map((t) => {
        const isOpen = expanded === t.genericgroceryreordertemplateid
        const orderValue = t.items.reduce((s, i) => s + i.defaultqty * i.unitcost, 0)
        return (
          <div key={t.genericgroceryreordertemplateid} className="rounded-lg border bg-white overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 p-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2"><span className="font-medium text-slate-900">{t.templatename}</span><Badge variant="outline">{t.frequency}</Badge></div>
                <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
                  {t.suppliername && <span>Supplier: {t.suppliername}</span>}
                  <span>{t.items.length} items</span><span>Est: {fmt(orderValue)}</span>
                  {t.lastused && <span>Last used: {t.lastused}</span>}
                </div>
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" size="icon" onClick={() => setExpanded(isOpen ? null : t.genericgroceryreordertemplateid)}>{isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button>
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => openEdit(t)}><Pencil className="h-4 w-4" /></Button>}
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(t)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
              </div>
            </div>
            {isOpen && (
              <div className="border-t bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between"><span className="text-sm font-medium">Items ({t.items.length})</span>
                  {isAdmin && <Button size="sm" variant="outline" onClick={() => openAddItem(t.genericgroceryreordertemplateid)}><Plus className="h-3 w-3 mr-1" /> Add Item</Button>}
                </div>
                {t.items.length > 0 && <div className="space-y-1">{t.items.map((it) => (
                  <div key={it.genericgroceryreordertemplateitemid} className="flex items-center gap-2 text-xs bg-white rounded px-2 py-1.5 border">
                    <span className="flex-1 font-medium">{it.productname}</span><span>Qty: {it.defaultqty}</span><span>@ {fmt(it.unitcost)}</span><span className="font-medium">{fmt(it.defaultqty * it.unitcost)}</span>
                  </div>
                ))}</div>}
              </div>
            )}
          </div>
        )
      })}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{editing ? "Edit Template" : "New Reorder Template"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Template Name *</Label><Input value={form.templatename} onChange={(e) => setForm((f) => ({ ...f, templatename: e.target.value }))} placeholder="e.g. Weekly Provisions Order" /></div>
          <div><Label>Supplier</Label><Input value={form.suppliername} onChange={(e) => setForm((f) => ({ ...f, suppliername: e.target.value }))} placeholder="e.g. Kasapreko, Nestlé" /></div>
          <div><Label>Frequency</Label><Select value={form.frequency} onValueChange={(v) => setForm((f) => ({ ...f, frequency: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{FREQUENCIES.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent></Select></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-green-600 hover:bg-green-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create"}</Button></DialogFooter>
      </DialogContent></Dialog>

      <Dialog open={itemDialogOpen} onOpenChange={setItemDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Add Item to Template</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Product *</Label><Input value={itemForm.productname} onChange={(e) => setItemForm({ ...itemForm, productname: e.target.value })} placeholder="e.g. Milo 400g" /></div>
          <div><Label>Default Qty</Label><Input type="number" value={itemForm.defaultqty} onChange={(e) => setItemForm({ ...itemForm, defaultqty: e.target.value })} /></div>
          <div><Label>Unit Cost</Label><Input type="number" step="0.01" value={itemForm.unitcost} onChange={(e) => setItemForm({ ...itemForm, unitcost: e.target.value })} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setItemDialogOpen(false)}>Cancel</Button><Button className="bg-green-600 hover:bg-green-700" onClick={saveItem}>Add</Button></DialogFooter>
      </DialogContent></Dialog>
    </GroceryShell>
  )
}
