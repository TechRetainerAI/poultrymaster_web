"use client"

// One lead (migration 738): what was said, demos, quotes, and winning it (which makes the client) or
// losing it.

import { useCallback, useEffect, useState } from "react"
import { useAsked } from "@/hooks/use-asked"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Loader2, Mail, Pencil, Phone, Plus, PlusCircle, Presentation, Rocket, Save, Trash2, Trophy, Undo2, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, F, fmtMoment, Loading, NativeSelect, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AddSelect } from "@/components/generic/software/quick-add"
import { Failed, HistoryCard } from "@/components/generic/software/lifecycle-bits"
import { DemoRows, LeadBadge, NextStep, QuoteRows, useSalesLookups } from "@/components/generic/software/sales-bits"
import { LeadDialog } from "@/components/generic/software/lead-dialog"
import { DemoDialog } from "@/components/generic/software/demo-dialog"
import { QuoteDialog } from "@/components/generic/software/quote-dialog"
import { OnboardingDialog } from "@/components/generic/software/onboarding-dialog"
import { actOnLead, addLeadNote, deleteLead, getLead, type Demo, type LeadDetail } from "@/lib/api/generic-software-sales"
import { wordFor } from "@/lib/generic/software"
import { isOpenLead, LEAD_STAGES, LOST_REASONS, TOUCHES } from "@/lib/generic/software-sales"
import { fmtMoney } from "@/lib/currency"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export default function LeadPage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups, reload: reloadLookups } = useSoftwareLookups()
  const { sales } = useSalesLookups()
  const [l, setL] = useState<LeadDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [removing, setRemoving] = useState(false)
  const [quoting, setQuoting] = useState(false)
  useKeptState("page:quoting", quoting, setQuoting)
  const [onboard, setOnboard] = useState(false)
  useKeptState("page:onboard", onboard, setOnboard)
  const [demo, setDemo] = useState<null | { d: Demo | null }>(null)
  useKeptState("page:demo", demo, setDemo)
  const [win, setWin] = useState<null | { client: string; commission: string; productId: string; price: string }>(null)
  const [lose, setLose] = useState<null | { reason: string; note: string }>(null)
  const [note, setNote] = useState({ kind: "Call", body: "", nextStep: "", followUpDate: "" })
  const load = useCallback(() => getLead(id).then((x) => { setL(x); setFailed(""); setNote({ kind: "Call", body: "", nextStep: x.nextStep ?? "", followUpDate: x.followUpDate ?? "" }) }).catch((e) => setFailed(e?.message ?? "Could not load the lead")), [id])
  useEffect(() => { load() }, [load])
  useAsked("edit", !!l && rights.editClients, () => setEditing(true))
  const run = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await go(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  if (failed) return <SoftwareShell title="Lead"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!l) return <SoftwareShell title="Lead"><Loading /></SoftwareShell>

  const open = isOpenLead(l.stage), edit = rights.editClients
  const facts: [string, React.ReactNode][] = [
    ["Contact", l.contactName], ["Phone", l.phone && <a key="p" className="inline-flex items-center gap-1 text-violet-700" href={`tel:${l.phone}`}><Phone className="h-3.5 w-3.5" /> {l.phone}</a>],
    ["Email", l.email && <a key="e" className="inline-flex items-center gap-1 break-all text-violet-700" href={`mailto:${l.email}`}><Mail className="h-3.5 w-3.5 shrink-0" /> {l.email}</a>], ["Area", l.location],
    ["Software offered", l.productId ? <Link key="s" className="text-violet-700 hover:underline" href={`/generic-software/products/${l.productId}`}>{l.productName}</Link> : "Not chosen"], ["Expected value", l.expectedValue != null ? fmtMoney(l.expectedValue) : null], ["Expected by", l.expectedDate && fmtBusinessDate(l.expectedDate)],
    ["Sales person", l.staffName ?? "Nobody yet"], ["Came from", l.source], ["Brought by", l.resellerName && `${l.resellerName}${l.commissionPercent != null ? `, ${l.commissionPercent}%` : ""}`],
    ["Customer account", l.customerId && <Link key="c" className="text-violet-700 hover:underline" href={`/generic-software/clients/${l.customerId}`}>{l.customerName}</Link>], ["Added", `${fmtBusinessDate(l.createdAt)}${l.createdBy ? ` by ${l.createdBy}` : ""}`],
  ]
  const startWin = () => setWin({ client: String(l.customerId ?? l.sameName?.customerId ?? ""), commission: l.resellerId ? String(l.suggested.amount) : "", productId: String(l.productId ?? ""), price: String(l.expectedValue ?? lookups?.products.find((p) => p.productId === l.productId)?.price ?? "") })

  return (
    <SoftwareShell title={l.company} subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><LeadBadge stage={l.stage} /><span>{l.number}</span>{l.closedOn && <span>{fmtBusinessDate(l.closedOn)}</span>}</span>}
      actions={<>
        {edit && open && <Button id="lead-edit" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {rights.deleteClients && l.stage !== "Won" && l.quotes.length === 0 && <Button variant="outline" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4 text-rose-600" /> Delete</Button>}
      </>}>
      {open && !l.productId && <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"><span className="min-w-[200px] flex-1">No software is chosen for this lead, so nobody can see what you are offering them.</span>{edit && <Button id="lead-choose" size="sm" variant="outline" onClick={() => setEditing(true)}>Choose the software</Button>}</div>}
      {l.stage === "Lost" && <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><b>Lost:</b> {wordFor(LOST_REASONS, l.lostReason ?? "")}{l.lostNote ? `. ${l.lostNote}` : ""}</p>}
      {l.stage === "Won" && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <Trophy className="h-5 w-5" /><span className="min-w-[200px] flex-1">Won. {l.customerName} is now a customer{l.productName ? ` and bought ${l.productName}` : ""}.{l.commission ? ` ${l.commission.resellerName} earned ${fmtMoney(l.commission.amount)}.` : ""}</span>
          {rights.addClients && <Button id="lead-onboard" className={PRIMARY} onClick={() => { reloadLookups(); setOnboard(true) }}><Rocket className="h-4 w-4" /> Start the onboarding</Button>}
          {l.commission && <Link className="text-violet-700 hover:underline" href="/generic-software/resellers">Commission</Link>}
        </div>)}
      {edit && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="What next">
        {open ? <>
          <label className="flex items-center gap-2 text-sm text-slate-600">Stage <NativeSelect id="lead-stage" className="w-auto" value={l.stage} disabled={busy} onChange={(stage) => run(() => actOnLead(id, "move", { stage }), "Moved")}>{LEAD_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</NativeSelect></label>
          <Button id="lead-win" className={PRIMARY} disabled={busy} onClick={startWin}><Trophy className="h-4 w-4" /> Won</Button>
          <Button id="lead-lose" variant="outline" disabled={busy} onClick={() => setLose({ reason: "", note: "" })}><XCircle className="h-4 w-4 text-rose-600" /> Lost</Button>
        </> : <Button id="lead-reopen" variant="outline" disabled={busy} onClick={() => run(() => actOnLead(id, "reopen"), "Opened again")}><Undo2 className="h-4 w-4" /> Open it again</Button>}
      </div>}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-4">
          {open && <Card title="Next step"><p className="text-sm"><NextStep lead={l} /></p></Card>}
          <Card title="Calls, meetings and notes">
            {edit && <div className="space-y-2 rounded-md border bg-slate-50 p-3">
              <div className="flex flex-wrap gap-2"><NativeSelect id="note-kind" className="w-auto" value={note.kind} onChange={(kind) => setNote({ ...note, kind })}>{TOUCHES.map(([k, x]) => <option key={k} value={k}>{x}</option>)}</NativeSelect></div>
              <Textarea id="note-body" aria-label="What was said" className="bg-white" rows={2} placeholder="What was said?" value={note.body} onChange={(e) => setNote({ ...note, body: e.target.value })} />
              {open && <div className="grid gap-2 sm:grid-cols-[1fr_170px]"><F label="Next step"><Input id="note-next" className="bg-white" value={note.nextStep} onChange={(e) => setNote({ ...note, nextStep: e.target.value })} /></F><F label="Follow up on"><Input id="note-date" className="bg-white" type="date" value={note.followUpDate} onChange={(e) => setNote({ ...note, followUpDate: e.target.value })} /></F></div>}
              <Button id="note-save" size="sm" className={PRIMARY} disabled={busy || !note.body.trim()} onClick={() => run(() => addLeadNote(id, open ? note : { kind: note.kind, body: note.body }), "Written down")}><Save className="h-4 w-4" /> Write it down</Button>
            </div>}
            {l.notes.length === 0 ? <p className="text-sm text-slate-500">Nothing written down yet.</p> : <ul className="divide-y text-sm">{l.notes.map((n) => <li key={n.noteId} className="py-2"><p className="whitespace-pre-wrap break-words text-slate-800">{n.body}</p><p className="text-xs text-slate-500">{[wordFor(TOUCHES, n.kind), fmtMoment(n.at), n.by].filter(Boolean).join(", ")}</p></li>)}</ul>}
          </Card>
          <Card title="Demos" actions={edit && open && <Button id="add-demo" size="sm" variant="outline" onClick={() => setDemo({ d: null })}><Presentation className="h-4 w-4" /> Plan a demo</Button>}>
            <DemoRows list={l.demos} names="software" empty="No demo yet." onOpen={edit && open ? (d) => setDemo({ d }) : undefined} />
          </Card>
          <Card title="Quotes" actions={rights.addClients && l.stage !== "Lost" && <Button id="lead-quote" size="sm" variant="outline" onClick={() => setQuoting(true)}><PlusCircle className="h-4 w-4" /> New quote</Button>}><QuoteRows list={l.quotes} showFor={false} empty="No quote yet." /></Card>
          <HistoryCard lines={l.history} />
        </div>
        <div className="min-w-0 space-y-4">
          <Card title="About them"><dl className="space-y-2 text-sm">{facts.map(([k, v]) => v != null && v !== "" && v !== 0 && <div key={k} className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="min-w-0 break-words text-right text-slate-800">{v}</dd></div>)}</dl></Card>
          {l.wants && <Card title="What they need"><p className="whitespace-pre-wrap break-words text-sm text-slate-800">{l.wants}</p></Card>}
        </div>
      </div>

      <LeadDialog open={editing} onClose={() => setEditing(false)} lead={l} lookups={lookups} sales={sales} onSaved={() => { setEditing(false); load() }} />
      <DemoDialog open={!!demo} who={{ leadId: id }} productId={l.productId} demo={demo?.d ?? null} staffId={l.staffId} lookups={lookups} onClose={() => setDemo(null)} onSaved={() => { setDemo(null); load() }} />
      <QuoteDialog open={quoting} onClose={() => setQuoting(false)} lookups={lookups} sales={sales} start={{ leadId: id, name: l.company, productId: l.productId }} onSaved={(q) => { setQuoting(false); router.push(`/generic-software/quotes/${q}`) }} />
      <OnboardingDialog open={onboard} onClose={() => setOnboard(false)} lookups={lookups} start={{ customerId: l.customerId, productId: l.productId }} onSaved={(o) => { setOnboard(false); router.push(`/generic-software/onboarding/${o}`) }} />
      <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} itemLabel={`${l.number} ${l.company}`} onConfirm={async () => { await deleteLead(id); router.replace("/generic-software/leads") }} />
      <Dialog open={!!win} onOpenChange={(o) => !o && !busy && setWin(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={Trophy} color="purple">{l.company} bought it</FormDialogTitle><DialogDescription>{l.customerId ? "They are already one of your customers." : "They become a customer, with the name, phone and email you have here."}</DialogDescription></DialogHeader>
          {win && <div className="space-y-3">
            <F label="Software they bought *"><AddSelect add="product" id="win-product" value={win.productId} onChange={(productId) => setWin({ ...win, productId, price: win.price || String(lookups?.products.find((p) => String(p.productId) === productId)?.price ?? "") })}><option value="">Choose the software</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
            <F label="Price they agreed to pay" hint="You bill it from their customer page"><Input id="win-price" type="number" min="0" step="0.01" value={win.price} onChange={(e) => setWin({ ...win, price: e.target.value })} /></F>
            {!l.customerId && l.sameName && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">You already have a customer called {l.sameName.name}, so that one is chosen.</p>}
            {!l.customerId && <F label="Customer account"><NativeSelect id="win-client" value={win.client} onChange={(client) => setWin({ ...win, client })}><option value="">Make a new customer</option>{lookups?.clients.map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</NativeSelect></F>}
            {l.resellerId && <F label={`Commission for ${l.resellerName}`}><Input id="win-commission" type="number" min="0" step="0.01" value={win.commission} onChange={(e) => setWin({ ...win, commission: e.target.value })} /></F>}
            {l.resellerId && <p className="text-xs text-slate-600">{l.commissionPercent ?? 0}% of {fmtMoney(l.suggested.base)}, {l.suggested.fromQuote ? "the accepted quote before tax" : "the expected value"}. Nothing is paid yet; you pay it from the Resellers page.</p>}
          </div>}
          <FormDialogFooter onCancel={() => setWin(null)} cancelDisabled={busy}><Button id="win-go" className={PRIMARY} disabled={busy || !win?.productId} onClick={async () => { if (win && await run(() => actOnLead(id, "win", { productId: Number(win.productId), price: win.price === "" ? null : Number(win.price), customerId: win.client ? Number(win.client) : null, commission: win.commission === "" ? null : Number(win.commission) }), "Won")) { setWin(null); reloadLookups() } }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Mark as won</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!lose} onOpenChange={(o) => !o && !busy && setLose(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={XCircle} color="purple">Lost</FormDialogTitle><DialogDescription>Why did they not buy? It helps you see what to change.</DialogDescription></DialogHeader>
          {lose && <div className="space-y-3">
            <F label="Main reason"><NativeSelect id="lose-reason" value={lose.reason} onChange={(reason) => setLose({ ...lose, reason })}><option value="">Choose one</option>{LOST_REASONS.map(([k, x]) => <option key={k} value={k}>{x}</option>)}</NativeSelect></F>
            <F label={lose.reason === "Other" ? "What was it?" : "More about it"}><Textarea id="lose-note" rows={2} value={lose.note} onChange={(e) => setLose({ ...lose, note: e.target.value })} /></F>
          </div>}
          <FormDialogFooter onCancel={() => setLose(null)} cancelDisabled={busy}><Button id="lose-go" className="bg-rose-600 text-white hover:bg-rose-700" disabled={busy || !lose?.reason || (lose.reason === "Other" && !lose.note.trim())} onClick={async () => { if (lose && await run(() => actOnLead(id, "lose", lose), "Marked as lost")) setLose(null) }}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Mark as lost</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
    </SoftwareShell>
  )
}
