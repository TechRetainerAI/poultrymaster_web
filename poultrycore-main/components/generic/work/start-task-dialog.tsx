"use client"

// "Start my own task" (758): what, why and the result. The work begins at once; a manager sees it.

import { useEffect, useState } from "react"
import { Loader2, Play, Rocket } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { NativeSelect } from "@/components/generic/garage/garage-shell"
import { startOwnTask, type MyTasks } from "@/lib/api/generic-tasks"
import { MarkdownEditor } from "@/components/generic/work/markdown"
import { GO, Label, WIDE } from "@/components/generic/work/work-ui"
import { cn } from "@/lib/utils"

const EMPTY = { what: "", why: "", result: "", productId: "" }

export function StartTaskDialog({ open, onClose, onStarted, products, approval, waiting }: {
  open: boolean; onClose: () => void; onStarted: () => void; products: MyTasks["products"]; approval: boolean
  /** Tasks that were given to this person and not begun: said, never enforced. */
  waiting: number
}) {
  const { toast } = useToast()
  const [f, setF] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const only = products.length === 1 ? String(products[0].productId) : ""
  useEffect(() => { if (open) setF({ ...EMPTY, productId: only }) }, [open, only])
  const set = (x: Partial<typeof EMPTY>) => setF((o) => ({ ...o, ...x }))
  const go = async () => {
    setBusy(true)
    try { await startOwnTask({ what: f.what, why: f.why, result: f.result, productId: f.productId ? Number(f.productId) : null }); toast({ title: "Started" }); onStarted() }
    catch (e: any) { toast({ title: "Not started", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, WIDE)} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader><FormDialogTitle icon={Rocket} color="green">Start my own task</FormDialogTitle>
          <DialogDescription>{approval ? "It goes to the task board, under In progress, and you can begin right away. A manager says yes or no later." : "It goes to the task board, under In progress, and you can begin right away."}</DialogDescription></DialogHeader>
        <div className="min-w-0 space-y-4">
          {waiting > 0 && <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900">You still have {waiting === 1 ? "1 task" : `${waiting} tasks`} to do. You can start your own anyway.</p>}
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_280px]">
            <Label text="What will you do?"><Input id="own-what" maxLength={200} className="h-12 rounded-xl text-base" placeholder="e.g. Dark mode for the parents page" value={f.what} onChange={(e) => set({ what: e.target.value })} /></Label>
            {products.length > 0 && <Label text="Software"><NativeSelect id="own-product" className="h-12 rounded-xl" value={f.productId} onChange={(productId) => set({ productId })}><option value="">Not for one software</option>{products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</NativeSelect></Label>}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-1.5"><p className="text-sm font-medium text-slate-800">Why?</p><MarkdownEditor id="own-why" label="Why?" rows={7} placeholder="e.g. Three schools asked for it" value={f.why} onChange={(why) => set({ why })} /></div>
            <div className="min-w-0 space-y-1.5"><p className="text-sm font-medium text-slate-800">What will be ready at the end?</p><MarkdownEditor id="own-result" label="What will be ready at the end?" rows={7} placeholder="e.g. A switch in Settings that turns it on" value={f.result} onChange={(result) => set({ result })} /></div>
          </div>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="own-go" className={cn(GO, "h-11 rounded-xl px-6")} disabled={busy || !f.what.trim() || !f.why.trim() || !f.result.trim()} onClick={go}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Start now</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
