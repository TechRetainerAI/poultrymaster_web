"use client"

// Leads (migration 738): people and companies who may buy, from the first call to won or lost, by
// drag and drop or as a list, with the follow-ups that are due.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { PlusCircle, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, Loading, NativeSelect, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed, Views } from "@/components/generic/software/lifecycle-bits"
import { LeadBadge, LeadRows, NextStep, useSalesLookups } from "@/components/generic/software/sales-bits"
import { LeadDialog } from "@/components/generic/software/lead-dialog"
import { actOnLead, getLeads, type Lead } from "@/lib/api/generic-software-sales"
import { byFollowUp, followUpOf, isOpenLead, LEAD_STAGES, leadStageOf, LOST_REASONS, matchesLead, NO_LEAD_FILTER, type LeadStage } from "@/lib/generic/software-sales"
import { fmtMoney } from "@/lib/currency"
import { addDaysIso, companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

type Show = "board" | "due" | "list" | "won" | "lost"

export default function LeadsPage() {
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const { sales } = useSalesLookups()
  const [leads, setLeads] = useState<Lead[] | null>(null)
  const [failed, setFailed] = useState("")
  const [days, setDays] = useState(90)
  const [show, setShow] = useState<Show>("board")
  const [f, setF] = useState(NO_LEAD_FILTER)
  const [drag, setDrag] = useState<Lead | null>(null)
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)
  const load = useCallback(() => { getLeads(days).then((x) => { setLeads(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the leads")) }, [days])
  useEffect(() => { load() }, [load])

  const today = companyToday()
  const shown = useMemo(() => (leads ?? []).filter((l) => matchesLead(l, f)).sort(byFollowUp), [leads, f])
  const sources = useMemo(() => [...new Set((leads ?? []).map((l) => l.source).filter(Boolean) as string[])].sort(), [leads])
  const open = shown.filter((l) => isOpenLead(l.stage)), won = shown.filter((l) => l.stage === "Won"), lost = shown.filter((l) => l.stage === "Lost")
  const at = (l: Lead) => followUpOf(l.followUpDate, today, addDaysIso(today, 7))
  const due = open.filter((l) => at(l) === "Late" || at(l) === "Today"), soon = open.filter((l) => at(l) === "Soon"), none = open.filter((l) => at(l) === "None")
  const value = (x: Lead[]) => x.reduce((a, l) => a + (l.expectedValue ?? 0), 0)
  const closedText = days === 365 ? "last year" : `last ${days} days`

  const drop = async (to: LeadStage) => {
    const l = drag
    setDrag(null)
    if (!l || l.stage === to) return
    setLeads((all) => all?.map((x) => (x.leadId === l.leadId ? { ...x, stage: to } : x)) ?? null)
    try { await actOnLead(l.leadId, "move", { stage: to }); toast({ title: `${l.company} moved to ${leadStageOf(to).label}` }) }
    catch (e: any) { toast({ title: "Not moved", description: e?.message, variant: "destructive" }) }
    load()
  }

  return (
    <SoftwareShell title="Leads" subtitle="People you offer software you have already built. When they buy it, they become a customer."
      actions={rights.addClients && <Button id="new-lead" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> New lead</Button>}>
      <Views value={show} onChange={setShow} views={[{ key: "board", label: "Board" }, { key: "due", label: "Follow-ups", count: due.length }, { key: "list", label: "List", count: open.length }, { key: "won", label: "Won", count: won.length }, { key: "lost", label: "Lost", count: lost.length }]} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1"><Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" /><Input aria-label="Find a lead" className="bg-white pl-8" placeholder="Find a lead" value={f.find} onChange={(e) => setF({ ...f, find: e.target.value })} /></div>
        <NativeSelect className="w-auto max-w-[170px]" value={f.person} onChange={(person) => setF({ ...f, person })}><option value="">Everyone</option><option value="none">Nobody yet</option>{lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}{s.isMe ? " (me)" : ""}</option>)}</NativeSelect>
        <NativeSelect className="w-auto max-w-[170px]" value={f.product} onChange={(product) => setF({ ...f, product })}><option value="">All software</option>{(leads ?? []).some((l) => !l.productId) && <option value="none">No software chosen</option>}{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</NativeSelect>
        {sources.length > 0 && <NativeSelect className="w-auto max-w-[170px]" value={f.source} onChange={(source) => setF({ ...f, source })}><option value="">From anywhere</option>{sources.map((s) => <option key={s}>{s}</option>)}</NativeSelect>}
        {(show === "won" || show === "lost") && <NativeSelect className="w-auto" value={String(days)} onChange={(v) => setDays(Number(v))}><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last year</option></NativeSelect>}
        {Object.values(f).some(Boolean) && <Button variant="ghost" onClick={() => setF(NO_LEAD_FILTER)}>Clear</Button>}
      </div>

      {failed ? <Failed message={failed} onRetry={load} /> : leads === null ? <Loading /> : leads.length === 0 ? (
        <Card title="No leads yet"><p className="text-sm text-slate-600">Choose software you have built and add the people you want to offer it to, such as other shops like the one you made it for. Somebody who came to you and agreed the terms is a customer, not a lead. Give every lead a next step and a day, and the late ones show up under Follow-ups.</p></Card>
      ) : show === "due" ? <>
        <Card title={`Late and today (${due.length})`}><LeadRows list={due} empty="Nothing is late. Well done." /></Card>
        <Card title={`In the next 7 days (${soon.length})`}><LeadRows list={soon} empty="Nothing planned for the next 7 days." /></Card>
        {none.length > 0 && <Card title={`Without a follow-up date (${none.length})`}><LeadRows list={none} empty="" /></Card>}
      </> : show === "list" ? <Card><LeadRows list={open} empty="Nothing matches." /></Card>
      : show === "won" ? <Card title={`Won in the ${closedText}: ${won.length}${value(won) ? `, worth ${fmtMoney(value(won))}` : ""}`}><LeadRows list={won} empty="Nothing won in this time." /></Card>
      : show === "lost" ? <Card title={`Lost in the ${closedText}: ${lost.length}`}>
          {lost.length > 0 && <p className="text-sm text-slate-700">Why: {LOST_REASONS.map(([k, label]) => [label, lost.filter((l) => l.lostReason === k).length] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([label, n]) => `${label} (${n})`).join(", ")}</p>}
          <LeadRows list={lost} empty="Nothing lost in this time." /></Card>
      : <>
        <p className="text-sm text-slate-600">{open.length} open lead{open.length === 1 ? "" : "s"}{value(open) ? `, expected to be worth ${fmtMoney(value(open))}` : ""}.</p>
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
          {LEAD_STAGES.map((st) => {
            const cards = open.filter((l) => l.stage === st.key), canDrop = !!drag && drag.stage !== st.key
            return (
              <section key={st.key} aria-label={st.label} onDragOver={(e) => { if (canDrop) e.preventDefault() }} onDrop={() => drop(st.key)} className={cn("min-w-0 space-y-2 rounded-lg border bg-white p-2 md:min-h-[160px]", canDrop && "bg-violet-50/50 ring-2 ring-violet-200")}>
                <div className="flex items-center justify-between px-1"><LeadBadge stage={st.key} /><span className="text-xs tabular-nums text-slate-500">{cards.length}</span></div>
                <p className="px-1 text-xs text-slate-500">{value(cards) ? `Worth ${fmtMoney(value(cards))}` : st.hint}</p>
                {cards.map((l) => (
                  <Link key={l.leadId} href={`/generic-software/leads/${l.leadId}`} draggable={rights.editClients} onDragStart={() => setDrag(l)} onDragEnd={() => setDrag(null)}
                    className={cn("block space-y-1 rounded-md border bg-white p-2 text-sm hover:border-violet-300 hover:shadow-sm", at(l) === "Late" && "border-rose-300")}>
                    <div className="line-clamp-2 break-words font-medium text-slate-900">{l.company}</div>
                    <div className={cn("text-xs", l.productName ? "text-slate-600" : "text-amber-800")}>{[l.productName ?? "No software chosen", l.expectedValue != null && fmtMoney(l.expectedValue)].filter(Boolean).join(", ")}</div>
                    <div className="text-xs text-slate-500">{l.staffName ?? "Nobody yet"}</div>
                    {l.nextDemo && <div className="text-xs text-indigo-700">Demo {fmtBusinessDate(l.nextDemo.date, { day: "numeric", month: "short" })}{l.nextDemo.time ? `, ${l.nextDemo.time}` : ""}</div>}
                    <NextStep lead={l} />
                  </Link>))}
              </section>
            )
          })}
        </div>
      </>}
      <LeadDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} sales={sales} onSaved={(id) => { setAdding(false); router.push(`/generic-software/leads/${id}`) }} />
    </SoftwareShell>
  )
}
