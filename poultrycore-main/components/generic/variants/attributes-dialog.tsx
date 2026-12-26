"use client"

// 721: Product Attributes — the company's reusable list (Size, Colour, Volume…).
// Values are never deleted (variants keep pointing at them); they are archived.
// Renaming a value renames the variants that take their name from the family.
import * as React from "react"
import { Archive, Loader2, Plus, RotateCcw, Save, Tags } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import { genericVariantsApi, type Attribute, type AttributeKind } from "@/lib/api/generic-variants"
import { errText } from "./variant-shared"

interface DraftValue { valueId?: number; label: string; colorHex?: string | null; status: "Active" | "Archived"; usedBy?: number }
interface Draft { attributeId?: number; name: string; kind: AttributeKind; unit: string; isVariant: boolean; status: "Active" | "Archived"; values: DraftValue[]; locked: boolean }

const blank = (): Draft => ({ name: "", kind: "Text", unit: "", isVariant: true, status: "Active", values: [], locked: false })

export function AttributesDialog({ open, onOpenChange, canEdit, onChanged }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  canEdit: boolean
  onChanged?: () => void
}) {
  const { toast } = useToast()
  const [list, setList] = React.useState<Attribute[]>([])
  const [loading, setLoading] = React.useState(false)
  const [draft, setDraft] = React.useState<Draft | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [newValue, setNewValue] = React.useState("")

  const load = React.useCallback(async () => {
    setLoading(true)
    try { setList(await genericVariantsApi.attributes()) }
    catch (e) { toast({ title: "Could not load attributes", description: errText(e), variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  React.useEffect(() => { if (open) { load(); setDraft(null) } }, [open, load])

  const edit = (a: Attribute) => setDraft({
    attributeId: a.attributeId, name: a.name, kind: a.kind, unit: a.unit ?? "", isVariant: a.isVariant, status: a.status,
    values: a.values.map((v) => ({ valueId: v.valueId, label: v.label, colorHex: v.colorHex, status: v.status, usedBy: v.usedBy })),
    locked: (a.productCount ?? 0) > 0,
  })

  const addValue = () => {
    if (!draft) return
    const t = newValue.trim()
    if (!t) return
    if (draft.values.some((v) => v.label.toLowerCase() === t.toLowerCase())) { toast({ title: `${t} is already in the list` }); return }
    setDraft({ ...draft, values: [...draft.values, { label: t, status: "Active", colorHex: draft.kind === "Color" ? "#888888" : null }] })
    setNewValue("")
  }

  const save = async () => {
    if (!draft) return
    setSaving(true)
    try {
      await genericVariantsApi.saveAttribute({
        attributeId: draft.attributeId ?? null, name: draft.name.trim(), kind: draft.kind, unit: draft.unit.trim() || null,
        isVariant: draft.isVariant, status: draft.status,
        values: draft.values.map((v) => ({ valueId: v.valueId ?? null, label: v.label.trim(), colorHex: v.colorHex ?? null, status: v.status })),
      })
      toast({ title: draft.attributeId ? "Attribute saved" : "Attribute added" })
      setDraft(null)
      await load()
      onChanged?.()
    } catch (e) {
      toast({ title: "Not saved", description: errText(e), variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Tags className="h-4 w-4" />Product attributes</DialogTitle>
          <DialogDescription>
            Reusable lists such as Size, Colour or Volume. An attribute that <b>makes variants</b> gives each value its own product
            (Medium and Large are stocked and sold separately). A <b>description only</b> attribute (Material, Care) is shown on the product but does not split it.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[1fr_1.3fr]">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Attributes</span>
              {canEdit ? <Button size="sm" variant="outline" className="h-7" onClick={() => setDraft(blank())}><Plus className="mr-1 h-3.5 w-3.5" />New</Button> : null}
            </div>
            <div className="max-h-[55vh] space-y-1 overflow-y-auto">
              {loading ? <div className="flex items-center gap-2 p-3 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div> : null}
              {!loading && list.length === 0 ? <p className="p-3 text-sm text-slate-500">No attributes yet.</p> : null}
              {list.map((a) => (
                <button key={a.attributeId} type="button" onClick={() => edit(a)}
                  className={cn("w-full rounded-md border p-2 text-left transition hover:bg-slate-50",
                    draft?.attributeId === a.attributeId ? "border-blue-500 bg-blue-50" : "border-slate-200", a.status === "Archived" && "opacity-60")}>
                  <div className="flex items-center gap-2 text-sm font-medium">
                    {a.name}{a.unit ? <span className="text-xs font-normal text-slate-500">({a.unit})</span> : null}
                    <Badge variant="outline" className="ml-auto text-[10px] font-normal">{a.isVariant ? "makes variants" : "description only"}</Badge>
                    {a.status === "Archived" ? <Badge variant="secondary" className="text-[10px]">Archived</Badge> : null}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-500">
                    {a.values.filter((v) => v.status !== "Archived").map((v) => v.label).join(", ") || "no values"}
                  </div>
                  <div className="text-[11px] text-slate-400">{a.familyCount ?? 0} families · {a.productCount ?? 0} products</div>
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-md border border-slate-200 p-3">
            {!draft ? (
              <p className="py-10 text-center text-sm text-slate-500">Choose an attribute to see or change it{canEdit ? ", or add a new one" : ""}.</p>
            ) : (
              <div className="space-y-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div><Label className="text-xs">Name</Label><Input className="h-8" value={draft.name} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Size" /></div>
                  <div><Label className="text-xs">Kind</Label>
                    <Select value={draft.kind} disabled={!canEdit} onValueChange={(v) => setDraft({ ...draft, kind: v as AttributeKind })}>
                      <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Text">Text (S, M, L)</SelectItem>
                        <SelectItem value="Number">Number (38, 40, 42)</SelectItem>
                        <SelectItem value="Measure">Measure (500 ml, 1 litre)</SelectItem>
                        <SelectItem value="Color">Colour (with a swatch)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {draft.kind === "Measure" || draft.kind === "Number" ? (
                    <div><Label className="text-xs">Unit (optional)</Label><Input className="h-8" value={draft.unit} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} placeholder="e.g. ml" /></div>
                  ) : null}
                  <div className="flex items-center gap-2 pt-5">
                    <Switch checked={draft.isVariant} disabled={!canEdit || draft.locked} onCheckedChange={(c) => setDraft({ ...draft, isVariant: c })} />
                    <span className="text-sm">Makes variants</span>
                  </div>
                </div>
                {draft.locked ? <p className="text-[11px] text-slate-500">Products already use this attribute, so “makes variants” cannot change.</p> : null}
                <div>
                  <Label className="text-xs">Values</Label>
                  <div className="mt-1 max-h-[30vh] space-y-1 overflow-y-auto">
                    {draft.values.map((v, i) => (
                      <div key={v.valueId ?? `n${i}`} className={cn("flex items-center gap-1.5", v.status === "Archived" && "opacity-60")}>
                        {draft.kind === "Color" ? (
                          <input type="color" className="h-7 w-8 cursor-pointer rounded border" value={v.colorHex ?? "#888888"} disabled={!canEdit}
                            onChange={(e) => setDraft({ ...draft, values: draft.values.map((x, k) => (k === i ? { ...x, colorHex: e.target.value } : x)) })} />
                        ) : null}
                        <Input className="h-7 text-sm" value={v.label} disabled={!canEdit}
                          onChange={(e) => setDraft({ ...draft, values: draft.values.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) })} />
                        {v.usedBy ? <span className="shrink-0 text-[10px] text-slate-500">{v.usedBy} used</span> : null}
                        {canEdit ? (
                          v.valueId ? (
                            <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" title={v.status === "Archived" ? "Bring back" : "Archive (kept on existing variants)"}
                              onClick={() => setDraft({ ...draft, values: draft.values.map((x, k) => (k === i ? { ...x, status: x.status === "Archived" ? "Active" : "Archived" } : x)) })}>
                              {v.status === "Archived" ? <RotateCcw className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
                            </Button>
                          ) : (
                            <Button size="sm" variant="ghost" className="h-7 shrink-0 text-xs" onClick={() => setDraft({ ...draft, values: draft.values.filter((_, k) => k !== i) })}>Remove</Button>
                          )
                        ) : null}
                      </div>
                    ))}
                  </div>
                  {canEdit ? (
                    <div className="mt-1.5 flex gap-1">
                      <Input className="h-7 text-sm" placeholder="Add a value and press Enter" value={newValue} onChange={(e) => setNewValue(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addValue() } }} />
                      <Button size="sm" variant="outline" className="h-7" onClick={addValue}>Add</Button>
                    </div>
                  ) : null}
                  <p className="mt-1 text-[11px] text-slate-500">Renaming a value renames the variants that take their name from the family. Past sales keep the name they were sold under.</p>
                </div>
                {canEdit ? (
                  <div className="flex items-center justify-between border-t pt-3">
                    {draft.attributeId ? (
                      <Button size="sm" variant="ghost" onClick={() => setDraft({ ...draft, status: draft.status === "Archived" ? "Active" : "Archived" })}>
                        {draft.status === "Archived" ? <><RotateCcw className="mr-1 h-3.5 w-3.5" />Bring back</> : <><Archive className="mr-1 h-3.5 w-3.5" />Archive attribute</>}
                      </Button>
                    ) : <span />}
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
                      <Button size="sm" disabled={saving || !draft.name.trim()} onClick={save}>
                        {saving ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1 h-3.5 w-3.5" />}Save
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
