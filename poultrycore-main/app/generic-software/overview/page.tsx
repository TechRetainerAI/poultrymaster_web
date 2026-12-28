"use client"

// The overview (migration 739): the one page to open in the morning. What is down, what is late, what
// is for today and what ends soon. Each part follows its own permission and loads by itself.

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { CheckCircle2, LifeBuoy, ServerCrash, Target, Timer, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { useToast } from "@/hooks/use-toast"
import { Card, Loading, PRIMARY, SoftwareShell, TicketRows, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AgreementRows, Failed, LicenceRows, OnboardingRows } from "@/components/generic/software/lifecycle-bits"
import { ClientDialog } from "@/components/generic/software/client-dialog"
import { LeadDialog } from "@/components/generic/software/lead-dialog"
import { OutageDialog } from "@/components/generic/software/outage-dialog"
import { HostingRows, OutageRows } from "@/components/generic/software/running-bits"
import { SetupChecklist } from "@/components/generic/software/setup-checklist"
import { useSalesLookups } from "@/components/generic/software/sales-bits"
import { TicketDialog } from "@/components/generic/software/ticket-dialog"
import { TimeDialog } from "@/components/generic/software/time-dialog"
import { useWorkLookups } from "@/components/generic/software/work-bits"
import { saveTime } from "@/lib/api/generic-software-work"
import { getSoftwareProducts, type SoftwareProduct } from "@/lib/api/generic-software"
import { getOverview, getOverviewHosting, getOverviewWork, type Hosting, type Overview } from "@/lib/api/generic-software-running"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

type Work = Awaited<ReturnType<typeof getOverviewWork>>
interface Todo { key: string; what: string; text: string; who: string | null; staffId: number | null; href: string; day: string | null }

function Figure({ label, value, note, href, alarm }: { label: string; value: number; note?: string; href: string; alarm?: boolean }) {
  return <Link href={href} className={cn("rounded-lg border bg-white px-4 py-3 transition hover:bg-slate-50", alarm && "border-rose-300")}><p className="text-xs text-slate-500">{label}</p><p className={cn("text-2xl font-semibold tabular-nums", alarm ? "text-rose-700" : "text-slate-900")}>{value}</p>{note && <p className={cn("text-xs", alarm ? "text-rose-700" : "text-slate-500")}>{note}</p>}</Link>
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => <div><p className="text-xs font-medium text-slate-600">{title}</p>{children}</div>

/** Everything for today in one list, the latest first. */
function todos(o: Overview, w: Work | null): Todo[] {
  const list: Todo[] = [
    ...o.demos.map((d) => ({ key: `d${d.demoId}`, what: "Demo", text: `${d.company}${d.productName ? `, ${d.productName}` : ""}${d.time ? `, ${d.time.slice(0, 5)}` : ""}${d.place ? `, ${d.place}` : ""}`, who: d.staffName, staffId: d.staffId, href: d.customerId ? `/generic-software/clients/${d.customerId}` : `/generic-software/leads/${d.leadId}`, day: d.date })),
    ...o.trainings.map((t, i) => ({ key: `t${i}`, what: "Training", text: `${t.customerName}: ${t.topic}`, who: t.staffName, staffId: t.staffId, href: `/generic-software/onboarding/${t.onboardingId}`, day: o.today })),
    ...o.followUps.map((l) => ({ key: `l${l.leadId}`, what: "Follow up", text: `${l.company}${l.nextStep ? `: ${l.nextStep}` : ""}`, who: l.staffName, staffId: l.staffId, href: `/generic-software/leads/${l.leadId}`, day: l.followUpDate })),
    ...o.steps.map((s, i) => ({ key: `s${i}`, what: "Onboarding step", text: `${s.customerName}: ${s.title}`, who: s.staffName, staffId: s.staffId, href: `/generic-software/onboarding/${s.onboardingId}`, day: s.dueDate })),
    ...o.winBack.map((l) => ({ key: `w${l.leaverId}`, what: "Call again", text: `${l.name}, who left`, who: null, staffId: null, href: "/generic-software/win-back", day: l.callOn })),
    ...(w?.due ?? []).map((i) => ({ key: `i${i.itemId}`, what: "Task", text: `${i.number} ${i.title}`, who: i.staffName, staffId: i.staffId, href: `/generic-software/board/${i.itemId}`, day: i.dueDate })),
  ]
  return list.sort((a, b) => (a.day ?? "").localeCompare(b.day ?? ""))
}

export default function OverviewPage() {
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const { sales } = useSalesLookups()
  const { work } = useWorkLookups()
  const [o, setO] = useState<Overview | null>(null)
  const [w, setW] = useState<Work | null>(null)
  const [hosting, setHosting] = useState<Hosting[]>([])
  const [failed, setFailed] = useState("")
  const [missed, setMissed] = useState<string[]>([])
  const [mine, setMine] = useState(false)
  const [products, setProducts] = useState<SoftwareProduct[]>([])
  useEffect(() => { getSoftwareProducts().then(setProducts).catch(() => {}) }, [])
  const [all, setAll] = useState(false)
  const [form, setForm] = useState<null | "ticket" | "lead" | "client" | "time" | "outage">(null)
  useKeptState("page:form", form, setForm)
  const seeWork = rights.ready && rights.seeWork, seeCosts = rights.ready && rights.seeCosts
  const load = useCallback(() => {
    const miss = (part: string) => () => setMissed((x) => [...new Set([...x, part])])
    setMissed([])
    getOverview().then((x) => { setO(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the overview"))
    if (seeWork) getOverviewWork().then(setW).catch(miss("the tasks and bugs"))
    if (seeCosts) getOverviewHosting().then(setHosting).catch(miss("the hosting"))
  }, [seeWork, seeCosts])
  useEffect(() => { load() }, [load])
  const me = lookups?.staff.filter((s) => s.isMe).map((s) => s.staffId) ?? []
  const today = o ? todos(o, w).filter((t) => !mine || (t.staffId != null && me.includes(t.staffId))) : []
  const care = products.filter((p) => !p.isArchived && p.team?.some((t) => me.includes(t.staffId)))
  const quiet = o && o.agreements.length + o.licences.length + hosting.length === 0
  return (
    <SoftwareShell title="Overview" subtitle={o ? `What needs attention, ${fmtBusinessDate(o.today, { weekday: "long", day: "numeric", month: "long" })}` : "What needs attention"}
      actions={<>
        {rights.addClients && <><Button id="ov-ticket" className={PRIMARY} onClick={() => setForm("ticket")}><LifeBuoy className="h-4 w-4" /> New ticket</Button>
          <Button id="ov-lead" variant="outline" onClick={() => setForm("lead")}><Target className="h-4 w-4" /> New lead</Button><Button id="ov-client" variant="outline" onClick={() => setForm("client")}><UserPlus className="h-4 w-4" /> New customer</Button></>}
        {rights.addWork && <Button id="ov-time" variant="outline" onClick={() => setForm("time")}><Timer className="h-4 w-4" /> Log time</Button>}
        {rights.addClients && <Button id="ov-outage" variant="outline" onClick={() => setForm("outage")}><ServerCrash className="h-4 w-4" /> Outage</Button>}
      </>}>
      {failed ? <Failed message={failed} onRetry={load} /> : !o ? <Loading /> : <>
        {missed.length > 0 && <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Could not load {missed.join(" and ")}. <Button size="sm" variant="outline" onClick={load}>Try again</Button></div>}
        {rights.ready && rights.addClients && <SetupChecklist />}
        {o.outages.length > 0 && <div id="ov-outages" className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2"><p className="pt-1 text-sm font-semibold text-rose-800">Not working now</p><OutageRows list={o.outages} empty="" /></div>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Figure label="Active customers" value={o.activeClients} href="/generic-software/clients" />
          <Figure label="Open tickets" value={o.openTickets} href="/generic-software" alarm={o.lateTickets.length > 0} note={o.lateTickets.length ? `${o.lateTickets.length} late` : "none late"} />
          <Figure label="Customers at risk" value={o.atRisk.length} href="/generic-software/reports?show=customers" alarm={o.atRisk.length > 0} />
          <Figure label="Onboardings running" value={o.onboardings} href="/generic-software/onboarding" note={o.blocked.length ? `${o.blocked.length} blocked or late` : undefined} />
          {w && <Figure label="Open bugs" value={w.openBugs} href="/generic-software/board" alarm={w.criticalBugs > 0} note={w.criticalBugs ? `${w.criticalBugs} critical` : undefined} />}
        </div>
        {care.length > 0 && <Card title="Software you take care of"><ul id="ov-care" className="divide-y text-sm">{care.map((p) => { const lead = p.team.find((t) => t.isLead), others = p.team.filter((t) => !me.includes(t.staffId) && !t.isLead); return (
          <li key={p.productId} className="py-2"><Link className="font-medium text-violet-700 hover:underline" href={`/generic-software/products/${p.productId}`}>{p.name}</Link>
            <p className="break-words text-slate-600">{[lead && me.includes(lead.staffId) ? "You are the team lead" : lead && `Team lead: ${lead.name}`, others.length > 0 && `with ${others.map((t) => t.name).join(", ")}`].filter(Boolean).join(", ")}</p></li>) })}</ul></Card>}
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Card title={`Today (${today.length})`} actions={me.length > 0 && <label className="flex items-center gap-2 text-sm"><Checkbox id="ov-mine" checked={mine} onCheckedChange={(x) => setMine(!!x)} /> Only mine</label>}>
            {today.length === 0 ? <p className="flex items-center gap-2 text-sm text-slate-600"><CheckCircle2 className="h-4 w-4 text-emerald-600" /> Nothing is due today.</p> : <ul id="ov-today" className="divide-y">{(all ? today : today.slice(0, 12)).map((t) => (
              <li key={t.key}><Link href={t.href} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2 text-sm hover:bg-slate-50"><span className="w-28 text-xs text-slate-500">{t.what}</span><span className="min-w-[160px] flex-1 break-words text-slate-900">{t.text}<span className="block text-xs text-slate-500">{t.who ?? "Nobody yet"}</span></span>
                {t.day && t.day < o.today && <span className="text-xs font-medium text-rose-700">late since {fmtBusinessDate(t.day, { day: "numeric", month: "short" })}</span>}</Link></li>))}</ul>}
            {today.length > 12 && <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${today.length}`}</Button>}
          </Card>
          <Card title="Coming up">
            {quiet && <p className="text-sm text-slate-600">Nothing ends or renews soon.</p>}
            {hosting.length > 0 && <Part title="Hosting, domains and certificates"><HostingRows list={hosting} empty="" /></Part>}
            {o.agreements.length > 0 && <Part title="Agreements"><AgreementRows list={o.agreements} /></Part>}
            {o.licences.length > 0 && <Part title="Licences"><LicenceRows list={o.licences} /></Part>}
          </Card>
          {o.lateTickets.length > 0 && <Card title="Late tickets"><TicketRows tickets={o.lateTickets} empty="" /></Card>}
          {o.atRisk.length > 0 && <Card title="Customers at risk"><ul className="divide-y text-sm">{o.atRisk.map((c) => <li key={c.customerId} className="py-2"><Link className="font-medium text-violet-700 hover:underline" href={`/generic-software/clients/${c.customerId}`}>{c.name}</Link><p className="break-words text-xs text-slate-600">{[c.note, ...(c.reasons ?? [])].filter(Boolean).join("; ")}</p></li>)}</ul></Card>}
          {o.blocked.length > 0 && <Card title="Onboarding that is stuck"><OnboardingRows list={o.blocked} /></Card>}
        </div>
      </>}
      <TicketDialog open={form === "ticket"} onClose={() => setForm(null)} lookups={lookups} onSaved={(id) => { setForm(null); router.push(`/generic-software/tickets/${id}`) }} />
      <LeadDialog open={form === "lead"} onClose={() => setForm(null)} lookups={lookups} sales={sales} onSaved={(id) => { setForm(null); router.push(`/generic-software/leads/${id}`) }} />
      <ClientDialog open={form === "client"} onClose={() => setForm(null)} lookups={lookups} onSaved={(id) => { setForm(null); router.push(`/generic-software/clients/${id}`) }} />
      <TimeDialog open={form === "time"} onClose={() => setForm(null)} lookups={lookups} work={work} go={async (d) => { await saveTime(null, d); toast({ title: "Hours written down" }) }} />
      <OutageDialog open={form === "outage"} onClose={() => setForm(null)} lookups={lookups} onSaved={(id) => { setForm(null); router.push(`/generic-software/outages/${id}`) }} />
    </SoftwareShell>
  )
}
