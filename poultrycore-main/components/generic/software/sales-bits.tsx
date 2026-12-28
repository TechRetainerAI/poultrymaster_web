"use client"

// Pieces shared by the leads, quotes, resellers and win-back pages (migration 738).

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { CalendarClock } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { Pill } from "@/components/generic/software/software-shell"
import { getSalesLookups, type Demo, type Lead, type Quote, type SalesLookups } from "@/lib/api/generic-software-sales"
import { DEMO_RESULTS, followUpOf, isOpenLead, leadStageOf, QUOTE_STAGES, totalsText, type LeadStage, type QuoteStage } from "@/lib/generic/software-sales"
import { useListsChanged } from "@/lib/generic/software-lists"
import { fmtMoney } from "@/lib/currency"
import { addDaysIso, companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export function useSalesLookups(): { sales: SalesLookups | null; reload: () => void } {
  const [sales, setSales] = useState<SalesLookups | null>(null)
  const { toast } = useToast()
  const reload = useCallback(() => {
    getSalesLookups().then(setSales).catch((e) => toast({ title: "Could not load the lists", description: e?.message, variant: "destructive" }))
  }, [toast])
  useEffect(() => { reload() }, [reload])
  useListsChanged(reload)
  return { sales, reload }
}

export const LeadBadge = ({ stage }: { stage: LeadStage }) => <Pill tone={leadStageOf(stage).tone}>{leadStageOf(stage).label}</Pill>
export const QuoteBadge = ({ stage }: { stage: QuoteStage }) => <Pill tone={QUOTE_STAGES[stage].tone}>{QUOTE_STAGES[stage].label}</Pill>
export const DemoBadge = ({ demo }: { demo: Demo }) => <Pill tone={DEMO_RESULTS[demo.result].tone}>{DEMO_RESULTS[demo.result].label}</Pill>

/** Which software was shown to whom, when, and how it went. `names` says what the page itself does not already say. */
export function DemoRows({ list, names, empty, onOpen }: { list: Demo[]; names: "software" | "who"; empty: string; onOpen?: (d: Demo) => void }) {
  if (list.length === 0) return <p className="text-sm text-slate-500">{empty}</p>
  return (
    <ul className="divide-y text-sm">
      {list.map((d) => {
        const href = names === "software" ? d.productId && `/generic-software/products/${d.productId}` : d.customerId ? `/generic-software/clients/${d.customerId}` : `/generic-software/leads/${d.leadId}`
        const name = names === "software" ? d.productName ?? "Software not said" : d.company
        return (
          <li key={d.demoId} className="flex flex-wrap items-start gap-2 py-2">
            <div className="min-w-[180px] flex-1">
              {href ? <Link className="break-words font-medium text-violet-700 hover:underline" href={href}>{name}</Link> : <span className="text-amber-800">{name}</span>}
              {names === "who" && <span className="text-xs text-slate-500">{d.customerId ? " (customer)" : " (lead)"}</span>}
              <p className="text-slate-900">{fmtBusinessDate(d.date)}{d.time ? `, ${d.time}` : ""}, {d.mode === "Online" ? "online" : "in person"}</p>
              <p className="break-words text-xs text-slate-500">{[d.staffName && `Given by ${d.staffName}`, d.attendees && `with ${d.attendees}`, d.place].filter(Boolean).join(", ")}</p>
              {d.resultNote && <p className="break-words text-slate-700">{d.resultNote}</p>}
            </div>
            <DemoBadge demo={d} />{onOpen && <Button size="sm" variant="outline" onClick={() => onOpen(d)}>{d.result === "Planned" ? "How did it go?" : "Change"}</Button>}
          </li>)
      })}
    </ul>
  )
}

/** "Call Mrs Addo, late since 20 Dec" */
export function NextStep({ lead }: { lead: Pick<Lead, "nextStep" | "followUpDate" | "stage"> }) {
  if (!isOpenLead(lead.stage)) return null
  const today = companyToday(), f = followUpOf(lead.followUpDate, today, addDaysIso(today, 7)), on = fmtBusinessDate(lead.followUpDate, { day: "numeric", month: "short" })
  if (f === "None" && !lead.nextStep) return <span className="text-xs text-amber-700">No next step yet</span>
  return (
    <span className={cn("inline-flex items-start gap-1 text-xs", f === "Late" ? "font-medium text-rose-700" : f === "Today" ? "font-medium text-amber-800" : "text-slate-600")}>
      <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 break-words">{lead.nextStep || "Follow up"}{f === "Late" ? `, late since ${on}` : f === "Today" ? ", today" : f === "None" ? ", no date yet" : `, ${on}`}</span>
    </span>
  )
}

export function LeadRows({ list, empty }: { list: Lead[]; empty: string }) {
  if (list.length === 0) return <p className="text-sm text-slate-500">{empty}</p>
  return (
    <ul className="divide-y">
      {list.map((l) => (
        <li key={l.leadId}>
          <Link href={`/generic-software/leads/${l.leadId}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm hover:bg-slate-50">
            <span className="font-medium text-violet-700">{l.number}</span>
            <span className="min-w-[160px] flex-1">
              <span className="break-words text-slate-900">{l.company}</span>
              <span className="block text-xs text-slate-500">{[l.productName ?? "No software chosen", l.staffName ?? "Nobody yet", l.stage === "Lost" && l.lostReason, l.closedOn && fmtBusinessDate(l.closedOn)].filter(Boolean).join(", ")}</span>
              <NextStep lead={l} />
            </span>
            {l.expectedValue != null && <span className="tabular-nums text-slate-700">{fmtMoney(l.expectedValue)}</span>}
            <LeadBadge stage={l.stage} />
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function QuoteRows({ list, showFor = true, empty }: { list: Quote[]; showFor?: boolean; empty: string }) {
  if (list.length === 0) return <p className="text-sm text-slate-500">{empty}</p>
  return (
    <ul className="divide-y">
      {list.map((q) => (
        <li key={q.quoteId}>
          <Link href={`/generic-software/quotes/${q.quoteId}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm hover:bg-slate-50">
            <span className="font-medium text-violet-700">{q.number}{q.version > 1 ? ` v${q.version}` : ""}</span>
            <span className="min-w-[160px] flex-1">
              <span className="break-words text-slate-900">{showFor ? `${q.for}: ${q.title}` : q.title}</span>
              <span className="block text-xs text-slate-500">{[totalsText(q.totals, fmtMoney), q.validUntil && (q.stage === "Sent" || q.stage === "Expired") && `valid until ${fmtBusinessDate(q.validUntil)}`, q.billed && "billed"].filter(Boolean).join(", ")}</span>
            </span>
            <QuoteBadge stage={q.stage} />
          </Link>
        </li>
      ))}
    </ul>
  )
}
