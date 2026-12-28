"use client"

// One change request (migration 737): the price, the client's yes, the work on the board, and the
// money. The bill is one normal Generic sale and every payment a normal customer payment.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import { useListsChanged } from "@/lib/generic/software-lists"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Banknote, Check, Loader2, PackageCheck, Pencil, Play, Printer, Receipt, Send, Trash2, Undo2, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, F, FileThumbs, Loading, NativeSelect, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AddSelect } from "@/components/generic/software/quick-add"
import { AskDialog, Failed, HistoryCard, type Ask } from "@/components/generic/software/lifecycle-bits"
import { ChangeDialog } from "@/components/generic/software/change-dialog"
import { ChangeBadge, ItemRows, useWorkLookups } from "@/components/generic/software/work-bits"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import { actOnChange, billChange, deleteChange, getChange, payChange, type ChangeRequestDetail } from "@/lib/api/generic-software-work"
import { PAY_METHODS } from "@/lib/generic/cleaning"
import { canTakeDeposit, hoursText } from "@/lib/generic/software-work"
import { changeRequestHtml } from "@/lib/generic/software-work-print"
import { printHtml } from "@/lib/generic/car-print"
import { fmtMoney } from "@/lib/currency"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { useAuthStore } from "@/lib/store/auth-store"
import { cn } from "@/lib/utils"

