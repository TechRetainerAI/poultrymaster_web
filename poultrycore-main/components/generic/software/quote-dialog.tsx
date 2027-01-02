"use client"

// Write a quote or change a draft (migration 738). What is paid once and what is paid every month or
// year are added up apart.

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { FileText, Loader2, Plus, Save, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY, useSharedRights } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { saveQuote, type QuoteDetail, type SalesLookups } from "@/lib/api/generic-software-sales"
import { lineNet, perOfPlan, QUOTE_KINDS, QUOTE_PER, QUOTE_PERS, quoteTotals, type QuoteKind, type QuoteLine, type QuotePer } from "@/lib/generic/software-sales"
import { fmtMoney } from "@/lib/currency"
import { addDaysIso, companyToday } from "@/lib/regional/business-time"
import { AddSelect } from "@/components/generic/software/quick-add"
import { cn } from "@/lib/utils"

interface Row { kind: QuoteKind; serviceId: string; description: string; quantity: string; price: string; discount: string; per: QuotePer }
const row = (kind: QuoteKind = "SetUp"): Row => ({ kind, serviceId: "", description: "", quantity: "1", price: "", discount: "", per: kind === "Plan" ? "Monthly" : "OneTime" })
/** Left empty, a line is called what it is: "Set-up fee". */
const wordOf = (r: Row) => r.description.trim() || (r.kind === "Other" ? "" : QUOTE_KINDS.find(([k]) => k === r.kind)![1])
const asLine = (r: Row): QuoteLine => ({ kind: r.kind, serviceId: r.serviceId ? Number(r.serviceId) : null, description: wordOf(r), quantity: Number(r.quantity) || 0, price: Number(r.price) || 0, discount: Number(r.discount) || 0, per: r.per })

