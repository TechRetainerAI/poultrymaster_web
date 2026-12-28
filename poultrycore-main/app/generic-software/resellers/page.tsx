"use client"

// Resellers and referrers (migration 738): who brings you clients, what they earned and what you
// still owe them. Every payment is one normal Generic expense, "Sales commission".

import { useCallback, useEffect, useState } from "react"
import { useAsked } from "@/hooks/use-asked"
import { useKeptState } from "@/lib/generic/form-return"
import { useListsChanged } from "@/lib/generic/software-lists"
import { resellerGaps } from "@/lib/generic/software-quick-add"
import { Banknote, Handshake, Loader2, Pencil, Plus, PlusCircle, Save, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, F, Loading, NativeSelect, Pill, PRIMARY, SoftwareShell, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AddSelect, IncompleteMark } from "@/components/generic/software/quick-add"
import { Failed, Views } from "@/components/generic/software/lifecycle-bits"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import { deleteCommission, deleteReseller, getResellers, payCommission, saveCommission, saveReseller, type Commission, type Reseller } from "@/lib/api/generic-software-sales"
import { PAY_METHODS } from "@/lib/generic/cleaning"
import { fmtMoney } from "@/lib/currency"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

interface Form { id: number | null; name: string; kind: string; phone: string; email: string; percent: string; notes: string; isActive: boolean }
interface Earn { id: number | null; resellerId: string; description: string; amount: string }
interface Pay { c: Commission; amount: string; method: string; accountId: string; date: string; reference: string }

