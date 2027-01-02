"use client"

// Tasks (migration 737; called the development board until 30 Dec 2026): tasks, bugs, feature requests and improvements from Backlog to
// Done, by drag and drop or as a list, and the sprints they are worked in.

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import { useRouter, useSearchParams } from "next/navigation"
import { Ban, ClipboardCheck, Lightbulb, PlusCircle, Search, XCircle } from "lucide-react"
import { Chip, Panel } from "@/components/generic/work/work-ui"
import { TaskColumns } from "@/components/generic/work/task-board"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, Loading, NativeSelect, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed, Views } from "@/components/generic/software/lifecycle-bits"
import { ItemDialog } from "@/components/generic/software/item-dialog"
import { SprintPanel } from "@/components/generic/software/sprint-panel"
import { ItemRows, useTaskRights, useWorkLookups } from "@/components/generic/software/work-bits"
import { getBoard, moveBoardItem, type BoardItem } from "@/lib/api/generic-software-work"
import { byPressing, ITEM_KINDS, ITEM_STAGES, itemStageOf, matchesBoard, NO_FILTER, type BoardFilter, type ItemKind, type ItemStage } from "@/lib/generic/software-work"
import { forManager } from "@/lib/generic/tasks"

const LOOK = { Backlog: "slate", ToDo: "sky", InProgress: "amber", Review: "violet", Testing: "teal", Done: "emerald" } as const

export default function BoardPage() { return <Suspense fallback={null}><Board /></Suspense> }

