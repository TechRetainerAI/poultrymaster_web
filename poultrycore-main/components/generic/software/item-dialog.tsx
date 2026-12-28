"use client"

// Add or change one item of the development board (migration 737). A bug and a feature request
// show their own extra questions.

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { KanbanSquare, Loader2, Plus, Save, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, FileThumbs, NativeSelect, PictureButton, PRIMARY } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { saveBoardItem, type BoardItemDetail, type CheckLine, type WorkLookups } from "@/lib/api/generic-software-work"
import { parseTags, PRIORITIES } from "@/lib/generic/software"
import { DECISIONS, ITEM_KINDS, SEVERITIES, SIZES, type ItemKind } from "@/lib/generic/software-work"
import { AddSelect } from "@/components/generic/software/quick-add"
import { cn } from "@/lib/utils"

const EMPTY = { kind: "Task" as ItemKind, title: "", description: "", productId: "", moduleId: "", sprintId: "", releaseId: "", priority: "Normal", size: "", staffId: "", dueDate: "", labels: "",
  steps: "", expected: "", actual: "", severity: "Major", versionFound: "", versionFixed: "", decision: "", decisionReason: "" }

export function ItemDialog({ open, onClose, onSaved, lookups, work, item, start }: {
  open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; work: WorkLookups | null; item?: BoardItemDetail | null; start?: Partial<typeof EMPTY>
}) {
  const { toast } = useToast()
  const [f, setF] = useState(EMPTY)
  const [checks, setChecks] = useState<CheckLine[]>([])
  const [files, setFiles] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const set = (x: Partial<typeof EMPTY>) => setF((o) => ({ ...o, ...x }))
  useEffect(() => {
    if (!open) return
    const s = (n: number | string | null | undefined) => (n == null ? "" : String(n))
    setF(item ? { kind: item.kind, title: item.title, description: s(item.description), productId: s(item.productId), moduleId: s(item.moduleId), sprintId: s(item.sprintId), releaseId: s(item.releaseId), priority: item.priority, size: s(item.size),
      staffId: s(item.staffId), dueDate: s(item.dueDate).slice(0, 10), labels: item.labels.join(", "), steps: s(item.steps), expected: s(item.expected), actual: s(item.actual), severity: item.severity ?? "Major", versionFound: s(item.versionFound),
      versionFixed: s(item.versionFixed), decision: s(item.decision), decisionReason: s(item.decisionReason) } : { ...EMPTY, ...start })
    setChecks(item?.checklist ?? []); setFiles(item?.files ?? [])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("board item", open, { f, checks, files }, (k) => { setF(k.f); setChecks(k.checks); setFiles(k.files) })

  const product = lookups?.products.find((p) => String(p.productId) === f.productId)
  const sprints = (work?.sprints ?? []).filter((s) => s.stage !== "Closed" || String(s.sprintId) === f.sprintId)
  const releases = (work?.releases ?? []).filter((r) => String(r.productId) === f.productId && (r.stage === "Planned" || r.stage === "Testing" || String(r.releaseId) === f.releaseId))
  const n = (x: string) => (x === "" ? null : Number(x))
  const save = async () => {
    setBusy(true)
    try {
      const r = await saveBoardItem(item?.itemId ?? null, { ...f, productId: n(f.productId), moduleId: n(f.moduleId), sprintId: n(f.sprintId), releaseId: n(f.releaseId), staffId: n(f.staffId), changeId: item?.changeId ?? null, labels: parseTags(f.labels), checklist: checks, files })
      toast({ title: item ? "Saved" : "Added to the board" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-3xl")}>
        <DialogHeader><FormDialogTitle icon={KanbanSquare} color="purple">{item ? `Change ${item.number}` : "Add to the board"}</FormDialogTitle><DialogDescription>Only the title is needed. Fill in the rest when you know it.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Type">
            {(Object.keys(ITEM_KINDS) as ItemKind[]).map((k) => <button key={k} type="button" aria-pressed={f.kind === k} onClick={() => set({ kind: k })} className={cn("rounded-md border px-3 py-1.5 text-sm", f.kind === k ? "border-violet-600 bg-violet-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50")}>{ITEM_KINDS[k].label}</button>)}
          </div>
          <F label="Title"><Input id="it-title" maxLength={200} value={f.title} placeholder={f.kind === "Bug" ? "e.g. Fees page is blank after login" : "e.g. Send fees reminders by SMS"} onChange={(e) => set({ title: e.target.value })} /></F>
          <F label={f.kind === "Bug" ? "Anything else" : "Details"}><Textarea id="it-description" rows={3} value={f.description} onChange={(e) => set({ description: e.target.value })} /></F>
          {f.kind === "Bug" && (
            <div className="grid gap-3 rounded-md border border-rose-200 bg-rose-50/40 p-3 sm:grid-cols-2">
              <F label="Steps to make it happen" className="sm:col-span-2"><Textarea id="it-steps" rows={3} placeholder={"1. Open Fees\n2. Press Save"} value={f.steps} onChange={(e) => set({ steps: e.target.value })} /></F>
              <F label="What should happen"><Textarea rows={2} value={f.expected} onChange={(e) => set({ expected: e.target.value })} /></F>
              <F label="What happens"><Textarea rows={2} value={f.actual} onChange={(e) => set({ actual: e.target.value })} /></F>
              <F label="How serious"><NativeSelect value={f.severity} onChange={(severity) => set({ severity })}>{SEVERITIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
              <div className="grid grid-cols-2 gap-3"><F label="Version found"><Input value={f.versionFound} placeholder={product?.currentVersion ?? ""} onChange={(e) => set({ versionFound: e.target.value })} /></F><F label="Version fixed" hint="Filled in on release"><Input value={f.versionFixed} onChange={(e) => set({ versionFixed: e.target.value })} /></F></div>
            </div>)}
          {f.kind === "Feature" && (
            <div className="grid gap-3 rounded-md border border-violet-200 bg-violet-50/40 p-3 sm:grid-cols-2">
              <F label="Decision"><NativeSelect id="it-decision" value={f.decision} onChange={(decision) => set({ decision })}><option value="">Not decided yet</option>{DECISIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
              {f.decision && <F label={f.decision === "No" ? "Why not? (needed)" : "Why"}><Input id="it-reason" value={f.decisionReason} onChange={(e) => set({ decisionReason: e.target.value })} /></F>}
            </div>)}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <F label="Product"><AddSelect add="product" id="it-product" value={f.productId} onChange={(productId) => set({ productId, moduleId: "", releaseId: "" })}><option value="">No product</option>{item?.productId && !lookups?.products.some((p) => p.productId === item.productId) && <option value={item.productId}>{item.productName}</option>}{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
            <F label="Module"><AddSelect add="module" ctx={{ productId: f.productId }} value={f.moduleId} disabled={!f.productId} onChange={(moduleId) => set({ moduleId })}><option value="">No module</option>{product?.modules.map((m) => <option key={m.moduleId} value={m.moduleId}>{m.name}</option>)}</AddSelect></F>
            <F label="Who"><AddSelect add="staff" id="it-staff" value={f.staffId} onChange={(staffId) => set({ staffId })}><option value="">Nobody yet</option>{item?.staffId && !lookups?.staff.some((s) => s.staffId === item.staffId) && <option value={item.staffId}>{item.staffName}</option>}{lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}{s.isMe ? " (me)" : ""}</option>)}</AddSelect></F>
            <F label="Priority"><NativeSelect id="it-priority" value={f.priority} onChange={(priority) => set({ priority })}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</NativeSelect></F>
            <F label="Size"><NativeSelect value={f.size} onChange={(size) => set({ size })}><option value="">Not said</option>{SIZES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
            <F label="Due"><Input type="date" value={f.dueDate} onChange={(e) => set({ dueDate: e.target.value })} /></F>
            <F label="Sprint"><AddSelect add="sprint" id="it-sprint" value={f.sprintId} onChange={(sprintId) => set({ sprintId })}><option value="">No sprint</option>{sprints.map((s) => <option key={s.sprintId} value={s.sprintId}>{s.name}</option>)}</AddSelect></F>
            <F label="Goes out in version"><AddSelect add="release" ctx={{ productId: f.productId }} id="it-release" value={f.releaseId} disabled={!f.productId} onChange={(releaseId) => set({ releaseId })}><option value="">Not planned</option>{releases.map((r) => <option key={r.releaseId} value={r.releaseId}>{r.version}</option>)}</AddSelect></F>
            <F label="Labels" hint="Separate with commas"><Input list="it-labels" value={f.labels} onChange={(e) => set({ labels: e.target.value })} /></F>
            <datalist id="it-labels">{work?.labels.map((l) => <option key={l} value={l} />)}</datalist>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-600">Checklist</p>
            {checks.map((c, i) => <div key={i} className="flex gap-2"><Input aria-label={`Line ${i + 1}`} value={c.text} onChange={(e) => setChecks(checks.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} /><Button type="button" size="icon" variant="ghost" aria-label={`Remove line ${i + 1}`} onClick={() => setChecks(checks.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button></div>)}
            <Button type="button" size="sm" variant="outline" id="it-add-check" onClick={() => setChecks([...checks, { text: "", done: false }])}><Plus className="h-4 w-4" /> Add a line</Button>
          </div>
          <FileThumbs files={files} onRemove={(p) => setFiles(files.filter((x) => x !== p))} />
          <PictureButton pdf label="Add pictures or a PDF" onAdded={(p) => setFiles((x) => [...x, ...p].slice(0, 10))} />
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="it-save" className={PRIMARY} disabled={busy || !f.title.trim() || (f.kind === "Feature" && f.decision === "No" && !f.decisionReason.trim())} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {item ? "Save" : "Add"}</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
