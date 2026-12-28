"use client"

// One quote (migration 738). Accepted, it can open a normal project and its one-off fees can be billed
// as one normal Generic sale. What is paid every month or year is set up on the Subscriptions page.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Check, Copy, FolderPlus, Loader2, Pencil, Printer, Receipt, Send, Trash2, Undo2, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, Loading, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AskDialog, Failed, HistoryCard, type Ask } from "@/components/generic/software/lifecycle-bits"
import { QuoteBadge, useSalesLookups } from "@/components/generic/software/sales-bits"
import { QuoteDialog } from "@/components/generic/software/quote-dialog"
import { actOnQuote, billQuote, deleteQuote, getQuote, makeQuoteProject, newQuoteVersion, type QuoteDetail } from "@/lib/api/generic-software-sales"
import { lineNet, QUOTE_PER, QUOTE_PERS } from "@/lib/generic/software-sales"
import { quoteHtml } from "@/lib/generic/software-sales-print"
import { printHtml } from "@/lib/generic/car-print"
import { fmtMoney } from "@/lib/currency"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { useAuthStore } from "@/lib/store/auth-store"
import { cn } from "@/lib/utils"

export default function QuotePage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const { sales } = useSalesLookups()
  const business = useAuthStore((s) => s.activeFarmName) ?? ""
  const [q, setQ] = useState<QuoteDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [removing, setRemoving] = useState(false)
  const [billing, setBilling] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const load = useCallback(() => getQuote(id).then((x) => { setQ(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the quote")), [id])
  useEffect(() => { load() }, [load])
  const run = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await go(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  if (failed) return <SoftwareShell title="Quote"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!q) return <SoftwareShell title="Quote"><Loading /></SoftwareShell>

  const can = (s: string) => rights.editClients && (q.nextStages as string[]).includes(s)
  const today = companyToday(), accepted = q.stage === "Accepted", once = q.totals.OneTime, regular = q.lines.filter((l) => l.per !== "OneTime")
  const accept = () => setAsk({ title: `They accepted ${q.number}`, text: "After this you can open the project, bill the one-off fees and see what to set up as a subscription.", icon: Check, button: "Accepted", go: (v) => run(() => actOnQuote(id, "accept", v), "Accepted"),
    fields: [{ key: "name", label: "Who said yes on their side?", placeholder: "Name of the person" }, { key: "date", label: "When?", type: "date", value: today, max: today }] })
  const decline = () => setAsk({ title: `They said no to ${q.number}`, text: "You can still make a new version with other prices.", icon: XCircle, button: "Declined", danger: true, go: (v) => run(() => actOnQuote(id, "decline", v), "Declined"), fields: [{ key: "reason", label: "Why?", type: "long" }] })
  const project = () => setAsk({ title: "Open a project", text: once ? `A normal project worth ${fmtMoney(once.net)} (the one-off fees before tax), with the lines of this quote as its description.` : "A normal project with the lines of this quote as its description.", icon: FolderPlus, button: "Open the project", go: (v) => run(() => makeQuoteProject(id, v), "Project opened"),
    fields: [{ key: "name", label: "Name", value: q.title }, { key: "startDate", label: "Starts on", type: "date", value: today, optional: true }, { key: "endDate", label: "Should be ready by", type: "date", optional: true }] })
  const version = async () => { setBusy(true); try { const r = await newQuoteVersion(id); router.push(`/generic-software/quotes/${r.id}`) } catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); setBusy(false) } }
  const facts: [string, React.ReactNode][] = [
    ["For", q.customerId ? <Link key="c" className="text-violet-700 hover:underline" href={`/generic-software/clients/${q.customerId}`}>{q.for}</Link> : q.for], ["Lead", q.leadId && <Link key="l" className="text-violet-700 hover:underline" href={`/generic-software/leads/${q.leadId}`}>{q.leadNumber}</Link>],
    ["Product", q.productName], ["Made", `${fmtBusinessDate(q.createdAt)}${q.createdBy ? ` by ${q.createdBy}` : ""}`], ["Valid until", q.validUntil && fmtBusinessDate(q.validUntil)], ["Sent on", q.sentOn && fmtBusinessDate(q.sentOn)], ["Accepted by", q.acceptedBy && `${q.acceptedBy}, ${fmtBusinessDate(q.acceptedOn)}`],
  ]

  return (
    <SoftwareShell title={`${q.number}: ${q.title}`} subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><QuoteBadge stage={q.stage} /><span>Version {q.version}</span><span>{q.for}</span></span>}
      actions={<>
        <Button id="q-print" variant="outline" onClick={() => printHtml(quoteHtml(q, business, fmtMoney))}><Printer className="h-4 w-4" /> Print</Button>
        {rights.editClients && q.stage === "Draft" && <Button id="q-edit" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {rights.deleteClients && q.stage === "Draft" && <Button variant="outline" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4 text-rose-600" /> Delete</Button>}
      </>}>
      {q.stage === "Declined" && <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><b>Declined:</b> {q.declinedReason}</p>}
      {q.stage === "Expired" && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">The “valid until” day has passed without an answer. Make a new version to offer it again.</p>}
      {q.stage === "Replaced" && <p className="rounded-md border bg-slate-100 px-3 py-2 text-sm text-slate-700">This is an older version, kept as it was. <Link className="text-violet-700 hover:underline" href={`/generic-software/quotes/${q.versions[0].quoteId}`}>Open version {q.versions[0].version}</Link>.</p>}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="What next">
        {can("Sent") && !accepted && <Button id="q-send" className={PRIMARY} disabled={busy || q.lines.length === 0} onClick={() => run(() => actOnQuote(id, "send"), "Marked as sent")}><Send className="h-4 w-4" /> I sent it to them</Button>}
        {can("Accepted") && <Button id="q-accept" className={PRIMARY} disabled={busy} onClick={accept}><Check className="h-4 w-4" /> They accepted</Button>}
        {rights.addClients && (q.stage === "Sent" || q.stage === "Expired" || q.stage === "Declined") && <Button id="q-version" variant="outline" disabled={busy} onClick={version}><Copy className="h-4 w-4" /> New version</Button>}
        {can("Draft") && <Button variant="outline" disabled={busy} onClick={() => run(() => actOnQuote(id, "draft"), "Open for changes")}><Undo2 className="h-4 w-4" /> Not sent after all</Button>}
        {can("Declined") && <Button id="q-decline" variant="ghost" disabled={busy} onClick={decline}><XCircle className="h-4 w-4 text-rose-600" /> They said no</Button>}
        {accepted && can("Sent") && <Button variant="ghost" disabled={busy} onClick={() => run(() => actOnQuote(id, "unaccept"), "Waiting for an answer again")}><Undo2 className="h-4 w-4" /> Not accepted after all</Button>}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-4">
          {q.lines.length === 0 && <Card title="Lines"><p className="text-sm text-slate-500">No lines yet. Use Change to add them.</p></Card>}
          {QUOTE_PERS.filter((p) => q.totals[p]).map((p) => { const t = q.totals[p]!; return (
            <Card key={p} title={QUOTE_PER[p].title}>
              <ul className="divide-y text-sm">{q.lines.filter((l) => l.per === p).map((l, i) => (
                <li key={i} className="flex justify-between gap-3 py-2"><span className="min-w-0 break-words text-slate-900">{l.description}<span className="block text-xs text-slate-500">{l.quantity} at {fmtMoney(l.price)}{l.discount > 0 ? `, less ${fmtMoney(l.discount)}` : ""}</span></span><span className="tabular-nums">{fmtMoney(lineNet(l))}</span></li>))}</ul>
              <dl className="space-y-1 border-t pt-2 text-sm">{t.tax > 0 && <><Line l="Before tax" v={fmtMoney(t.net)} /><Line l={`Tax (${q.taxPercent}%)`} v={fmtMoney(t.tax)} /></>}<Line l={p === "OneTime" ? "To pay once" : `To pay ${QUOTE_PER[p].pay}`} v={fmtMoney(t.total)} b /></dl>
            </Card>) })}
          {q.notes && <Card title="Notes"><p className="whitespace-pre-wrap break-words text-sm text-slate-800">{q.notes}</p></Card>}
          {q.terms && <Card title="Terms"><p className="whitespace-pre-wrap break-words text-sm text-slate-800">{q.terms}</p></Card>}
          <HistoryCard lines={q.history} />
        </div>
        <div className={cn("min-w-0 space-y-4", accepted && "order-first lg:order-none")}>
          {accepted && <Card title="What to do now">
            {!q.customerId ? <p className="text-sm text-slate-700">First mark <Link className="text-violet-700 hover:underline" href={`/generic-software/leads/${q.leadId}`}>the lead</Link> as won. That makes the customer, and then you can bill them.</p> : <div className="space-y-4 text-sm">
              {once && once.total > 0 && <div className="space-y-1.5"><p className="font-medium text-slate-900">One-off fees: {fmtMoney(once.total)}</p>
                {q.sale?.stands ? <p className="text-slate-700">Billed as {q.sale.number} on {fmtBusinessDate(q.sale.date)}. {q.sale.balance > 0 ? `${fmtMoney(q.sale.balance)} is left to pay.` : "All paid."} <Link className="text-violet-700 hover:underline" href="/generic-sales">Sales page</Link></p>
                  : <>{q.sale && <p className="text-amber-800">The bill was reversed on the Sales page. You can bill it again.</p>}{rights.sell && <Button id="q-bill" size="sm" className={PRIMARY} disabled={busy} onClick={() => setBilling(true)}><Receipt className="h-4 w-4" /> Bill the one-off fees</Button>}</>}</div>}
              {regular.length > 0 && <div className="space-y-1.5"><p className="font-medium text-slate-900">Set up on the Subscriptions page</p>
                <ul className="list-disc space-y-0.5 pl-5 text-slate-700">{regular.map((l, i) => <li key={i}>{l.description}: {fmtMoney(lineNet(l))} {QUOTE_PER[l.per].short}{q.taxPercent > 0 ? `, plus ${q.taxPercent}% tax` : ""}</li>)}</ul>
                <Link className="text-violet-700 hover:underline" href="/generic-subscriptions">Open Subscriptions</Link></div>}
              <div className="space-y-1.5"><p className="font-medium text-slate-900">Project</p>
                {q.project ? <Link className="text-violet-700 hover:underline" href={`/generic-projects/${q.project.projectId}`}>{q.project.number}, {q.project.name}</Link>
                  : rights.addWork ? <Button id="q-project" size="sm" variant="outline" disabled={busy} onClick={project}><FolderPlus className="h-4 w-4" /> Open a project</Button> : <p className="text-slate-500">None yet.</p>}</div>
            </div>}
          </Card>}
          <Card title="Facts"><dl className="space-y-2 text-sm">{facts.map(([k, v]) => v != null && v !== "" && <div key={k} className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="min-w-0 break-words text-right text-slate-800">{v}</dd></div>)}</dl></Card>
          {q.versions.length > 1 && <Card title="Versions"><ul className="divide-y text-sm">{q.versions.map((v) => <li key={v.quoteId} className="flex justify-between gap-3 py-1.5">{v.quoteId === id ? <span className="font-medium">Version {v.version} (this one)</span> : <Link className="text-violet-700 hover:underline" href={`/generic-software/quotes/${v.quoteId}`}>Version {v.version}</Link>}<span className="text-slate-500">{fmtBusinessDate(v.createdAt)}</span></li>)}</ul></Card>}
        </div>
      </div>

      <QuoteDialog open={editing} onClose={() => setEditing(false)} quote={q} lookups={lookups} sales={sales} onSaved={() => { setEditing(false); load() }} />
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
      <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} itemLabel={`${q.number}, version ${q.version}`} onConfirm={async () => { await deleteQuote(id); router.replace("/generic-software/quotes") }} />
      <Dialog open={billing} onOpenChange={(o) => !o && !busy && setBilling(false)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={Receipt} color="purple">Bill the one-off fees</FormDialogTitle><DialogDescription>This makes one sale of {fmtMoney(once?.total ?? 0)} on credit for {q.for}. Take the money on the Customer payments page.{regular.length > 0 ? " The plan is not on this bill." : ""}</DialogDescription></DialogHeader>
          <FormDialogFooter onCancel={() => setBilling(false)} cancelDisabled={busy}><Button id="q-bill-go" className={PRIMARY} disabled={busy} onClick={async () => { await run(() => billQuote(id), "Billed"); setBilling(false) }}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Bill it</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
    </SoftwareShell>
  )
}

const Line = ({ l, v, b }: { l: string; v: string; b?: boolean }) => <div className={cn("flex justify-between gap-3", b && "font-semibold")}><dt className="text-slate-600">{l}</dt><dd className="tabular-nums text-slate-900">{v}</dd></div>
