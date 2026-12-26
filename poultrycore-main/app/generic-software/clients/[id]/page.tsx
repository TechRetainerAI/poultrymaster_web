"use client"

// One client account (migration 735): health with its reasons, their people, the products they
// use, tickets, the log of calls and visits, and (read only) their subscriptions, bills and payments.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { ExternalLink, HeartPulse, Laptop, Loader2, Mail, Pencil, Phone, Plus, PlusCircle, Save, Trash2, User } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, F, HealthBadge, Loading, NativeSelect, Pill, PRIMARY, SoftwareShell, TicketRows, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { RunningCard } from "@/components/generic/software/running-bits"
import { ClientDialog } from "@/components/generic/software/client-dialog"
import { TicketDialog } from "@/components/generic/software/ticket-dialog"
import {
  addClientNote, deleteClientContact, deleteClientNote, deleteClientProduct, getClientMoney, getSoftwareClient, saveClientContact, saveClientProduct, setClientHealth,
  type ClientMoney, type SoftwareClientDetail,
} from "@/lib/api/generic-software"
import { AgreementRows, LicenceRows, OnboardingRows } from "@/components/generic/software/lifecycle-bits"
import { OnboardingDialog } from "@/components/generic/software/onboarding-dialog"
import { LicenceDialog } from "@/components/generic/software/licence-dialog"
import { AgreementDialog } from "@/components/generic/software/agreement-dialog"
import { getClientLifecycle, type ClientLifecycle } from "@/lib/api/generic-software-lifecycle"
import { getClientWork, type ClientWork } from "@/lib/api/generic-software-work"
import { ChangeRows, ItemRows } from "@/components/generic/software/work-bits"
import { hoursText } from "@/lib/generic/software-work"
import { getClientSales, type ClientSales } from "@/lib/api/generic-software-sales"
import { LeadRows, QuoteRows, useSalesLookups } from "@/components/generic/software/sales-bits"
import { QuoteDialog } from "@/components/generic/software/quote-dialog"
import { LeaverDialog } from "@/components/generic/software/leaver-dialog"
import { LEFT_REASONS } from "@/lib/generic/software-sales"
import { CONTACT_ROLES, HEALTH, isOpen, NOTE_KINDS, PRODUCT_STATUSES, safeUrl, wordFor, type HealthMark } from "@/lib/generic/software"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { fmtMoney } from "@/lib/currency"
import { cn } from "@/lib/utils"

interface ContactForm { contactId: number | null; name: string; role: string; jobTitle: string; phone: string; email: string; isPrimary: boolean }
interface UseForm { productId: string; isNew: boolean; status: string; version: string; appUrl: string; users: string; startedOn: string; notes: string }

