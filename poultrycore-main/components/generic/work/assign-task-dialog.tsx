"use client"

// Give a task to one person or to a group (760, 761), or change one that was given. For the owner, admins and team leads.

import { useEffect, useState } from "react"
import { Loader2, Save, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { NativeSelect } from "@/components/generic/garage/garage-shell"
import { FileThumbs, PictureButton } from "@/components/generic/software/software-shell"
import { MarkdownEditor } from "@/components/generic/work/markdown"
import { PeoplePicker, type Picked } from "@/components/generic/work/people-picker"
import { Choice, GO, Label, WIDE } from "@/components/generic/work/work-ui"
import { changeTeamTask, giveTask, type MyTaskDetail, type TeamWork } from "@/lib/api/generic-tasks"
import { PRIORITIES } from "@/lib/generic/software"
import { cn } from "@/lib/utils"

const EMPTY = { title: "", description: "", productId: "", dueDate: "", priority: "Normal" }

export function AssignTaskDialog({ open, team, person, task, onClose, onSaved }: {
  open: boolean; team: TeamWork
  /** Already chosen, from that person's card. */
  person?: number | null
  /** Given: change this one. */
  task?: MyTaskDetail | null
  onClose: () => void; onSaved: () => void
}) {
  const { toast } = useToast()
  const [f, setF] = useState(EMPTY)
  const [who, setWho] = useState<Picked>({ lead: null, others: [] })
  const [files, setFiles] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    const first = team.products.length === 1 ? team.products[0] : team.products.find((p) => person != null && p.staffIds.includes(person))
    setF(task ? { title: task.title, description: task.description ?? "", productId: String(task.productId ?? ""), dueDate: (task.dueDate ?? "").slice(0, 10), priority: task.priority }
      : { ...EMPTY, productId: first ? String(first.productId) : "" })
    setWho(task ? { lead: task.staffId, others: task.people.filter((p) => !p.lead).map((p) => p.staffId) } : { lead: person ?? null, others: [] })
    setFiles([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const set = (x: Partial<typeof EMPTY>) => setF((o) => ({ ...o, ...x }))
  const product = team.products.find((p) => String(p.productId) === f.productId)
  // Somebody who has left the Staff page since stays visible on the task they were given.
  const gone = (task?.people ?? []).filter((p) => !team.people.some((x) => x.staffId === p.staffId)).map((p) => ({ staffId: p.staffId, name: p.name ?? "?" }))
  const chosen = team.people.filter((p) => p.staffId === who.lead || who.others.includes(p.staffId)), blind = chosen.filter((p) => !p.hasLogin), lead = team.people.find((p) => p.staffId === who.lead)
  const needsProduct = !team.rights.isAdmin && !task && !f.productId
  const missing = !f.title.trim() ? "Say what has to be done." : who.lead == null ? "Choose who will do it." : needsProduct ? "Choose the software." : null
  const go = async () => {
    setBusy(true)
    try {
      const same = { title: f.title.trim(), description: f.description, staffId: who.lead!, people: who.others, dueDate: f.dueDate || null, priority: f.priority }
      if (task) await changeTeamTask(task.itemId, same)
      else await giveTask({ ...same, productId: f.productId ? Number(f.productId) : null, files })
      toast({ title: task ? "Saved" : who.others.length ? `Given to ${lead?.name} and ${who.others.length} more` : `Given to ${lead?.name}`, description: task ? undefined : "It is on the task board now." }); onSaved()
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, WIDE)} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader><FormDialogTitle icon={UserPlus} color="green">{task ? `Change ${task.number}` : "Assign a task"}</FormDialogTitle>
          <DialogDescription>{task ? "Everybody on the task sees the change." : "It goes straight to the task board, under To do, and to the My day page of whoever you choose."}</DialogDescription></DialogHeader>
        <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-4">
            <Label text="What has to be done?"><Input id="give-title" maxLength={200} className="h-12 rounded-xl text-base" placeholder="e.g. Show the total on the fees page" value={f.title} onChange={(e) => set({ title: e.target.value })} /></Label>
            <div className="space-y-1.5"><p className="text-sm font-medium text-slate-800">Details <span className="font-normal text-slate-500">(optional)</span></p>
              <MarkdownEditor id="give-details" label="Details" rows={10} placeholder={"What it should do, and when it is good.\n\n- The total counts every child\n- It works on a phone"} value={f.description} onChange={(description) => set({ description })} /></div>
            {!task && <div className="flex flex-wrap items-center gap-3"><PictureButton pdf label="Attach a file or PDF" onAdded={(p) => setFiles((x) => [...x, ...p].slice(0, 10))} /><FileThumbs files={files} onRemove={(p) => setFiles(files.filter((x) => x !== p))} /></div>}
          </div>
          <div className="min-w-0 space-y-4">
            <div className="space-y-1.5"><p className="text-sm font-medium text-slate-800">Who will do it?</p><PeoplePicker people={[...team.people, ...gone]} team={product?.staffIds} teamName={product?.name} value={who} onChange={setWho} /></div>
            {blind.length > 0 && <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900">{blind.map((p) => p.name).join(" and ")} {blind.length === 1 ? "has" : "have"} no login connected on the Staff page yet, so they cannot see the task.</p>}
            {!task && team.products.length > 0 && <Label text="Software"><NativeSelect id="give-product" className="h-11 rounded-xl" value={f.productId} onChange={(productId) => set({ productId })}><option value="">{team.rights.isAdmin ? "Not for one software" : "Choose"}</option>{team.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</NativeSelect></Label>}
            <Label text="Ready by" extra="(optional)"><Input id="give-due" type="date" className="h-11 rounded-xl" value={f.dueDate} onChange={(e) => set({ dueDate: e.target.value })} /></Label>
            <div className="space-y-1.5"><p className="text-sm font-medium text-slate-800">How urgent?</p><Choice label="How urgent?" value={f.priority} onChange={(priority) => set({ priority })} idFor={(k) => `give-${k}`} options={PRIORITIES.map((p) => [p as string, p as string] as const)} /></div>
          </div>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>{missing && <span className="mr-auto self-center text-sm text-slate-500">{missing}</span>}
          <Button id="give-go" className={cn(GO, "h-11 rounded-xl px-6")} disabled={busy || !!missing} onClick={go}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : task ? <Save className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />} {task ? "Save" : "Assign"}</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
