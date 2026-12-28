"use client"

// Choose something you already bought for a software (migration 754). When another software uses it
// too, its cost is shared between them.

import { useEffect, useState } from "react"
import { Link2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, Loading, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import { getHostingList, linkHosting, type Hosting } from "@/lib/api/generic-software-running"
import { hostingKindName, usedBy } from "@/lib/generic/software-running"
import { cn } from "@/lib/utils"

export function LinkHostingDialog({ open, productId, onClose, onLinked }: { open: boolean; productId: number; onClose: () => void; onLinked: () => void }) {
  const { toast } = useToast()
  const [list, setList] = useState<Hosting[] | null>(null)
  const [id, setId] = useState("")
  const [percent, setPercent] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setList(null); setId(""); setPercent("")
    let on = true
    getHostingList().then((all) => { if (on) setList(all.filter((h) => !h.endedOn && !usedBy(h).some((u) => u.productId === productId))) })
      .catch((e) => { if (on) { toast({ title: "Could not open the list", description: e?.message, variant: "destructive" }); onClose() } })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const h = list?.find((x) => String(x.hostingId) === id), users = h ? usedBy(h) : [], n = Number(percent)
  const pick = (v: string) => { const x = list?.find((y) => String(y.hostingId) === v), u = x ? usedBy(x).length : 0; setId(v); setPercent(u ? String(Math.floor(100 / (u + 1))) : "") }
  const save = async () => {
    setBusy(true)
    try { await linkHosting(Number(id), { productId, percent: users.length ? n : null }); toast({ title: "Added to this software" }); onLinked() }
    catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader><FormDialogTitle icon={Link2} color="purple">Use something you have</FormDialogTitle><DialogDescription>Choose a domain, database, server or hosting plan you already bought.</DialogDescription></DialogHeader>
        {!list ? <Loading /> : list.length === 0 ? <p className="text-sm text-slate-600">There is nothing else to choose. Use “Buy something for it” to add one.</p> : <div className="space-y-3">
          <F label="What you have"><NativeSelect id="hl-what" value={id} onChange={pick}><option value="">Choose one</option>{list.map((x) => <option key={x.hostingId} value={x.hostingId}>{x.name} ({hostingKindName(x.kind)})</option>)}</NativeSelect></F>
          {users.length > 0 && <>
            <p id="hl-shared" className="text-sm text-slate-700">Also used for {users.map((u) => u.name).join(", ")}, so the cost is shared.</p>
            <F label="Part of the cost for this software (%)"><Input id="hl-percent" type="number" min="1" max="99" value={percent} onChange={(e) => setPercent(e.target.value)} /></F>
            <p className="text-xs text-slate-500">The parts of the others become smaller. This counts for past payments too.</p></>}
        </div>}
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="hl-save" className={PRIMARY} disabled={busy || !h || (users.length > 0 && !(n > 0 && n < 100))} onClick={save}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Use it</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