export default function SoftwareClientPage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups, reload: reloadLookups } = useSoftwareLookups()
  const [c, setC] = useState<SoftwareClientDetail | null>(null)
  const [money, setMoney] = useState<ClientMoney | null>(null)
  const [life, setLife] = useState<ClientLifecycle | null>(null)
  const [work, setWork] = useState<ClientWork | null>(null)
  const [sold, setSold] = useState<ClientSales | null>(null)
  const { sales } = useSalesLookups()
  const [quoting, setQuoting] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [adding, setAdding] = useState<null | "onboarding" | "licence" | "agreement">(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [ticket, setTicket] = useState(false)
  const [contact, setContact] = useState<ContactForm | null>(null)
  const [use, setUse] = useState<UseForm | null>(null)
  const [health, setHealth] = useState<null | { mark: HealthMark | ""; note: string }>(null)
  const [note, setNote] = useState({ kind: "Call", body: "", happenedOn: companyToday(), contactId: "" })
  const [remove, setRemove] = useState<null | { what: string; go: () => Promise<unknown> }>(null)
  const [allTickets, setAllTickets] = useState(false)

  const load = useCallback(() => getSoftwareClient(id).then((x) => { setC(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the customer")), [id])
  useEffect(() => {
    load()
    // Someone who may not see bills gets a refusal here; the money part is then left out.
    getClientLifecycle(id).then(setLife).catch(() => setLife(null))
    getClientWork(id).then(setWork).catch(() => setWork(null))
    getClientSales(id).then(setSold).catch(() => setSold(null))
    getClientMoney(id).then(setMoney).catch(() => setMoney(null))
  }, [load, id])

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await action(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }

  if (failed) return <SoftwareShell title="Customer"><Card><p className="text-sm text-rose-700">{failed}</p><Button variant="outline" onClick={load}>Try again</Button></Card></SoftwareShell>
  if (!c) return <SoftwareShell title="Customer"><Loading /></SoftwareShell>

  const edit = rights.editClients
  const freeProducts = (lookups?.products ?? []).filter((p) => !c.products.some((x) => x.productId === p.productId))
  const tickets = c.tickets.filter((t) => allTickets || isOpen(t.stage))
  const facts: [string, string | null][] = [
    ["Industry", c.industry], ["Size", c.companySize], ["Customer since", c.clientSince ? fmtBusinessDate(c.clientSince) : null], ["Account manager", c.managerName],
    ["How they found you", c.leadSource], ["Phone", c.phone], ["Email", c.email], ["Area", c.location],
  ]

  return (
    <SoftwareShell title={c.name}
      subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><HealthBadge mark={c.health.mark} />{c.tags.map((t) => <Pill key={t} tone="bg-slate-100 text-slate-700">{t}</Pill>)}</span>}
      actions={<>
        {edit && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {rights.addClients && <Button id="client-ticket" className={PRIMARY} onClick={() => setTicket(true)}><PlusCircle className="h-4 w-4" /> New ticket</Button>}
      </>}>

      {sold?.left && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">They left on {fmtBusinessDate(sold.left.leftOn)}: {wordFor(LEFT_REASONS, sold.left.reason)}.{sold.left.callOn ? ` Call again on ${fmtBusinessDate(sold.left.callOn)}.` : ""} <Link className="text-violet-700 hover:underline" href="/generic-software/win-back">Win-back list</Link></p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="About them">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {facts.map(([l, v]) => <div key={l} className="min-w-0"><dt className="text-xs text-slate-500">{l}</dt><dd className="break-words text-slate-800">{v || "Not said"}</dd></div>)}
          </dl>
          {safeUrl(c.website) && <a className="inline-flex items-center gap-1 text-sm text-violet-700 hover:underline" href={safeUrl(c.website)!} target="_blank" rel="noopener noreferrer">Their website <ExternalLink className="h-3.5 w-3.5" /></a>}
        </Card>

        <Card title="Health" actions={edit && <Button size="sm" variant="outline" onClick={() => setHealth({ mark: c.health.byHand ? c.health.mark : "", note: c.health.note ?? "" })}><HeartPulse className="h-4 w-4" /> Set by hand</Button>}>
          <div className="space-y-2 text-sm text-slate-700">
            <div className="flex flex-wrap items-center gap-2"><HealthBadge mark={c.health.mark} />{c.health.byHand && <span>Set by {c.health.setBy ?? "someone"} on {fmtBusinessDate(c.health.setAt)}: {c.health.note}</span>}</div>
            {c.health.byHand && c.health.suggested !== c.health.mark && <p className="text-slate-500">From the records it would be “{HEALTH[c.health.suggested].label}”.</p>}
            {c.health.reasons.length === 0 ? <p>Nothing to worry about: no late bill, no late or urgent ticket, and you have been in touch.</p>
              : <ul className="list-disc space-y-0.5 pl-5">{c.health.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          </div>
        </Card>

        <Card title="People" actions={edit && <Button id="add-contact" size="sm" variant="outline" onClick={() => setContact({ contactId: null, name: "", role: "MainUser", jobTitle: "", phone: "", email: "", isPrimary: false })}><Plus className="h-4 w-4" /> Add a person</Button>}>
          {c.contacts.length === 0 ? <p className="text-sm text-slate-500">Add who decides, who pays and who calls you when something breaks.</p> : (
            <ul className="divide-y text-sm">
              {c.contacts.map((k) => (
                <li key={k.contactId} className="flex items-start gap-1 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-slate-900">{k.name}{k.isPrimary && <span className="ml-2 text-xs font-normal text-emerald-700">Main contact</span>}</div>
                    <div className="text-slate-500">{wordFor(CONTACT_ROLES, k.role)}{k.jobTitle ? `, ${k.jobTitle}` : ""}</div>
                    <div className="flex flex-wrap gap-x-4">
                      {k.phone && <a className="inline-flex items-center gap-1 text-violet-700" href={`tel:${k.phone}`}><Phone className="h-3.5 w-3.5" /> {k.phone}</a>}
                      {k.email && <a className="inline-flex items-center gap-1 break-all text-violet-700" href={`mailto:${k.email}`}><Mail className="h-3.5 w-3.5" /> {k.email}</a>}
                    </div>
                  </div>
                  {edit && <Button size="icon" variant="ghost" title={`Change ${k.name}`} onClick={() => setContact({ ...k, jobTitle: k.jobTitle ?? "", phone: k.phone ?? "", email: k.email ?? "" })}><Pencil className="h-4 w-4" /></Button>}
                  {rights.deleteClients && <Button size="icon" variant="ghost" title={`Delete ${k.name}`} onClick={() => setRemove({ what: k.name, go: () => deleteClientContact(id, k.contactId) })}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Products they use" actions={edit && freeProducts.length > 0 && <Button id="add-use" size="sm" variant="outline" onClick={() => setUse({ productId: "", isNew: true, status: "Active", version: "", appUrl: "", users: "", startedOn: companyToday(), notes: "" })}><Plus className="h-4 w-4" /> Add a product</Button>}>
          {c.products.length === 0 ? <p className="text-sm text-slate-500">{lookups && lookups.products.length === 0 ? <>Add your <Link className="text-violet-700 underline" href="/generic-software/products">software products</Link> first.</> : "None yet."}</p> : (
            <ul className="divide-y text-sm">
              {c.products.map((p) => (
                <li key={p.productId} className="flex items-start gap-1 py-2">
                  <div className="min-w-0 flex-1">
                    <Link className="font-medium text-violet-700 hover:underline" href={`/generic-software/products/${p.productId}`}>{p.name}</Link>
                    <div className="text-slate-600">{[wordFor(PRODUCT_STATUSES, p.status), p.version && `version ${p.version}`, p.users != null && `${p.users} user${p.users === 1 ? "" : "s"}`, p.startedOn && `since ${fmtBusinessDate(p.startedOn)}`].filter(Boolean).join(", ")}</div>
                    {p.version && p.currentVersion && p.version !== p.currentVersion && <div className="text-amber-800">The current version is {p.currentVersion}</div>}
                    {p.notes && <div className="text-slate-500">{p.notes}</div>}
                    {safeUrl(p.appUrl) && <a className="inline-flex items-center gap-1 break-all text-violet-700 hover:underline" href={safeUrl(p.appUrl)!} target="_blank" rel="noopener noreferrer">{p.appUrl} <ExternalLink className="h-3.5 w-3.5 shrink-0" /></a>}
                  </div>
                  {edit && <Button size="icon" variant="ghost" title={`Change ${p.name}`} onClick={() => setUse({ productId: String(p.productId), isNew: false, status: p.status, version: p.version ?? "", appUrl: p.appUrl ?? "", users: p.users == null ? "" : String(p.users), startedOn: p.startedOn?.slice(0, 10) ?? "", notes: p.notes ?? "" })}><Pencil className="h-4 w-4" /></Button>}
                  {rights.deleteClients && <Button size="icon" variant="ghost" title={`Remove ${p.name}`} onClick={() => setRemove({ what: `${p.name} from this customer`, go: () => deleteClientProduct(id, p.productId) })}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Tickets" actions={c.tickets.some((t) => !isOpen(t.stage)) && <Button size="sm" variant="ghost" onClick={() => setAllTickets(!allTickets)}>{allTickets ? "Only open ones" : `Show all ${c.tickets.length}`}</Button>}>
        <TicketRows tickets={tickets} showClient={false} empty="No open ticket." />
      </Card>

      {life && (
        <Card title="Agreements, onboarding and licences" actions={rights.addClients && <>
          <Button id="cl-agreement" size="sm" variant="outline" onClick={() => setAdding("agreement")}><Plus className="h-4 w-4" /> Agreement</Button>
          <Button id="cl-onboarding" size="sm" variant="outline" onClick={() => setAdding("onboarding")}><Plus className="h-4 w-4" /> Onboarding</Button>
          <Button id="cl-licence" size="sm" variant="outline" onClick={() => setAdding("licence")}><Plus className="h-4 w-4" /> Licence</Button>
        </>}>
          {life.agreements.length + life.onboardings.length + life.licences.length === 0 && <p className="text-sm text-slate-500">Nothing yet.</p>}
          <AgreementRows list={life.agreements} showParty={false} />
          <OnboardingRows list={life.onboardings} showClient={false} />
          <LicenceRows list={life.licences} showClient={false} />
        </Card>
      )}

      <RunningCard kind="client" id={id} />

      {sold && (
        <Card title="Leads and quotes" actions={<div className="flex flex-wrap gap-2">
          {rights.addClients && <Button id="client-quote" size="sm" variant="outline" onClick={() => setQuoting(true)}><Plus className="h-4 w-4" /> New quote</Button>}
          {rights.addClients && !sold.left && <Button id="client-left" size="sm" variant="ghost" onClick={() => setLeaving(true)}>They left</Button>}</div>}>
          <QuoteRows list={sold.quotes} showFor={false} empty="No quotes yet." />
          {sold.leads.length > 0 && <div><p className="text-xs font-medium text-slate-600">Leads</p><LeadRows list={sold.leads} empty="" /></div>}
        </Card>
      )}

      {work && (
        <Card title="Extra work" actions={<Link className="text-sm text-violet-700 hover:underline" href="/generic-software/changes">All change requests</Link>}>
          <ChangeRows list={work.changes} showClient={false} empty="No change requests yet." />
          {work.unbilledMinutes > 0 && <p className="text-sm text-amber-800">{hoursText(work.unbilledMinutes)} of work for them is not charged yet.</p>}
          {work.asked.length > 0 && <div><p className="text-xs font-medium text-slate-600">Features they asked for</p><ItemRows items={work.asked} link={rights.seeWork} empty="" /></div>}
        </Card>
      )}

      {money && (
        <Card title="Subscription and money" actions={<Link className="text-sm text-violet-700 hover:underline" href="/generic-invoices">All invoices</Link>}>
          <p className="text-sm">They owe <b className={cn("tabular-nums", money.balance > 0 && "text-rose-700")}>{fmtMoney(money.balance)}</b></p>
          <div className="grid gap-4 lg:grid-cols-3">
            <MoneyList title="Subscriptions" empty="No subscription." rows={money.subscriptions.map((s, i) => ({ key: i, main: s.plan ?? s.number ?? "Plan", side: fmtMoney(s.amount), note: [s.status, s.frequency?.toLowerCase(), s.status === "Active" && s.nextBillingDate && `next bill ${fmtBusinessDate(s.nextBillingDate)}`, s.endDate && `ends ${fmtBusinessDate(s.endDate)}`].filter(Boolean).join(", ") }))} />
            <MoneyList title="Latest bills" empty="No bill yet." rows={money.invoices.map((v) => ({ key: v.saleId, main: v.number ?? `#${v.saleId}`, side: fmtMoney(v.total), late: v.overdue, note: [fmtBusinessDate(v.date), v.status !== "Approved" ? v.status : v.balance > 0 ? `${fmtMoney(v.balance)} unpaid${v.overdue ? ", past due" : ""}` : "Paid"].join(", ") }))} />
            <MoneyList title="Latest payments" empty="No payment yet." rows={money.payments.map((y) => ({ key: y.paymentId, main: fmtBusinessDate(y.date), side: fmtMoney(y.amount), note: [y.method, y.status !== "Approved" && y.status].filter(Boolean).join(", ") }))} />
          </div>
        </Card>
      )}

      {c.projects.length > 0 && (
        <Card title="Projects"><ul className="space-y-1 text-sm">{c.projects.map((p) => <li key={p.projectId} className="flex justify-between gap-2"><span>{p.number} {p.name}</span><span className="text-slate-500">{p.status}</span></li>)}</ul></Card>
      )}

      <Card title="Calls, visits and notes">
        {edit && (
          <div className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-3">
              <F label="What"><NativeSelect value={note.kind} onChange={(kind) => setNote({ ...note, kind })}>{NOTE_KINDS.map((k) => <option key={k}>{k}</option>)}</NativeSelect></F>
              <F label="When"><Input type="date" max={companyToday()} value={note.happenedOn} onChange={(e) => setNote({ ...note, happenedOn: e.target.value })} /></F>
              <F label="With"><NativeSelect value={note.contactId} onChange={(contactId) => setNote({ ...note, contactId })}><option value="">Nobody named</option>{c.contacts.map((k) => <option key={k.contactId} value={k.contactId}>{k.name}</option>)}</NativeSelect></F>
            </div>
            <Textarea id="cl-note" aria-label="What was said" rows={2} placeholder="What was said or agreed" value={note.body} onChange={(e) => setNote({ ...note, body: e.target.value })} />
            <Button id="cl-note-save" variant="outline" disabled={busy || !note.body.trim()} onClick={async () => { if (await run(() => addClientNote(id, { ...note, contactId: note.contactId ? Number(note.contactId) : null }), "Written down")) setNote({ ...note, body: "" }) }}>Write it down</Button>
          </div>
        )}
        {c.notes.length === 0 ? <p className="text-sm text-slate-500">Nothing written down yet.</p> : (
          <ul className="divide-y text-sm">
            {c.notes.map((n) => (
              <li key={n.noteId} className="flex items-start gap-2 py-2">
                <div className="min-w-0 flex-1"><div className="text-xs text-slate-500">{n.kind}, {fmtBusinessDate(n.happenedOn)}{n.contactName ? `, with ${n.contactName}` : ""}{n.by ? `, by ${n.by}` : ""}</div><p className="whitespace-pre-wrap break-words text-slate-800">{n.body}</p></div>
                {rights.deleteClients && <Button size="icon" variant="ghost" title="Delete this note" onClick={() => setRemove({ what: `this ${n.kind.toLowerCase()}`, go: () => deleteClientNote(id, n.noteId) })}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <ClientDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} client={c} onSaved={() => { setEditing(false); load() }} />
      <AgreementDialog open={adding === "agreement"} onClose={() => setAdding(null)} lookups={lookups} staff={false} customerId={id} onSaved={(x) => { setAdding(null); router.push(`/generic-software/agreements/${x}`) }} />
      <OnboardingDialog open={adding === "onboarding"} onClose={() => setAdding(null)} lookups={lookups} start={{ customerId: id }} onSaved={(x) => { setAdding(null); router.push(`/generic-software/onboarding/${x}`) }} />
      <LicenceDialog open={adding === "licence"} onClose={() => setAdding(null)} lookups={lookups} start={{ customerId: id }} onSaved={(x) => { setAdding(null); router.push(`/generic-software/licences/${x}`) }} />
      <TicketDialog open={ticket} onClose={() => setTicket(false)} lookups={lookups} customerId={id} onSaved={() => { setTicket(false); load() }} />
      <ConfirmDeleteDialog open={!!remove} onOpenChange={(o) => !o && setRemove(null)} title={`Delete ${remove?.what ?? ""}?`} onConfirm={() => remove?.go()} onSuccess={() => { setRemove(null); load(); reloadLookups() }} />

      <Dialog open={!!contact} onOpenChange={(o) => !o && !busy && setContact(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
          <DialogHeader><FormDialogTitle icon={User} color="purple">{contact?.contactId ? "Change the person" : "Add a person"}</FormDialogTitle><DialogDescription>Someone at {c.name}.</DialogDescription></DialogHeader>
          {contact && <>
            <div className="grid gap-3 sm:grid-cols-2">
              <F label="Name"><Input id="ct-name" value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} /></F>
              <F label="Role"><NativeSelect value={contact.role} onChange={(role) => setContact({ ...contact, role })}>{CONTACT_ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
              <F label="Phone"><Input type="tel" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} /></F>
              <F label="Email"><Input type="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} /></F>
              <F label="Job title"><Input placeholder="e.g. Accountant" value={contact.jobTitle} onChange={(e) => setContact({ ...contact, jobTitle: e.target.value })} /></F>
              <label className="flex items-center gap-2 self-end pb-2 text-sm"><Checkbox checked={contact.isPrimary} onCheckedChange={(v) => setContact({ ...contact, isPrimary: !!v })} /> The main contact</label>
            </div>
            <FormDialogFooter onCancel={() => setContact(null)} cancelDisabled={busy}>
              <Button id="ct-save" className={PRIMARY} disabled={busy || !contact.name.trim()} onClick={async () => { if (await run(() => saveClientContact(id, contact), "Person saved")) { setContact(null); reloadLookups() } }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
            </FormDialogFooter>
          </>}
        </DialogContent>
      </Dialog>

      <Dialog open={!!use} onOpenChange={(o) => !o && !busy && setUse(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
          <DialogHeader><FormDialogTitle icon={Laptop} color="purple">{use?.isNew ? "Add a product they use" : "Change the product they use"}</FormDialogTitle><DialogDescription>Never write a password here.</DialogDescription></DialogHeader>
          {use && <>
            <div className="grid gap-3 sm:grid-cols-2">
              <F label="Product">{use.isNew
                ? <NativeSelect id="us-product" value={use.productId} onChange={(v) => setUse({ ...use, productId: v, version: lookups?.products.find((p) => String(p.productId) === v)?.currentVersion ?? "" })}><option value="">Choose a product</option>{freeProducts.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</NativeSelect>
                : <p className="py-2 text-sm font-medium">{c.products.find((p) => String(p.productId) === use.productId)?.name}</p>}</F>
              <F label="Status"><NativeSelect value={use.status} onChange={(status) => setUse({ ...use, status })}>{PRODUCT_STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
              <F label="Version they are on"><Input value={use.version} onChange={(e) => setUse({ ...use, version: e.target.value })} /></F>
              <F label="Users"><Input type="number" min="0" value={use.users} onChange={(e) => setUse({ ...use, users: e.target.value })} /></F>
              <F label="Web address"><Input inputMode="url" placeholder="customer.yourapp.com" value={use.appUrl} onChange={(e) => setUse({ ...use, appUrl: e.target.value })} /></F>
              <F label="Started on"><Input type="date" value={use.startedOn} onChange={(e) => setUse({ ...use, startedOn: e.target.value })} /></F>
              <F label="Notes" className="sm:col-span-2"><Input value={use.notes} onChange={(e) => setUse({ ...use, notes: e.target.value })} /></F>
            </div>
            <FormDialogFooter onCancel={() => setUse(null)} cancelDisabled={busy}>
              <Button id="us-save" className={PRIMARY} disabled={busy || !use.productId} onClick={async () => { if (await run(() => saveClientProduct(id, Number(use.productId), { ...use, users: use.users === "" ? null : Number(use.users) }), "Saved")) { setUse(null); reloadLookups() } }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
            </FormDialogFooter>
          </>}
        </DialogContent>
      </Dialog>

      <Dialog open={!!health} onOpenChange={(o) => !o && !busy && setHealth(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={HeartPulse} color="purple">Set the health mark</FormDialogTitle><DialogDescription>Your mark wins over the suggestion until you go back to it.</DialogDescription></DialogHeader>
          {health && <>
            <F label="Mark"><NativeSelect value={health.mark} onChange={(m) => setHealth({ ...health, mark: m as HealthMark | "" })}><option value="">Follow the suggestion ({HEALTH[c.health.suggested].label})</option>{(["Good", "Watch", "AtRisk"] as const).map((m) => <option key={m} value={m}>{HEALTH[m].label}</option>)}</NativeSelect></F>
            {health.mark && <F label="Why?"><Input value={health.note} placeholder="e.g. Talked to the owner, they will pay on Friday" onChange={(e) => setHealth({ ...health, note: e.target.value })} /></F>}
            <FormDialogFooter onCancel={() => setHealth(null)} cancelDisabled={busy}>
              <Button className={PRIMARY} disabled={busy || (!!health.mark && !health.note.trim())} onClick={async () => { if (await run(() => setClientHealth(id, health.mark || null, health.note || null), "Health saved")) setHealth(null) }}>Save</Button>
            </FormDialogFooter>
          </>}
        </DialogContent>
      </Dialog>
      <QuoteDialog open={quoting} onClose={() => setQuoting(false)} lookups={lookups} sales={sales} start={{ customerId: id, name: c.name, productId: c.products[0]?.productId ?? null }} onSaved={(q) => { setQuoting(false); router.push(`/generic-software/quotes/${q}`) }} />
      <LeaverDialog open={leaving} onClose={() => setLeaving(false)} client={{ customerId: id, name: c.name }} onSaved={() => { setLeaving(false); load(); getClientSales(id).then(setSold).catch(() => undefined) }} />
    </SoftwareShell>
  )
}

function MoneyList({ title, empty, rows }: { title: string; empty: string; rows: { key: number; main: string; side: string; note: string; late?: boolean }[] }) {
  const [all, setAll] = useState(false)
  return (
    <div className="min-w-0">
      <h3 className="pb-1 text-xs font-medium text-slate-500">{title}</h3>
      {rows.length === 0 && <p className="text-sm text-slate-500">{empty}</p>}
      <ul className="divide-y text-sm">
        {(all ? rows : rows.slice(0, 5)).map((r) => (
          <li key={r.key} className="py-1.5"><div className="flex justify-between gap-2"><span className="min-w-0 break-words">{r.main}</span><span className="whitespace-nowrap tabular-nums">{r.side}</span></div><div className={cn("text-xs", r.late ? "text-rose-700" : "text-slate-500")}>{r.note}</div></li>
        ))}
      </ul>
      {rows.length > 5 && <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${rows.length}`}</Button>}
    </div>
  )
}