export default function ResellersPage() {
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const [data, setData] = useState<{ resellers: Reseller[]; commissions: Commission[] } | null>(null)
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [show, setShow] = useState<"owed" | "all">("owed")
  const [form, setForm] = useState<Form | null>(null)
  const [earn, setEarn] = useState<Earn | null>(null)
  useKeptState("commission", earn, setEarn)
  const [pay, setPay] = useState<Pay | null>(null)
  useKeptState("commission payment", pay, setPay)
  const [remove, setRemove] = useState<null | { what: string; go: () => Promise<unknown> }>(null)
  const change = (r: Reseller) => setForm({ id: r.resellerId, name: r.name, kind: r.kind, phone: r.phone ?? "", email: r.email ?? "", percent: r.percent == null ? "" : String(r.percent), notes: r.notes ?? "", isActive: r.isActive })
  const load = useCallback(() => getResellers().then((x) => { setData(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the resellers")), [])
  useEffect(() => { load() }, [load])
  useAsked("edit", !!data && rights.editClients, (id) => { const r = data?.resellers.find((x) => String(x.resellerId) === id); if (r) change(r) })
  useListsChanged(() => { void load(); if (rights.spend) getCashAccounts().then((a) => setAccounts(a.filter((x) => x.isActive))).catch(() => undefined) })
  useEffect(() => { if (rights.spend) getCashAccounts().then((a) => setAccounts(a.filter((x) => x.isActive))).catch(() => undefined) }, [rights.spend])
  const run = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await go(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  const owed = (data?.commissions ?? []).filter((c) => c.amount > c.paid)
  const list = show === "owed" ? owed : data?.commissions ?? []
  const left = pay ? pay.c.amount - pay.c.paid : 0
  const today = companyToday()
  return (
    <SoftwareShell title="Resellers" subtitle="People and companies who bring you customers, and their commission."
      actions={rights.addClients && <Button id="new-reseller" className={PRIMARY} onClick={() => setForm({ id: null, name: "", kind: "Reseller", phone: "", email: "", percent: "", notes: "", isActive: true })}><PlusCircle className="h-4 w-4" /> Add someone</Button>}>
      {failed ? <Failed message={failed} onRetry={load} /> : !data ? <Loading /> : <>
        <Card title="Who brings you customers">
          {data.resellers.length === 0 ? <p className="text-sm text-slate-600">Add the people who sell or recommend your software. Then choose them on a lead, and their commission is worked out when the lead is won.</p> : <ul className="divide-y text-sm">
            {data.resellers.map((r) => (
              <li key={r.resellerId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                <div className="min-w-[180px] flex-1"><p className="font-medium text-slate-900">{r.name}{!r.isActive && <span className="ml-2 text-xs font-normal text-slate-500">switched off</span>} <IncompleteMark gaps={resellerGaps(r)} /></p>
                  <p className="break-words text-xs text-slate-500">{[r.kind === "Reseller" ? "Sells for you" : "Recommends you", r.percent != null && `${r.percent}%`, r.phone, r.email].filter(Boolean).join(", ")}</p>
                  <p className="text-xs text-slate-500">{r.leads} lead{r.leads === 1 ? "" : "s"}, {r.won} won. Earned {fmtMoney(r.earned)}, paid {fmtMoney(r.paid)}.</p></div>
                {r.earned > r.paid && <Pill tone="bg-amber-100 text-amber-800">You owe {fmtMoney(r.earned - r.paid)}</Pill>}
                {rights.editClients && <Button size="icon" variant="ghost" title={`Change ${r.name}`} onClick={() => change(r)}><Pencil className="h-4 w-4" /></Button>}
                {rights.deleteClients && r.leads === 0 && r.earned === 0 && <Button size="icon" variant="ghost" title={`Delete ${r.name}`} onClick={() => setRemove({ what: r.name, go: () => deleteReseller(r.resellerId) })}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
              </li>))}</ul>}
        </Card>
        {data.resellers.length > 0 && <Card title="Commission" actions={rights.addClients && <Button id="new-commission" size="sm" variant="outline" onClick={() => setEarn({ id: null, resellerId: "", description: "", amount: "" })}><Plus className="h-4 w-4" /> Add by hand</Button>}>
          <Views value={show} onChange={setShow} views={[{ key: "owed", label: "To pay", count: owed.length }, { key: "all", label: "All", count: data.commissions.length }]} />
          {list.length === 0 ? <p className="text-sm text-slate-500">{show === "owed" ? "Nothing to pay." : "No commission yet."}</p> : <ul className="divide-y text-sm">
            {list.map((c) => (
              <li key={c.commissionId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                <div className="min-w-[180px] flex-1"><p className="text-slate-900">{c.resellerName}: <span className="break-words">{c.description}</span></p>
                  <p className="text-xs text-slate-500">{fmtBusinessDate(c.earnedOn)}. {c.paid > 0 ? `${fmtMoney(c.paid)} of ${fmtMoney(c.amount)} paid.` : "Not paid yet."}</p>
                  {c.payments.map((p) => <p key={p.expenseId} className={cn("text-xs", p.stands ? "text-slate-500" : "text-slate-400 line-through")}>{fmtBusinessDate(p.date)}, {fmtMoney(p.amount)}{p.method ? `, ${p.method}` : ""} (expense {p.expenseId})</p>)}</div>
                <span className="font-semibold tabular-nums">{fmtMoney(c.amount - c.paid)}</span>
                {rights.spend && c.amount > c.paid && <Button size="sm" className={PRIMARY} onClick={() => setPay({ c, amount: String(c.amount - c.paid), method: PAY_METHODS[0], accountId: String(accounts[0]?.genericCashAccountId ?? ""), date: today, reference: "" })}><Banknote className="h-4 w-4" /> Pay</Button>}
                {rights.editClients && <Button size="icon" variant="ghost" title={`Change the commission of ${c.resellerName}`} onClick={() => setEarn({ id: c.commissionId, resellerId: String(c.resellerId), description: c.description, amount: String(c.amount) })}><Pencil className="h-4 w-4" /></Button>}
                {rights.deleteClients && c.paid === 0 && <Button size="icon" variant="ghost" title={`Delete the commission of ${c.resellerName}`} onClick={() => setRemove({ what: `the commission of ${c.resellerName}`, go: () => deleteCommission(c.commissionId) })}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
              </li>))}</ul>}
        </Card>}
      </>}

      <ConfirmDeleteDialog open={!!remove} onOpenChange={(o) => !o && setRemove(null)} itemLabel={remove?.what ?? ""} onConfirm={async () => { await remove?.go(); setRemove(null); load() }} />
      <Dialog open={!!form} onOpenChange={(o) => !o && !busy && setForm(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
          <DialogHeader><FormDialogTitle icon={Handshake} color="purple">{form?.id ? "Change" : "Add someone who brings customers"}</FormDialogTitle><DialogDescription>The commission is only what you usually agree. You can change it on each lead.</DialogDescription></DialogHeader>
          {form && <div className="grid grid-cols-2 gap-3">
            <F label="Name" className="col-span-2"><Input id="rs-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></F>
            <F label="What they do"><NativeSelect value={form.kind} onChange={(kind) => setForm({ ...form, kind })}><option value="Reseller">Sells for you</option><option value="Referrer">Recommends you</option></NativeSelect></F>
            <F label="Usual commission %"><Input id="rs-percent" type="number" min="0" max="100" step="0.1" value={form.percent} onChange={(e) => setForm({ ...form, percent: e.target.value })} /></F>
            <F label="Phone"><Input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></F>
            <F label="Email"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></F>
            <F label="Notes" className="col-span-2"><Textarea rows={2} placeholder="e.g. how you pay them" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></F>
            {form.id && <label className="col-span-2 flex items-center gap-2 text-sm"><Checkbox checked={form.isActive} onCheckedChange={(x) => setForm({ ...form, isActive: !!x })} /> Still works with you</label>}
          </div>}
          <FormDialogFooter onCancel={() => setForm(null)} cancelDisabled={busy}><Button id="rs-save" className={PRIMARY} disabled={busy || !form?.name.trim()} onClick={async () => { if (form && await run(() => saveReseller(form.id, { ...form, percent: form.percent === "" ? null : Number(form.percent) }), "Saved")) setForm(null) }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!earn} onOpenChange={(o) => !o && !busy && setEarn(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={Handshake} color="purple">{earn?.id ? "Change the commission" : "Add a commission"}</FormDialogTitle><DialogDescription>{earn?.id ? "The whole amount they earned, including what is already paid." : "For something that was not worked out from a lead."}</DialogDescription></DialogHeader>
          {earn && <div className="space-y-3">
            {!earn.id && <F label="Who earned it"><AddSelect add="reseller" id="cm-who" value={earn.resellerId} onChange={(resellerId) => setEarn({ ...earn, resellerId })}><option value="">Choose someone</option>{data?.resellers.map((r) => <option key={r.resellerId} value={r.resellerId}>{r.name}</option>)}</AddSelect></F>}
            <F label="What for"><Input id="cm-text" value={earn.description} onChange={(e) => setEarn({ ...earn, description: e.target.value })} /></F>
            <F label="Amount"><Input id="cm-amount" type="number" min="0" step="0.01" value={earn.amount} onChange={(e) => setEarn({ ...earn, amount: e.target.value })} /></F>
          </div>}
          <FormDialogFooter onCancel={() => setEarn(null)} cancelDisabled={busy}><Button id="cm-save" className={PRIMARY} disabled={busy || !earn?.resellerId || !earn.description.trim() || !(Number(earn.amount) > 0)} onClick={async () => { if (earn && await run(() => saveCommission(earn.id, { resellerId: Number(earn.resellerId), description: earn.description, amount: Number(earn.amount) }), "Saved")) setEarn(null) }}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!pay} onOpenChange={(o) => !o && !busy && setPay(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={Banknote} color="purple">Pay {pay?.c.resellerName}</FormDialogTitle><DialogDescription>{fmtMoney(left)} is left to pay. It is saved as an expense, “Sales commission”.</DialogDescription></DialogHeader>
          {pay && <div className="grid grid-cols-2 gap-3">
            <F label="Amount"><Input id="cp-amount" type="number" min="0" step="0.01" max={left} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></F>
            <F label="Date"><Input type="date" max={today} value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></F>
            <F label="Paid by"><NativeSelect value={pay.method} onChange={(method) => setPay({ ...pay, method })}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</NativeSelect></F>
            <F label="Paid from"><AddSelect add="account" id="cp-account" value={pay.accountId} onChange={(accountId) => setPay({ ...pay, accountId })}><option value="">Choose an account</option>{accounts.map((a) => <option key={a.genericCashAccountId} value={a.genericCashAccountId}>{a.accountName}</option>)}</AddSelect></F>
            <F label="Reference" className="col-span-2"><Input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></F>
          </div>}
          <FormDialogFooter onCancel={() => setPay(null)} cancelDisabled={busy}><Button id="cp-go" className={PRIMARY} disabled={busy || !pay?.accountId || !(Number(pay?.amount) > 0) || Number(pay?.amount) > left} onClick={async () => { if (pay && await run(() => payCommission(pay.c.commissionId, { amount: Number(pay.amount), method: pay.method, cashAccountId: Number(pay.accountId), date: pay.date, reference: pay.reference || null }), "Paid")) setPay(null) }}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Pay it</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
    </SoftwareShell>
  )
}
