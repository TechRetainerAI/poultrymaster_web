"use client"

// Onboarding (migration 736): every client being started on a product, and the checklists.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useKeptForm, useKeptState } from "@/lib/generic/form-return"
import { useRouter } from "next/navigation"
import { ArrowDown, ArrowUp, ListChecks, Loader2, Pencil, Plus, PlusCircle, Save, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, F, Loading, NativeSelect, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AddSelect } from "@/components/generic/software/quick-add"
import { Failed, OnboardingRows, Views } from "@/components/generic/software/lifecycle-bits"
import { OnboardingDialog } from "@/components/generic/software/onboarding-dialog"
import { deleteChecklist, getChecklists, getOnboardings, saveChecklist, type Checklist, type ChecklistStep, type Onboarding } from "@/lib/api/generic-software-lifecycle"
import { cn } from "@/lib/utils"

type View = "running" | "blocked" | "late" | "closed" | "checklists"
const running = (o: Onboarding) => o.stage === "InProgress" || o.stage === "Live"
const MATCH: Record<Exclude<View, "checklists">, (o: Onboarding) => boolean> = {
  running, blocked: (o) => running(o) && !!o.blockedReason, late: (o) => running(o) && (o.late || o.stepsLate > 0), closed: (o) => !running(o),
}
const EMPTY: Record<Exclude<View, "checklists">, string> = {
  running: "Nobody is being started now. Press “Start one” when a customer signs up.", blocked: "Nothing is blocked.", late: "Nothing is late.", closed: "None finished yet.",
}

