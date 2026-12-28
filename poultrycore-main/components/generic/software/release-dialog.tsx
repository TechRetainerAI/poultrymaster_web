"use client"

// Plan a version of a product, or change its date and release notes (migration 737).

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { Loader2, Package, Save, Wand2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { saveRelease, type ReleaseDetail } from "@/lib/api/generic-software-work"
import { draftNotes } from "@/lib/generic/software-work"
import { AddSelect } from "@/components/generic/software/quick-add"
import { cn } from "@/lib/utils"

export function ReleaseDialog({ open, onClose, onSaved, lookups, release, productId = "" }: { open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; release?: ReleaseDetail | null; productId?: string }) {
  const { toast } = useToast()
  const [f, setF] = useState({ productId: "", version: "", plannedDate: "", notesNew: "", notesImproved: "", notesFixed: "" })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setF({ productId: String(release?.productId ?? productId), version: release?.version ?? "", plannedDate: release?.plannedDate?.slice(0, 10) ?? "", notesNew: release?.notesNew ?? "", notesImproved: release?.notesImproved ?? "", notesFixed: release?.notesFixed ?? "" })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("release", open, f, setF)
  const out = release?.stage === "Released" || release?.stage === "Withdrawn"
  const save = async () => {
    setBusy(true)
    try { const r = await saveRelease(release?.releaseId ?? null, { ...f, productId: f.productId ? Number(f.productId) : null }); toast({ title: "Release saved" }); onSaved(r.id) }
    catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  const fill = () => { const d = draftNotes(release?.itemList ?? []); setF((o) => ({ ...o, notesNew: o.notesNew || d.notesNew, notesImproved: o.notesImproved || d.notesImproved, notesFixed: o.notesFixed || d.notesFixed })) }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-xl")}>
        <DialogHeader><FormDialogTitle icon={Package} color="purple">{release ? `${release.productName} ${release.version}` : "Plan a release"}</FormDialogTitle><DialogDescription>Write the notes in plain words, for your customers.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <F label="Product" className="col-span-2"><AddSelect add="product" id="rl-product" value={f.productId} disabled={!!release} onChange={(p) => setF({ ...f, productId: p })}><option value="">Choose the product</option>{release && !lookups?.products.some((p) => p.productId === release.productId) && <option value={release.productId}>{release.productName}</option>}{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}{p.currentVersion ? ` (now ${p.currentVersion})` : ""}</option>)}</AddSelect></F>
          <F label="Version"><Input id="rl-version" value={f.version} disabled={out} placeholder="e.g. 2.1" onChange={(e) => setF({ ...f, version: e.target.value })} /></F>
          <F label="Planned for"><Input type="date" value={f.plannedDate} disabled={out} onChange={(e) => setF({ ...f, plannedDate: e.target.value })} /></F>
          {!!release?.itemList.length && <Button type="button" size="sm" variant="outline" id="rl-fill" className="col-span-2 justify-self-start" onClick={fill}><Wand2 className="h-4 w-4" /> Fill in from its items</Button>}
          {([["notesNew", "New"], ["notesImproved", "Improved"], ["notesFixed", "Fixed"]] as const).map(([k, l]) => <F key={k} label={l} className="col-span-2"><Textarea id={`rl-${k}`} rows={3} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></F>)}
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="rl-save" className={PRIMARY} disabled={busy || !f.productId || !f.version.trim()} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