function Board() {
  const router = useRouter()
  const params = useSearchParams()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const may = useTaskRights()
  const { lookups } = useSoftwareLookups()
  const { work, reload: reloadWork } = useWorkLookups()
  const [items, setItems] = useState<BoardItem[] | null>(null)
  const [failed, setFailed] = useState("")
  const [days, setDays] = useState(30)
  const [show, setShow] = useState<"board" | "list" | "manager" | "sprints">(params.get("view") === "sprints" ? "sprints" : params.get("view") === "manager" ? "manager" : "board")
  const [f, setF] = useState<BoardFilter>({ ...NO_FILTER, product: params.get("product") ?? "" })
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)

  const load = useCallback(() => { getBoard(days).then((x) => { setItems(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the tasks")) }, [days])
  useEffect(() => { load() }, [load])
  const shown = useMemo(() => (items ?? []).filter((i) => i.approval !== "Rejected" && matchesBoard(i, f)).sort(byPressing), [items, f])
  // 758: what waits for the owner, an admin or the lead of a software.
  const manager = !!may?.tasks && (may.isAdmin || may.leadOf.length > 0)
  const look = useMemo(() => forManager([...(items ?? [])].sort(byPressing), may), [items, may])
  const waiting = look.review.length + look.ideas.length + look.blocked.filter((i) => !look.ideas.includes(i)).length
  const labels = useMemo(() => [...new Set((items ?? []).flatMap((i) => i.labels))].sort(), [items])
  const filtered = Object.values(f).some(Boolean)

  const drop = async (i: BoardItem, to: ItemStage) => {
    setItems((all) => all?.map((x) => (x.itemId === i.itemId ? { ...x, stage: to } : x)) ?? null)
    try { await moveBoardItem(i.itemId, to); toast({ title: `${i.number} moved to ${itemStageOf(to).label}` }) }
    catch (e: any) { toast({ title: "Not moved", description: e?.message, variant: "destructive" }) }
    load()
  }

  return (
    <SoftwareShell title="Tasks" subtitle="What has to be built or fixed, who does it, and by when."
      actions={rights.addWork && <Button id="new-item" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> New task</Button>}>
      <Views value={show} onChange={setShow} views={[{ key: "board", label: "Board" }, { key: "list", label: "List" }, ...(manager ? [{ key: "manager" as const, label: "For the manager", count: waiting }] : []), { key: "sprints", label: "Sprints" }]} />

      {show === "sprints" ? <SprintPanel onChanged={() => { load(); reloadWork() }} onOpen={(id) => { setF({ ...NO_FILTER, sprint: String(id) }); setDays(365); setShow("board") }} /> : show === "manager" && manager ? (failed ? <Failed message={failed} onRetry={load} /> : items === null ? <Loading /> : <div id="for-manager" className="space-y-4">
        {may.approval && <Panel icon={ClipboardCheck} tone="violet" title="Ready to be checked" hint="Open one to approve it or send it back." actions={<Chip tone="violet">{look.review.length}</Chip>}><ItemRows items={look.review} empty="Nothing is waiting for your approval." /></Panel>}
        <Panel icon={Lightbulb} tone="amber" title="Own ideas" hint="Somebody started this by themselves, and nobody has said yes yet." actions={<Chip tone="amber">{look.ideas.length}</Chip>}><ItemRows items={look.ideas} empty="No new ideas." /></Panel>
        <Panel icon={Ban} tone="rose" title="Blocked" hint="Somebody needs help to go on." actions={<Chip tone="rose">{look.blocked.length}</Chip>}><ItemRows items={look.blocked} empty="Nobody is stuck." end={(i) => <span className="w-full text-xs text-rose-700">{i.staffName ? `${i.staffName}: ` : ""}{i.blockedReason}</span>} /></Panel>
        {look.rejected.length > 0 && <Panel icon={XCircle} tone="slate" title="Rejected" actions={<Chip>{look.rejected.length}</Chip>}><ItemRows items={look.rejected} empty="" /></Panel>}
      </div>) : <>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1"><Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" /><Input className="bg-white pl-8" placeholder="Find a task" value={f.find} onChange={(e) => setF({ ...f, find: e.target.value })} /></div>
          <Pick label="Product" value={f.product} onChange={(product) => setF({ ...f, product })} all="All products" options={(lookups?.products ?? []).map((p) => [String(p.productId), p.name])} />
          <Pick label="Person" value={f.person} onChange={(person) => setF({ ...f, person })} all="Everyone" options={[["none", "Nobody yet"], ...(lookups?.staff ?? []).map((s) => [String(s.staffId), s.name + (s.isMe ? " (me)" : "")] as [string, string])]} />
          <Pick label="Sprint" value={f.sprint} onChange={(sprint) => setF({ ...f, sprint })} all="All sprints" options={[["none", "No sprint"], ...(work?.sprints ?? []).map((s) => [String(s.sprintId), s.name] as [string, string])]} />
          <Pick label="Type" value={f.kind} onChange={(kind) => setF({ ...f, kind })} all="All types" options={(Object.keys(ITEM_KINDS) as ItemKind[]).map((k) => [k, ITEM_KINDS[k].label])} />
          {labels.length > 0 && <Pick label="Label" value={f.label} onChange={(label) => setF({ ...f, label })} all="All labels" options={labels.map((l) => [l, l])} />}
          <NativeSelect className="w-auto" value={String(days)} onChange={(v) => setDays(Number(v))}><option value="30">Done: last 30 days</option><option value="90">Done: last 90 days</option><option value="365">Done: last year</option></NativeSelect>
          {filtered && <Button variant="ghost" onClick={() => setF(NO_FILTER)}>Clear</Button>}
        </div>

        {failed ? <Failed message={failed} onRetry={load} /> : items === null ? <Loading /> : items.length === 0 ? (
          <Card title="No tasks yet"><p className="text-sm text-slate-600">Add a task, a bug or something a customer asked for. A support ticket can also become a task here, from the ticket's own page.</p></Card>
        ) : show === "list" ? <Card><ItemRows items={shown} empty="Nothing matches." /></Card> : (
          <TaskColumns columns={ITEM_STAGES.map((st) => ({ key: st.key, label: st.label, hint: st.hint, look: LOOK[st.key], has: (i: BoardItem) => i.stage === st.key }))} items={shown} me={may?.staffId ?? null} className="md:grid-cols-3 2xl:grid-cols-6"
            mayMove={() => rights.editWork} onMove={drop} onOpen={(i) => router.push(`/generic-software/board/${i.itemId}`)} />
        )}
      </>}
      <ItemDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} work={work} start={{ productId: f.product, sprintId: f.sprint === "none" ? "" : f.sprint }} onSaved={() => { setAdding(false); load(); reloadWork() }} />
    </SoftwareShell>
  )
}

function Pick({ label, value, onChange, all, options }: { label: string; value: string; onChange: (v: string) => void; all: string; options: [string, string][] }) {
  return (
    <label><span className="sr-only">{label}</span>
      <NativeSelect className="w-auto max-w-[170px]" value={value} onChange={onChange}><option value="">{all}</option>{options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></label>
  )
}