export default function ChangePage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const { work } = useWorkLookups()
  const business = useAuthStore((s) => s.activeFarmName) ?? ""
  const [c, setC] = useState<ChangeRequestDetail | null>(null)
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [removing, setRemoving] = useState(false)
  const [billing, setBilling] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [pay, setPay] = useState<null | { amount: string; method: string; accountId: string; date: string; reference: string }>(null)
  useKeptState("payment", pay, setPay)
  const load = useCallback(() => getChange(id).then((x) => { setC(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the change request")), [id])
  useEffect(() => { load() }, [load])
  useListsChanged(() => { if (rights.sell) getCashAccounts().then((a) => setAccounts(a.filter((x) => x.isActive))).catch(() => undefined) })
  useEffect(() => { if (rights.sell) getCashAccounts().then((a) => setAccounts(a.filter((x) => x.isActive))).catch(() => undefined) }, [rights.sell])
  const run = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await go(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  if (failed) return <SoftwareShell title="Change request"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!c) return <SoftwareShell title="Change request"><Loading /></SoftwareShell>

  const can = (s: string) => rights.editClients && (c.nextStages as string[]).includes(s)
  const billed = c.stage === "Billed", left = billed ? c.balance ?? 0 : Math.max(c.total - c.deposits, 0)
  const today = companyToday()
  const mayPay = rights.sell && left > 0 && (billed || canTakeDeposit(c.stage))
  const facts: [string, React.ReactNode][] = [
    ["Customer", <Link key="c" className="text-violet-700 hover:underline" href={`/generic-software/clients/${c.customerId}`}>{c.customerName}</Link>], ["Product", c.productName], ["Project", c.projectName],
    ["From ticket", c.ticketId ? <Link key="t" className="text-violet-700 hover:underline" href={`/generic-software/tickets/${c.ticketId}`}>{c.ticketNumber}</Link> : null], ["Days needed", c.daysNeeded], ["Sent on", c.sentOn && fmtBusinessDate(c.sentOn)],
    ["Approved by", c.approvedBy && `${c.approvedBy}, ${fmtBusinessDate(c.approvedOn)}`], ["Delivered on", c.deliveredOn && fmtBusinessDate(c.deliveredOn)], ["Time worked", c.minutesWorked > 0 ? hoursText(c.minutesWorked) : null],
  ]
  // Only charges hours that are already worked: there is nothing new to build.
  const onlyPast = c.pastHours.length > 0 && c.parts.length === 0
  const approve = () => setAsk({ title: `The customer approved ${c.number}`, text: `Price: ${fmtMoney(c.total)}. ${onlyPast ? "The hours are already worked, so nothing new goes on the board." : "The work goes on the development board."}`, icon: Check, button: "Approved", go: (v) => run(() => actOnChange(id, "approve", { ...v, makeItems: !onlyPast }), onlyPast ? "Approved" : "Approved. The work is on the board"),
    fields: [{ key: "name", label: "Who approved it on their side?", placeholder: "Name of the person" }, { key: "date", label: "When?", type: "date", value: today, max: today }] })
  const decline = () => setAsk({ title: `Decline ${c.number}`, text: c.deposits > 0 ? `${fmtMoney(c.deposits)} was already paid. It stays on the customer's account.` : "Nothing is billed. It can be opened again later.", icon: XCircle, button: "Decline it", danger: true, fields: [{ key: "reason", label: "Why?", type: "long" }], go: (v) => run(() => actOnChange(id, "decline", v), "Declined") })

  return (
    <SoftwareShell title={`${c.number}: ${c.title}`} subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><ChangeBadge stage={c.stage} /><span>{c.customerName}</span></span>}
      actions={<>
        <Button id="ch-print" variant="outline" onClick={() => printHtml(changeRequestHtml(c, business, fmtMoney))}><Printer className="h-4 w-4" /> Print the form</Button>
        {rights.editClients && (c.stage === "New" || c.stage === "Estimated") && <Button id="ch-edit" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> {c.price == null ? "Put a price on it" : "Change"}</Button>}
        {rights.deleteClients && (c.stage === "New" || c.stage === "Estimated" || c.stage === "Sent" || c.stage === "Declined") && <Button variant="outline" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4 text-rose-600" /> Delete</Button>}
      </>}>
      {c.declinedReason && c.stage === "Declined" && <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><b>Declined:</b> {c.declinedReason}</p>}
      {c.billReversed && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">The bill was reversed on the Sales page. You can bill this work again.</p>}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="What next">
        {can("Sent") && <Button id="ch-send" variant="outline" disabled={busy} onClick={() => run(() => actOnChange(id, "send"), "Marked as sent")}><Send className="h-4 w-4" /> I sent it to the customer</Button>}
        {can("Approved") && <Button id="ch-approve" className={PRIMARY} disabled={busy} onClick={approve}><Check className="h-4 w-4" /> The customer approved</Button>}
        {can("InProgress") && <Button variant="outline" disabled={busy} onClick={() => run(() => actOnChange(id, "start"), "In progress")}>{c.stage === "Delivered" ? <><Undo2 className="h-4 w-4" /> Not finished after all</> : <><Play className="h-4 w-4" /> Start the work</>}</Button>}
        {can("Delivered") && <Button id="ch-deliver" className={PRIMARY} disabled={busy || c.done < c.items} onClick={() => run(() => actOnChange(id, "deliver"), "Delivered")}><PackageCheck className="h-4 w-4" /> Delivered to the customer</Button>}
        {can("Delivered") && c.done < c.items && <span className="text-sm text-slate-600">{c.items - c.done} board item{c.items - c.done === 1 ? "" : "s"} still open.</span>}
        {c.stage === "Delivered" && rights.sell && <Button id="ch-bill" className={PRIMARY} disabled={busy} onClick={() => setBilling(true)}><Receipt className="h-4 w-4" /> Bill it</Button>}
        {can("Estimated") && <Button variant="outline" disabled={busy || c.price == null} onClick={() => run(() => actOnChange(id, "estimate"), "Open for changes")}><Undo2 className="h-4 w-4" /> {c.stage === "Declined" ? "Open it again" : "Change the price"}</Button>}
        {can("Declined") && <Button variant="ghost" disabled={busy} onClick={decline}><XCircle className="h-4 w-4 text-rose-600" /> Declined</Button>}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-4">
          <Card title="What they want"><p className="whitespace-pre-wrap break-words text-sm text-slate-800">{c.wants || "No details were written down."}</p>{c.why && <p className="text-sm text-slate-700"><b>Why:</b> {c.why}</p>}<FileThumbs files={c.files} /></Card>
          {c.parts.length > 0 && <Card title="Parts of the work"><ul className="divide-y text-sm">{c.parts.map((p, i) => <li key={i} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 break-words">{p.title}</span>{p.hours != null && <span className="tabular-nums text-slate-600">{p.hours} h</span>}</li>)}</ul></Card>}
          <Card title="On the development board"><ItemRows link={rights.seeWork} items={c.itemList} empty={c.approvedOn ? "No board items." : "The work goes on the board when the customer approves."} /></Card>
          {c.pastHours.length > 0 && <Card title={`Hours charged here (${hoursText(c.pastHours.reduce((a, h) => a + h.minutes, 0))})`}><ul className="divide-y text-sm">{c.pastHours.map((h) => <li key={h.timeId} className="flex justify-between gap-3 py-1.5"><span className="min-w-0"><span className="break-words">{h.note || h.ticketNumber || h.itemNumber || "Work"}</span><span className="block text-xs text-slate-500">{fmtBusinessDate(h.date)}, {h.staffName}</span></span><span className="tabular-nums">{hoursText(h.minutes)}</span></li>)}</ul></Card>}
          <HistoryCard lines={c.history} />
        </div>
        <div className="min-w-0 space-y-4">
          <Card title="Price">{c.price == null ? <p className="text-sm text-slate-500">Not worked out yet.</p> : <dl className="space-y-1.5 text-sm">
            <Line l={c.hours != null && c.rate != null ? `${c.hours} h at ${fmtMoney(c.rate)}` : "Price"} v={fmtMoney(c.price)} />{c.tax > 0 && <Line l={`Tax (${c.taxPercent}%)`} v={fmtMoney(c.tax)} />}<Line l="Total" v={fmtMoney(c.total)} b />
            {(c.approvedOn || billed) && <><Line l="Paid" v={fmtMoney(c.total - left)} /><Line l="Left to pay" v={fmtMoney(left)} b /></>}</dl>}
            {billed && c.saleNumber && <p className="text-sm text-slate-600">Bill {c.saleNumber}, {fmtBusinessDate(c.billedOn)}. It is on the Sales page too.</p>}
            {mayPay && <Button id="ch-pay" variant="outline" onClick={() => setPay({ amount: billed ? String(left) : "", method: PAY_METHODS[0], accountId: String(accounts[0]?.genericCashAccountId ?? ""), date: today, reference: "" })}><Banknote className="h-4 w-4" /> {billed ? "Take a payment" : "Take a deposit"}</Button>}
          </Card>
          {c.payments.length > 0 && <Card title="Payments"><ul className="divide-y text-sm">{c.payments.map((p) => <li key={p.paymentId} className="flex justify-between gap-3 py-1.5"><span>{p.kind}<span className="block text-xs text-slate-500">{fmtBusinessDate(p.date)}{p.method ? `, ${p.method}` : ""}{p.status !== "Approved" ? `, ${p.status.toLowerCase()}` : ""}</span></span><span className="tabular-nums">{fmtMoney(p.amount)}</span></li>)}</ul></Card>}
          <Card title="Facts"><dl className="space-y-2 text-sm">{facts.map(([l, v]) => v != null && v !== "" && <div key={l} className="flex justify-between gap-3"><dt className="text-slate-500">{l}</dt><dd className="min-w-0 break-words text-right text-slate-800">{v}</dd></div>)}</dl></Card>
        </div>
      </div>

      <ChangeDialog open={editing} onClose={() => setEditing(false)} change={c} lookups={lookups} work={work} onSaved={() => { setEditing(false); load() }} />
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
      <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} itemLabel={c.number} onConfirm={async () => { await deleteChange(id); router.replace("/generic-software/changes") }} />
      <Dialog open={billing} onOpenChange={(o) => !o && !busy && setBilling(false)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={Receipt} color="purple">Bill {c.number}</FormDialogTitle><DialogDescription>This makes one sale of {fmtMoney(c.total)} for {c.customerName}.{c.deposits > 0 ? ` The ${fmtMoney(c.deposits)} already paid is taken off, so ${fmtMoney(left)} is left.` : ""}</DialogDescription></DialogHeader>
          <FormDialogFooter onCancel={() => setBilling(false)} cancelDisabled={busy}><Button id="ch-bill-go" className={PRIMARY} disabled={busy} onClick={async () => { await run(() => billChange(id), "Billed"); setBilling(false) }}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Bill it</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!pay} onOpenChange={(o) => !o && !busy && setPay(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={Banknote} color="purple">{billed ? "Take a payment" : "Take a deposit"}</FormDialogTitle><DialogDescription>{fmtMoney(left)} is left to pay.</DialogDescription></DialogHeader>
          {pay && <div className="grid grid-cols-2 gap-3">
            <F label="Amount"><Input id="ch-amount" type="number" min="0" step="0.01" max={left} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></F>
            <F label="Date"><Input type="date" max={today} value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></F>
            <F label="Paid by"><NativeSelect value={pay.method} onChange={(method) => setPay({ ...pay, method })}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</NativeSelect></F>
            <F label="Goes into"><AddSelect add="account" id="ch-account" value={pay.accountId} onChange={(accountId) => setPay({ ...pay, accountId })}><option value="">Choose an account</option>{accounts.map((a) => <option key={a.genericCashAccountId} value={a.genericCashAccountId}>{a.accountName}</option>)}</AddSelect></F>
            <F label="Reference" className="col-span-2"><Input placeholder="e.g. mobile money number of the payment" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></F>
          </div>}
          <FormDialogFooter onCancel={() => setPay(null)} cancelDisabled={busy}><Button id="ch-pay-go" className={PRIMARY} disabled={busy || !pay?.accountId || !(Number(pay?.amount) > 0) || Number(pay?.amount) > left} onClick={async () => { if (pay && await run(() => payChange(id, { amount: Number(pay.amount), method: pay.method, cashAccountId: Number(pay.accountId), date: pay.date, reference: pay.reference || null }), "Payment saved")) setPay(null) }}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
    </SoftwareShell>
  )
}

const Line = ({ l, v, b }: { l: string; v: string; b?: boolean }) => <div className={cn("flex justify-between gap-3", b && "font-semibold")}><dt className="text-slate-600">{l}</dt><dd className="tabular-nums text-slate-900">{v}</dd></div>