export function QuoteDialog({ open, onClose, onSaved, lookups, sales, quote, start }: {
  open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; sales: SalesLookups | null; quote?: QuoteDetail | null
  start?: { leadId?: number; customerId?: number; name: string; productId: number | null
    /** Extra work for someone who already is a customer: one "Custom work" line with this name. */
    extra?: { title: string; notes?: string } } | null
}) {
  const { toast } = useToast()
  const rights = useSharedRights()
  const [f, setF] = useState({ who: "", productId: "", title: "", taxPercent: "", validUntil: "", notes: "", terms: "" })
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    const s = (x: number | string | null | undefined) => (x == null ? "" : String(x))
    const last = sales?.lastQuote
    setF(quote ? { who: "", productId: s(quote.productId), title: quote.title, taxPercent: quote.taxPercent ? s(quote.taxPercent) : "", validUntil: s(quote.validUntil), notes: s(quote.notes), terms: s(quote.terms) }
      : { who: "", productId: s(start?.productId), title: start?.extra ? start.extra.title : start ? `Software for ${start.name}` : "", taxPercent: last?.taxPercent ? s(last.taxPercent) : "", validUntil: addDaysIso(companyToday(), 30), notes: start?.extra?.notes ?? "", terms: s(last?.terms) })
    setRows(quote ? quote.lines.map((l) => ({ kind: l.kind, serviceId: s(l.serviceId), description: l.description, quantity: s(l.quantity), price: s(l.price), discount: l.discount ? s(l.discount) : "", per: l.per })) : start?.extra ? [{ ...row("CustomWork"), description: start.extra.title }] : [row("Plan"), row("SetUp")])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("quote", open, { f, rows }, (k) => { setF(k.f); setRows(k.rows) })
  const plans = lookups?.plans ?? []
  const set = (i: number, x: Partial<Row>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...x } : r)))
  /** The name follows the kind until someone writes their own. */
  const setKind = (i: number, kind: QuoteKind) => {
    const r = rows[i], was = QUOTE_KINDS.find(([k]) => k === r.kind)![1], word = QUOTE_KINDS.find(([k]) => k === kind)![1]
    set(i, { kind, serviceId: "", per: kind === "Plan" || kind === "Hosting" ? "Monthly" : "OneTime", description: !r.description || r.description === was ? (kind === "Plan" || kind === "Other" ? "" : word) : r.description })
  }
  const setPlan = (i: number, id: string) => { const p = plans.find((x) => String(x.serviceId) === id); set(i, p ? { serviceId: id, description: p.name, price: String(p.price), per: perOfPlan(p.frequency) } : { serviceId: "" }) }
  const used = rows.filter((r) => r.description.trim() || r.price !== "")
  const t = quoteTotals(used.map(asLine), Number(f.taxPercent) || 0)
  const ready = !!f.title.trim() && (!!quote || !!start || !!f.who) && used.every((r) => wordOf(r) && r.price !== "")
  const save = async () => {
    setBusy(true)
    const [what, id] = f.who.split(":")
    try {
      const r = await saveQuote(quote?.quoteId ?? null, {
        title: f.title, productId: f.productId ? Number(f.productId) : null, taxPercent: Number(f.taxPercent) || 0, validUntil: f.validUntil || null, notes: f.notes, terms: f.terms, lines: used.map(asLine),
        leadId: start?.leadId ?? (what === "lead" ? Number(id) : null), customerId: start?.customerId ?? (what === "client" ? Number(id) : null),
      })
      toast({ title: "Quote saved" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-4xl")}>
        <DialogHeader><FormDialogTitle icon={FileText} color="purple">{quote ? `Change ${quote.number}` : start?.extra ? "Quote for extra work" : "New quote"}</FormDialogTitle><DialogDescription>{quote || start ? `For ${quote?.for ?? start?.name}. ` : ""}It is a draft until you say that you sent it.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {!quote && !start && <F label="For"><AddSelect add={["customer", "lead"]} ctx={{ productId: f.productId }} asValue={(k, id) => `${k === "lead" ? "lead" : "client"}:${id}`} id="q-who" value={f.who} onChange={(who) => { const l = sales?.leads.find((x) => `lead:${x.leadId}` === who), name = l?.company ?? lookups?.clients.find((c) => `client:${c.customerId}` === who)?.name; setF((o) => ({ ...o, who, productId: l?.productId ? String(l.productId) : o.productId, title: name && (!o.title || o.title.startsWith("Software for ")) ? `Software for ${name}` : o.title })) }}>
              <option value="">Choose a lead or a customer</option>
              <optgroup label="Leads">{sales?.leads.map((l) => <option key={l.leadId} value={`lead:${l.leadId}`}>{l.company} ({l.number})</option>)}</optgroup>
              <optgroup label="Customers">{lookups?.clients.map((c) => <option key={c.customerId} value={`client:${c.customerId}`}>{c.name}</option>)}</optgroup></AddSelect></F>}
            <F label="Product"><AddSelect add="product" value={f.productId} onChange={(productId) => setF({ ...f, productId })}><option value="">No product</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
            <F label="Title" className={!quote && !start ? "sm:col-span-2" : undefined}><Input id="q-title" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></F>
          </div>
          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={i} className="grid grid-cols-6 items-end gap-2 rounded-md border bg-slate-50 p-2 lg:grid-cols-[150px_80px_120px_110px_150px_1fr_36px]" role="group" aria-label={`Line ${i + 1}`}>
                <F label="What" className="col-span-3 lg:col-span-1"><NativeSelect id={`q-kind-${i}`} value={r.kind} onChange={(k) => setKind(i, k as QuoteKind)}>{QUOTE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
                <F label={r.kind === "Plan" && (plans.length || rights?.addPlans) ? "Plan" : "Description"} className="order-last col-span-6 lg:col-span-7">
                  <div className="flex gap-2">
                    {r.kind === "Plan" && (plans.length > 0 || rights?.addPlans) && <AddSelect add="plan" id={`q-plan-${i}`} className="w-2/5 min-w-0" value={r.serviceId} onChange={(id) => setPlan(i, id)}><option value="">Pick a plan</option>{plans.map((p) => <option key={p.serviceId} value={p.serviceId}>{p.name}</option>)}</AddSelect>}
                    <Input id={`q-text-${i}`} aria-label={`Description of line ${i + 1}`} className="min-w-0 flex-1 bg-white" placeholder={r.kind === "Other" ? "What is it?" : wordOf({ ...r, description: "" })} value={r.description} onChange={(e) => set(i, { description: e.target.value })} />
                  </div></F>
                <F label="Qty" className="col-span-1"><Input id={`q-qty-${i}`} className="bg-white px-2" type="number" min="0" step="any" value={r.quantity} onChange={(e) => set(i, { quantity: e.target.value })} /></F>
                <F label="Price" className="col-span-2 lg:col-span-1"><Input id={`q-price-${i}`} className="bg-white px-2" type="number" min="0" step="0.01" value={r.price} onChange={(e) => set(i, { price: e.target.value })} /></F>
                <F label="Discount" className="col-span-2 lg:col-span-1"><Input id={`q-off-${i}`} className="bg-white px-2" type="number" min="0" step="0.01" placeholder="0" value={r.discount} onChange={(e) => set(i, { discount: e.target.value })} /></F>
                <F label="Paid" className="col-span-3 lg:col-span-1"><NativeSelect id={`q-per-${i}`} value={r.per} onChange={(per) => set(i, { per: per as QuotePer })}>{QUOTE_PERS.map((p) => <option key={p} value={p}>{QUOTE_PER[p].pick}</option>)}</NativeSelect></F>
                <span className="hidden pb-2 text-right text-sm tabular-nums text-slate-700 lg:block">{fmtMoney(lineNet(asLine(r)))}</span>
                <Button type="button" size="icon" variant="ghost" className="col-span-1 justify-self-end" title={`Remove line ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
              </div>))}
            <Button type="button" size="sm" variant="outline" id="q-add" onClick={() => setRows([...rows, row("Other")])}><Plus className="h-4 w-4" /> Add a line</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-[110px_170px_1fr]">
            <F label="Tax %"><Input id="q-tax" type="number" min="0" max="100" step="0.01" placeholder="0" value={f.taxPercent} onChange={(e) => setF({ ...f, taxPercent: e.target.value })} /></F>
            <F label="Valid until"><Input id="q-valid" type="date" value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></F>
            <dl className="space-y-1 self-end text-sm sm:text-right" id="q-totals">{QUOTE_PERS.filter((p) => t[p]).map((p) => <div key={p}><dt className="inline text-slate-600">To pay {QUOTE_PER[p].pay}{t[p]!.tax > 0 ? " with tax" : ""}: </dt><dd className="inline font-semibold tabular-nums text-slate-900">{fmtMoney(t[p]!.total)}</dd></div>)}</dl>
          </div>
          <F label="Notes for the customer"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></F>
          <F label="Terms"><Textarea id="q-terms" rows={2} placeholder="e.g. Half before we start, half when it is live" value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} /></F>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="q-save" className={PRIMARY} disabled={busy || !ready} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save the quote</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
