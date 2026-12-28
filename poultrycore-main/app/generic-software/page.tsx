"use client"

// Support desk (migration 735): every open ticket as a board (one column per stage; drag a card
// on, or open it) or as a list, with the late, unassigned and "mine" views.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AlertTriangle, KanbanSquare, List, PlusCircle, Search, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, ClockText, fmtMoment, Loading, NativeSelect, PRIMARY, PriorityBadge, SoftwareShell, StageBadge, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { TicketDialog } from "@/components/generic/software/ticket-dialog"
import { getSoftwareTickets, moveSoftwareTicket, type SoftwareTicketCard } from "@/lib/api/generic-software"
import { byUrgency, inView, isLate, isOpen, nextStages, STAGES, stageOf, type TicketStage, type TicketView } from "@/lib/generic/software"
import { cn } from "@/lib/utils"

const VIEWS: { key: TicketView; label: string }[] = [
  { key: "all", label: "All" }, { key: "mine", label: "My tickets" }, { key: "late", label: "Late" }, { key: "unassigned", label: "Not assigned" },
]
const BOARD = STAGES.filter((s) => s.key !== "Closed")

export default function SupportDeskPage() {
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [tickets, setTickets] = useState<SoftwareTicketCard[] | null>(null)
  const [failed, setFailed] = useState("")
  const [days, setDays] = useState(30)
  const [view, setView] = useState<TicketView>("all")
  const [asList, setAsList] = useState(false)
  const [find, setFind] = useState("")
  const [product, setProduct] = useState("")
  const [drag, setDrag] = useState<SoftwareTicketCard | null>(null)
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)

  const load = useCallback(() => {
    getSoftwareTickets(days).then((t) => { setTickets(t); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the tickets"))
  }, [days])
  useEffect(() => { load() }, [load])

  const mine = useMemo(() => (lookups?.staff ?? []).filter((s) => s.isMe).map((s) => s.staffId), [lookups])
  const found = useMemo(() => {
    const q = find.trim().toLowerCase()
    return (tickets ?? []).filter((t) => (!product || String(t.productId ?? "") === product)
      && (!q || [t.ticketNumber, t.subject, t.customerName, t.staffName, t.productName, t.type].some((x) => (x ?? "").toLowerCase().includes(q))))
  }, [tickets, find, product])
  const shown = useMemo(() => found.filter((t) => inView(t, view, mine)).sort(byUrgency), [found, view, mine])
  const count = (v: TicketView) => found.filter((t) => isOpen(t.stage) && inView(t, v, mine)).length
  const late = found.filter(isLate).length
  const rated = found.filter((t) => t.rating != null)

  const drop = async (to: TicketStage) => {
    const t = drag
    setDrag(null)
    if (!t || t.stage === to) return
    if (!nextStages(t.stage).includes(to)) {
      toast({ title: "Not that way", description: `From ${stageOf(t.stage).label} it can go to: ${nextStages(t.stage).map((s) => stageOf(s).label).join(", ")}.`, variant: "destructive" })
      return
    }
    // Reopening needs a reason, which is asked on the ticket's own page.
    if (to === "Reopened") { router.push(`/generic-software/tickets/${t.ticketId}?reopen=1`); return }
    try {
      await moveSoftwareTicket(t.ticketId, to)
      toast({ title: `${t.ticketNumber} is now ${stageOf(to).label.toLowerCase()}` })
    } catch (e: any) { toast({ title: "Not moved", description: e?.message, variant: "destructive" }) }
    load()
  }

  return (
    <SoftwareShell title="Support desk" subtitle="Every question and problem your customers send, until it is solved."
      actions={rights.addClients && <Button id="new-ticket" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> New ticket</Button>}>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg border bg-white p-1" role="group" aria-label="Which tickets">
          {VIEWS.map((v) => (
            <button key={v.key} onClick={() => setView(v.key)} aria-pressed={view === v.key}
              className={cn("rounded-md px-3 py-1.5 text-sm", view === v.key ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100")}>
              {v.label} <span className="tabular-nums opacity-70">{count(v.key)}</span>
            </button>
          ))}
        </div>
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="bg-white pl-8" placeholder="Find a ticket, customer or person" value={find} onChange={(e) => setFind(e.target.value)} />
        </div>
        <NativeSelect className="w-auto max-w-[180px]" value={product} onChange={setProduct}>
          <option value="">All products</option>
          {lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}
        </NativeSelect>
        <NativeSelect className="w-auto" value={String(days)} onChange={(v) => setDays(Number(v))}>
          <option value="30">Finished: last 30 days</option>
          <option value="90">Finished: last 90 days</option>
          <option value="365">Finished: last year</option>
        </NativeSelect>
        <Button variant="outline" onClick={() => setAsList(!asList)}>
          {asList ? <><KanbanSquare className="h-4 w-4" /> Board</> : <><List className="h-4 w-4" /> List</>}
        </Button>
      </div>

      {(late > 0 || rated.length > 0) && (
        <div className="flex flex-wrap gap-4 text-sm">
          {late > 0 && <span className="inline-flex items-center gap-1 font-medium text-rose-700"><AlertTriangle className="h-4 w-4" /> {late} past the target time</span>}
          {rated.length > 0 && <span className="inline-flex items-center gap-1 text-slate-600"><Star className="h-4 w-4 text-amber-500" /> {(rated.reduce((s, t) => s + (t.rating ?? 0), 0) / rated.length).toFixed(1)} of 5 from {rated.length} rating{rated.length === 1 ? "" : "s"}</span>}
        </div>
      )}
      {view === "mine" && lookups && mine.length === 0 && (
        <p className="text-sm text-slate-600">Your login is not connected to a person on the Staff page, so no ticket can be yours yet.</p>
      )}

      {failed ? (
        <Card><p className="text-sm text-rose-700">{failed}</p><Button variant="outline" onClick={load}>Try again</Button></Card>
      ) : tickets === null ? <Loading /> : tickets.length === 0 ? (
        <Card title="No tickets yet">
          <p className="text-sm text-slate-600">When a customer calls or writes with a question or a problem, open a ticket. Everyone then sees who is on it and how long the customer has waited.</p>
        </Card>
      ) : asList ? (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-left text-xs text-slate-500"><tr><th className="py-1 pr-3">Ticket</th><th className="pr-3">Customer</th><th className="pr-3">Type</th><th className="pr-3">Priority</th><th className="pr-3">Stage</th><th className="pr-3">With</th><th className="pr-3">Opened</th><th>Target</th></tr></thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.ticketId} className="border-t align-top">
                    <td className="max-w-[280px] py-2 pr-3"><Link className="text-violet-700 hover:underline" href={`/generic-software/tickets/${t.ticketId}`}><b>{t.ticketNumber}</b> {t.subject}</Link></td>
                    <td className="pr-3 pt-2">{t.customerName}</td><td className="pr-3 pt-2">{t.type}</td>
                    <td className="pr-3 pt-2"><PriorityBadge priority={t.priority} /></td><td className="pr-3 pt-2"><StageBadge stage={t.stage} /></td>
                    <td className="pr-3 pt-2">{t.staffName ?? "Nobody"}</td><td className="whitespace-nowrap pr-3 pt-2">{fmtMoment(t.openedAt)}</td><td className="pt-2"><ClockText ticket={t} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length === 0 && <p className="py-4 text-sm text-slate-500">No ticket matches.</p>}
          </div>
        </Card>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
            {BOARD.map((st) => {
              const cards = shown.filter((t) => t.stage === st.key)
              const canDrop = !!drag && nextStages(drag.stage).includes(st.key)
              return (
                <section key={st.key} aria-label={st.label} onDragOver={(e) => { if (canDrop) e.preventDefault() }} onDrop={() => drop(st.key)}
                  className={cn("space-y-2 rounded-lg border bg-white p-2 md:min-h-[160px]", canDrop && "bg-violet-50/50 ring-2 ring-violet-400", drag && !canDrop && drag.stage !== st.key && "opacity-60")}>
                  <div className="flex items-center justify-between px-1"><StageBadge stage={st.key} /><span className="text-xs tabular-nums text-slate-500">{cards.length}</span></div>
                  <p className="px-1 text-xs text-slate-500">{st.hint}</p>
                  {cards.map((t) => (
                    <Link key={t.ticketId} href={`/generic-software/tickets/${t.ticketId}`} draggable={rights.editClients} onDragStart={() => setDrag(t)} onDragEnd={() => setDrag(null)}
                      className={cn("block space-y-1 rounded-md border bg-white p-2 text-sm hover:border-violet-300 hover:shadow-sm", isLate(t) && "border-rose-300")}>
                      <div className="flex items-center justify-between gap-1"><span className="font-medium text-slate-900">{t.ticketNumber}</span><PriorityBadge priority={t.priority} /></div>
                      <div className="line-clamp-2 text-slate-800">{t.subject}</div>
                      <div className="truncate text-xs text-slate-500">{t.customerName}{t.productName ? `, ${t.productName}` : ""}</div>
                      <div className="text-xs text-slate-500">{t.staffName ? `With ${t.staffName}` : "Not assigned"}</div>
                      <ClockText ticket={t} />
                    </Link>
                  ))}
                </section>
              )
            })}
          </div>
          {shown.some((t) => t.stage === "Closed") && (
            <Card title={`Closed in the last ${days} days`}>
              <ul className="divide-y">
                {shown.filter((t) => t.stage === "Closed").map((t) => (
                  <li key={t.ticketId} className="flex flex-wrap items-center gap-x-3 py-1.5 text-sm">
                    <Link className="text-violet-700 hover:underline" href={`/generic-software/tickets/${t.ticketId}`}>{t.ticketNumber}</Link>
                    <span className="min-w-[160px] flex-1">{t.subject}, <span className="text-slate-500">{t.customerName}</span></span>
                    <span className="text-xs text-slate-500">{t.duplicateOfId ? "Duplicate" : t.rating ? `${t.rating} of 5` : "Not rated"}</span>
                    <span className="text-xs text-slate-500">{fmtMoment(t.closedAt)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      <TicketDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} onSaved={(id) => { setAdding(false); router.push(`/generic-software/tickets/${id}`) }} />
    </SoftwareShell>
  )
}
