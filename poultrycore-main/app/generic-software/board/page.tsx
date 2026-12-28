"use client"

// Development board (migration 737): tasks, bugs, feature requests and improvements from Backlog to
// Done, by drag and drop or as a list, and the sprints they are worked in.

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { PlusCircle, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, Loading, NativeSelect, PRIMARY, PriorityBadge, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed, Views } from "@/components/generic/software/lifecycle-bits"
import { ItemDialog } from "@/components/generic/software/item-dialog"
import { SprintPanel } from "@/components/generic/software/sprint-panel"
import { ItemFacts, ItemRows, ItemStageBadge, KindBadge, useWorkLookups } from "@/components/generic/software/work-bits"
import { getBoard, moveBoardItem, type BoardItem } from "@/lib/api/generic-software-work"
import { byPressing, ITEM_KINDS, ITEM_STAGES, itemStageOf, matchesBoard, NO_FILTER, type BoardFilter, type ItemKind, type ItemStage } from "@/lib/generic/software-work"
import { cn } from "@/lib/utils"

export default function BoardPage() { return <Suspense fallback={null}><Board /></Suspense> }

function Board() {
  const router = useRouter()
  const params = useSearchParams()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const { work, reload: reloadWork } = useWorkLookups()
  const [items, setItems] = useState<BoardItem[] | null>(null)
  const [failed, setFailed] = useState("")
  const [days, setDays] = useState(30)
  const [show, setShow] = useState<"board" | "list" | "sprints">(params.get("view") === "sprints" ? "sprints" : "board")
  const [f, setF] = useState<BoardFilter>({ ...NO_FILTER, product: params.get("product") ?? "" })
  const [drag, setDrag] = useState<BoardItem | null>(null)
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)

  const load = useCallback(() => { getBoard(days).then((x) => { setItems(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the board")) }, [days])
  useEffect(() => { load() }, [load])
  const shown = useMemo(() => (items ?? []).filter((i) => matchesBoard(i, f)).sort(byPressing), [items, f])
  const labels = useMemo(() => [...new Set((items ?? []).flatMap((i) => i.labels))].sort(), [items])
  const filtered = Object.values(f).some(Boolean)

  const drop = async (to: ItemStage) => {
    const i = drag
    setDrag(null)
    if (!i || i.stage === to) return
    setItems((all) => all?.map((x) => (x.itemId === i.itemId ? { ...x, stage: to } : x)) ?? null)
    try { await moveBoardItem(i.itemId, to); toast({ title: `${i.number} moved to ${itemStageOf(to).label}` }) }
    catch (e: any) { toast({ title: "Not moved", description: e?.message, variant: "destructive" }) }
    load()
  }

  return (
    <SoftwareShell title="Development board" subtitle="What the team is building and fixing."
      actions={rights.addWork && <Button id="new-item" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> Add to the board</Button>}>
      <Views value={show} onChange={setShow} views={[{ key: "board", label: "Board" }, { key: "list", label: "List" }, { key: "sprints", label: "Sprints" }]} />

      {show === "sprints" ? <SprintPanel onChanged={() => { load(); reloadWork() }} onOpen={(id) => { setF({ ...NO_FILTER, sprint: String(id) }); setDays(365); setShow("board") }} /> : <>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1"><Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" /><Input className="bg-white pl-8" placeholder="Find an item" value={f.find} onChange={(e) => setF({ ...f, find: e.target.value })} /></div>
          <Pick label="Product" value={f.product} onChange={(product) => setF({ ...f, product })} all="All products" options={(lookups?.products ?? []).map((p) => [String(p.productId), p.name])} />
          <Pick label="Person" value={f.person} onChange={(person) => setF({ ...f, person })} all="Everyone" options={[["none", "Nobody yet"], ...(lookups?.staff ?? []).map((s) => [String(s.staffId), s.name + (s.isMe ? " (me)" : "")] as [string, string])]} />
          <Pick label="Sprint" value={f.sprint} onChange={(sprint) => setF({ ...f, sprint })} all="All sprints" options={[["none", "No sprint"], ...(work?.sprints ?? []).map((s) => [String(s.sprintId), s.name] as [string, string])]} />
          <Pick label="Type" value={f.kind} onChange={(kind) => setF({ ...f, kind })} all="All types" options={(Object.keys(ITEM_KINDS) as ItemKind[]).map((k) => [k, ITEM_KINDS[k].label])} />
          {labels.length > 0 && <Pick label="Label" value={f.label} onChange={(label) => setF({ ...f, label })} all="All labels" options={labels.map((l) => [l, l])} />}
          <NativeSelect className="w-auto" value={String(days)} onChange={(v) => setDays(Number(v))}><option value="30">Done: last 30 days</option><option value="90">Done: last 90 days</option><option value="365">Done: last year</option></NativeSelect>
          {filtered && <Button variant="ghost" onClick={() => setF(NO_FILTER)}>Clear</Button>}
        </div>

        {failed ? <Failed message={failed} onRetry={load} /> : items === null ? <Loading /> : items.length === 0 ? (
          <Card title="Nothing on the board yet"><p className="text-sm text-slate-600">Add a task, a bug or something a customer asked for. A support ticket can also become a bug here, from the ticket's own page.</p></Card>
        ) : show === "list" ? <Card><ItemRows items={shown} empty="Nothing matches." /></Card> : (
          <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
            {ITEM_STAGES.map((st) => {
              const cards = shown.filter((i) => i.stage === st.key), canDrop = !!drag && drag.stage !== st.key
              return (
                <section key={st.key} aria-label={st.label} onDragOver={(e) => { if (canDrop) e.preventDefault() }} onDrop={() => drop(st.key)} className={cn("min-w-0 space-y-2 rounded-lg border bg-white p-2 md:min-h-[160px]", canDrop && "bg-violet-50/50 ring-2 ring-violet-300")}>
                  <div className="flex items-center justify-between px-1"><ItemStageBadge stage={st.key} /><span className="text-xs tabular-nums text-slate-500">{cards.length}</span></div>
                  <p className="px-1 text-xs text-slate-500">{st.hint}</p>
                  {cards.map((i) => (
                    <Link key={i.itemId} href={`/generic-software/board/${i.itemId}`} draggable={rights.editWork} onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)}
                      className={cn("block space-y-1 rounded-md border bg-white p-2 text-sm hover:border-violet-300 hover:shadow-sm", (i.late || i.blockedReason) && "border-rose-300")}>
                      <div className="flex flex-wrap items-center gap-1"><span className="mr-auto font-medium text-slate-900">{i.number}</span><KindBadge kind={i.kind} />{(i.priority === "Urgent" || i.priority === "High") && <PriorityBadge priority={i.priority} />}</div>
                      <div className="line-clamp-3 break-words text-slate-800">{i.title}</div>
                      {i.productName && <div className="truncate text-xs text-slate-500">{i.productName}</div>}
                      <div className="text-xs text-slate-500">{i.staffName ?? "Nobody yet"}</div>
                      <ItemFacts i={i} />
                      {i.labels.length > 0 && <div className="flex flex-wrap gap-1">{i.labels.map((l) => <span key={l} className="rounded bg-slate-100 px-1.5 text-xs text-slate-600">{l}</span>)}</div>}
                    </Link>))}
                </section>
              )
            })}
          </div>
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