export default function OnboardingPage() {
  const router = useRouter()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [list, setList] = useState<Onboarding[] | null>(null)
  const [checklists, setChecklists] = useState<Checklist[]>([])
  const [failed, setFailed] = useState("")
  const [view, setView] = useState<View>("running")
  const [search, setSearch] = useState("")
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)
  const [edit, setEdit] = useState<Checklist | null>(null)
  useKeptState("page:checklist", edit, setEdit)
  const [remove, setRemove] = useState<Checklist | null>(null)
  const load = useCallback(() => {
    Promise.all([getOnboardings(), getChecklists()]).then(([o, c]) => { setList(o); setChecklists(c); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the onboardings"))
  }, [])
  useEffect(() => { load() }, [load])
  const shown = useMemo(() => {
    if (!list || view === "checklists") return []
    const q = search.trim().toLowerCase()
    return list.filter(MATCH[view]).filter((o) => !q || [o.number, o.customerName, o.productName, o.managerName].some((x) => x?.toLowerCase().includes(q)))
  }, [list, view, search])
  const count = (v: Exclude<View, "checklists">) => list?.filter(MATCH[v]).length

  return (
    <SoftwareShell title="Onboarding" subtitle="From the first call to a customer who uses your software every day."
      actions={rights.addClients && <Button id="on-new" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> Start one</Button>}>
      {failed ? <Failed message={failed} onRetry={load} /> : !list ? <Loading /> : <>
        <div className="flex flex-wrap items-center gap-2">
          <Views value={view} onChange={setView} views={[{ key: "running", label: "Running", count: count("running") }, { key: "blocked", label: "Blocked", count: count("blocked") }, { key: "late", label: "Late", count: count("late") }, { key: "closed", label: "Closed", count: count("closed") }, { key: "checklists", label: "Checklists" }]} />
          {view !== "checklists" && <Input aria-label="Search" className="w-full bg-white sm:w-64" placeholder="Customer, product or number" value={search} onChange={(e) => setSearch(e.target.value)} />}
        </div>
        {view === "checklists" ? (
          <Card title="Checklists" actions={rights.addClients && <Button id="ck-new" size="sm" variant="outline" onClick={() => setEdit({ checklistId: 0, name: "", productId: null, productName: null, steps: checklists[0]?.steps ?? [] })}><Plus className="h-4 w-4" /> New checklist</Button>}>
            <p className="text-sm text-slate-600">The steps every new customer goes through. Make one per product if they differ. Changing a checklist does not change onboardings already started.</p>
            <ul className="divide-y text-sm">
              {checklists.map((c) => (
                <li key={c.checklistId} className="flex items-start gap-2 py-2.5">
                  <div className="min-w-0 flex-1"><div className="font-medium text-slate-900">{c.name}{c.productName && <span className="font-normal text-slate-500">, for {c.productName}</span>}</div><div className="text-slate-600">{c.steps.map((s) => s.title).join(", ")}</div></div>
                  {c.checklistId > 0 && rights.editClients && <Button size="icon" variant="ghost" title={`Change ${c.name}`} onClick={() => setEdit(c)}><Pencil className="h-4 w-4" /></Button>}
                  {c.checklistId > 0 && rights.deleteClients && <Button size="icon" variant="ghost" title={`Delete ${c.name}`} onClick={() => setRemove(c)}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
                </li>
              ))}
            </ul>
          </Card>
        ) : <Card>{shown.length === 0 ? <p className="text-sm text-slate-500">{search ? "Nothing matches your search." : EMPTY[view]}</p> : <OnboardingRows list={shown} />}</Card>}
      </>}
      <OnboardingDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} onSaved={(id) => { setAdding(false); router.push(`/generic-software/onboarding/${id}`) }} />
      <ChecklistDialog checklist={edit} products={lookups?.products ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />
      <ConfirmDeleteDialog open={!!remove} onOpenChange={(o) => !o && setRemove(null)} title={`Delete ${remove?.name ?? ""}?`} onConfirm={() => deleteChecklist(remove!.checklistId)} onSuccess={() => { setRemove(null); load() }} />
    </SoftwareShell>
  )
}

function ChecklistDialog({ checklist, products, onClose, onSaved }: { checklist: Checklist | null; products: { productId: number; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast()
  const [name, setName] = useState("")
  const [productId, setProductId] = useState("")
  const [steps, setSteps] = useState<ChecklistStep[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (checklist) { setName(checklist.name); setProductId(checklist.productId ? String(checklist.productId) : ""); setSteps(checklist.steps) } }, [checklist])
  useKeptForm("checklist", !!checklist, { name, productId, steps }, (k) => { setName(k.name); setProductId(k.productId); setSteps(k.steps) })
  const set = (i: number, s: Partial<ChecklistStep>) => setSteps(steps.map((x, j) => (j === i ? { ...x, ...s } : s.kind && x.kind === s.kind ? { ...x, kind: null } : x)))
  const move = (i: number, by: number) => { const a = [...steps]; const [x] = a.splice(i, 1); a.splice(i + by, 0, x); setSteps(a) }
  const save = async () => {
    setBusy(true)
    try { await saveChecklist({ checklistId: checklist?.checklistId || null, name, productId: productId ? Number(productId) : null, steps }); toast({ title: "Checklist saved" }); onSaved() }
    catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={!!checklist} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-3xl")}>
        <DialogHeader><FormDialogTitle icon={ListChecks} color="purple">{checklist?.checklistId ? "Change the checklist" : "New checklist"}</FormDialogTitle><DialogDescription>“Days” counts from the start of the onboarding.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Name"><Input id="ck-name" value={name} onChange={(e) => setName(e.target.value)} /></F>
          <F label="For which product?"><AddSelect add="product" value={productId} onChange={setProductId}><option value="">Any product</option>{products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
        </div>
        <ul className="space-y-2">
          {steps.map((s, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 rounded-md border bg-white p-2">
              <Input aria-label={`Step ${i + 1}`} className="min-w-[180px] flex-1" value={s.title} onChange={(e) => set(i, { title: e.target.value })} />
              <Input aria-label={`Days for step ${i + 1}`} className="w-20" type="number" min="0" value={s.days} onChange={(e) => set(i, { days: Math.max(0, Number(e.target.value) || 0) })} />
              <div className="w-44"><NativeSelect value={s.kind ?? ""} onChange={(k) => set(i, { kind: (k || null) as ChecklistStep["kind"] })}><option value="">Ordinary step</option><option value="GoLive">The go-live</option><option value="SignOff">Customer signs off</option></NativeSelect></div>
              <Button size="icon" variant="ghost" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" title="Move down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" title="Remove this step" onClick={() => setSteps(steps.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4 text-rose-600" /></Button>
            </li>
          ))}
        </ul>
        <Button id="ck-add" variant="outline" onClick={() => setSteps([...steps, { title: "", days: steps.at(-1)?.days ?? 1, kind: null }])}><Plus className="h-4 w-4" /> Add a step</Button>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          <Button id="ck-save" className={PRIMARY} disabled={busy || !name.trim() || !steps.some((s) => s.title.trim())} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
