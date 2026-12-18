"use client"

// Fashion -> one order (migration 693): the job ticket and its money.
//   Workshop  "What to do now", the stage buttons (only the allowed moves), the tailor, dates,
//             style, picture and measurements; print the job ticket for the workshop.
//   Fitting   send to Alterations with a note; add extra yards, trims or work (one more bill).
//   Money     the bills, the payments, take a payment (shared over what is owed); print the receipt.
//   Hand over checks the balance (or lets the client owe it); Cancel reverses the bills the
//             Generic way: fabric back on the roll, money kept as credit or paid back.
// Every rule is checked by the server; its message is shown as it comes.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { Ban, Camera, CheckCircle2, Loader2, Phone, Plus, Printer, Ruler, Save, Wallet, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, DEFAULT_FASHION_SETTINGS, F, FashionShell, NativeSelect, StageBadge, useFashionSettings } from "@/components/generic/fashion/fashion-shell"
import { useGarageConfirm } from "@/components/generic/garage/garage-confirm"
import { MeasureDialog } from "@/components/generic/fashion/measure-dialog"
import { newLine, OrderLines, toInput, type LineRow } from "@/components/generic/fashion/order-lines"
import {
  addFashionExtras, cancelFashionOrder, deliverFashionOrder, getFashionCatalog, getFashionOrder, getMeasurements,
  moveFashionOrder, payFashionOrder, updateFashionOrder,
  type FashionCatalog, type FashionOrder, type FashionStage, type Measurement,
} from "@/lib/api/generic-fashion"
import { getCashAccounts, getStaff, type GenericCashAccount, type GenericStaff } from "@/lib/api/generic"
import { LINE_LABEL, PAY_METHODS, preview, qty, STAGE_GUIDE, stageOf } from "@/lib/generic/fashion"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { fmtMoney } from "@/lib/currency"

const MAX_PHOTO = 1_500_000
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!))

export default function FashionOrderPage() {
  const { id } = useParams<{ id: string }>()
  const orderId = Number(id)
  const { toast } = useToast()
  const [ask, confirmCard] = useGarageConfirm()
  const settings = useFashionSettings() ?? DEFAULT_FASHION_SETTINGS
  const [o, setO] = useState<FashionOrder | null>(null)
  const [missing, setMissing] = useState(false)
  const [catalog, setCatalog] = useState<FashionCatalog | null>(null)
  const [staff, setStaff] = useState<GenericStaff[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [measures, setMeasures] = useState<Measurement[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [edit, setEdit] = useState<null | { staffId: string; fitting: string; pickup: string; styleName: string; styleNotes: string; ownFabric: string; measurementId: string }>(null)
  const [pay, setPay] = useState({ amount: "", method: "Cash", accountId: "", reference: "" })
  const [alter, setAlter] = useState<null | { note: string }>(null)
  const [extras, setExtras] = useState<null | { lines: LineRow[]; paid: string; note: string }>(null)
  const [deliver, setDeliver] = useState<null | { note: string; letOwe: boolean }>(null)
  const [cancel, setCancel] = useState<null | { reason: string; refund: boolean }>(null)
  const [measureOpen, setMeasureOpen] = useState(false)

  const load = useCallback(() => {
    getFashionOrder(orderId).then((x) => { setO(x); setMissing(false) })
      .catch((e) => { setMissing(true); toast({ title: "Could not load the order", description: e?.message, variant: "destructive" }) })
  }, [orderId, toast])

  useEffect(() => {
    load()
    getFashionCatalog().then(setCatalog).catch(() => undefined)
    getStaff().then((x) => setStaff(x.filter((m) => m.isActive !== false))).catch(() => undefined)
    getCashAccounts().then((a) => { const act = a.filter((x) => x.isActive); setAccounts(act); if (act[0]) setPay((p) => ({ ...p, accountId: String(act[0].genericCashAccountId) })) }).catch(() => undefined)
  }, [load])

  useEffect(() => {
    if (o?.customerId) getMeasurements(o.customerId).then(setMeasures).catch(() => undefined)
  }, [o?.customerId])

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key)
    try { await fn(); if (ok) toast({ title: ok }); load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(null) }
  }

  if (missing && !o) return <FashionShell title="Order not found"><p className="text-sm text-slate-500">This order does not exist or belongs to another company. <Link className="text-violet-700 underline" href="/generic-fashion">Back to the workshop</Link></p></FashionShell>
  if (!o) return <FashionShell title="Loading…"><div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div></FashionShell>

  const open = o.stage !== "Delivered" && o.stage !== "Cancelled"
  const t = o.totals
  const sewing = o.kind !== "Fabric"

  const moveTo = (to: FashionStage) => {
    if (to === "Alterations") { setAlter({ note: "" }); return }
    run("move", () => moveFashionOrder(o.orderId, to), `Moved to ${stageOf(to).label}`)
  }

  const openEdit = () => setEdit({
    staffId: o.staffId ? String(o.staffId) : "", fitting: o.fittingDate ?? "", pickup: o.pickupDate ?? "",
    styleName: o.styleName ?? "", styleNotes: o.styleNotes ?? "", ownFabric: o.ownFabric ?? "",
    measurementId: o.measurementId ? String(o.measurementId) : "",
  })

  const saveEdit = () => edit && run("edit", () => updateFashionOrder(o.orderId, {
    staffId: edit.staffId ? Number(edit.staffId) : null, fittingDate: edit.fitting || null, pickupDate: edit.pickup || null,
    styleName: edit.styleName, styleNotes: edit.styleNotes, ownFabric: edit.ownFabric,
    measurementId: edit.measurementId ? Number(edit.measurementId) : null,
  }), "Saved").then((ok) => ok && setEdit(null))

  const pickPhoto = (file?: File) => {
    if (!file) return
    if (file.size > MAX_PHOTO) { toast({ title: "Picture too large", description: "Use one under 1.5 MB.", variant: "destructive" }); return }
    const r = new FileReader()
    r.onload = () => run("photo", () => updateFashionOrder(o.orderId, { photoUrl: String(r.result ?? "") }), "Picture saved")
    r.readAsDataURL(file)
  }

  const takePayment = async () => {
    const amt = Number(pay.amount)
    if (!(amt > 0)) { toast({ title: "Enter the amount", variant: "destructive" }); return }
    if (!pay.accountId) { toast({ title: "Choose where the money went", variant: "destructive" }); return }
    const acc = accounts.find((a) => String(a.genericCashAccountId) === pay.accountId)
    if (!(await ask({
      title: "Record this payment?", tone: "money", confirmLabel: "Record payment",
      facts: [{ label: "Amount", value: fmtMoney(amt) }, { label: "Method", value: pay.method }, { label: "Into", value: acc?.accountName ?? "" },
        { label: "Left to pay", value: fmtMoney(Math.max(t.balance - amt, 0)) }],
    }))) return
    run("pay", () => payFashionOrder(o.orderId, { amount: amt, method: pay.method, date: companyToday(), cashAccountId: Number(pay.accountId), reference: pay.reference || null }),
      "Payment recorded").then((ok) => ok && setPay((p) => ({ ...p, amount: "", reference: "" })))
  }

  const saveExtras = async () => {
    if (!extras || extras.lines.length === 0) { toast({ title: "Add at least one line", variant: "destructive" }); return }
    const paid = Number(extras.paid) || 0
    const p = preview(extras.lines, catalog, 0)
    if (!(await ask({
      title: "Add these to the order?", tone: "money", confirmLabel: "Add",
      facts: [{ label: "Extra charge", value: fmtMoney(p.total) }, { label: "Paid now", value: paid > 0 ? fmtMoney(paid) : "Nothing" }],
      message: "They go on a second bill for this order. Any fabric is cut from the roll now.",
    }))) return
    run("extras", () => addFashionExtras(o.orderId, {
      lines: toInput(extras.lines), amountPaid: paid, cashAccountId: paid > 0 ? Number(pay.accountId) : null,
      method: pay.method, note: extras.note || null,
    }), "Added to the order").then((ok) => ok && setExtras(null))
  }

  const printTicket = () => {
    const w = window.open("", "_blank", "width=480,height=700")
    if (!w) return
    const m = o.measurement
    const meas = m ? Object.entries(m.measures).map(([k, v]) => `<tr><td>${esc(k)}</td><td style="text-align:right">${esc(v)} ${esc(m.unit)}</td></tr>`).join("") : "<tr><td>No measurements on the order</td></tr>"
    const items = o.lines.map((l) => `<li>${esc(l.description)}${l.lineType === "Fabric" ? ` (${qty(l.quantity)} ${esc((l.unit ?? "yard").toLowerCase())})` : l.quantity !== 1 ? ` × ${qty(l.quantity)}` : ""}</li>`).join("")
    w.document.write(`<html><head><title>${esc(o.orderNumber)}</title><style>body{font-family:sans-serif;font-size:13px;padding:16px}td{padding:2px 0}table{width:100%}h3{margin:0}</style></head><body>
      <h3>JOB TICKET ${esc(o.orderNumber)}</h3><div>${esc(o.customerName ?? "")} ${esc(o.customerPhone ?? "")}</div>
      <div>Tailor: ${esc(o.staffName ?? "—")}</div><div>Fitting: ${o.fittingDate ? esc(fmtBusinessDate(o.fittingDate)) : "—"} · Pickup: ${o.pickupDate ? esc(fmtBusinessDate(o.pickupDate)) : "—"}</div><hr/>
      <b>${esc(o.styleName ?? "Style")}</b><div style="white-space:pre-wrap">${esc(o.styleNotes ?? "")}</div>
      ${o.ownFabric ? `<div>Client's cloth: ${esc(o.ownFabric)}</div>` : ""}<ul>${items}</ul>
      ${o.photoUrl ? `<img src="${o.photoUrl}" style="max-width:220px;max-height:220px"/>` : ""}<hr/>
      <b>Measurements</b>${m?.takenOn ? ` (${esc(m.takenOn)})` : ""}<table>${meas}</table>${m?.notes ? `<div>${esc(m.notes)}</div>` : ""}
      </body></html>`)
    w.document.close(); w.focus(); w.print()
  }

  const printReceipt = () => {
    const w = window.open("", "_blank", "width=420,height=640")
    if (!w) return
    const rows = o.lines.map((l) => `<tr><td>${esc(l.description)}${l.lineType === "Fabric" ? ` ${qty(l.quantity)} ${esc((l.unit ?? "yard").toLowerCase())}` : l.quantity !== 1 ? ` × ${qty(l.quantity)}` : ""}</td><td style="text-align:right">${esc(fmtMoney(l.amount))}</td></tr>`).join("")
    const pays = o.payments.map((p) => `<tr><td>${esc(p.kind)} ${esc(p.date)} (${esc(p.method ?? "")})</td><td style="text-align:right">${esc(fmtMoney(p.amount))}</td></tr>`).join("")
    w.document.write(`<html><head><title>${esc(o.orderNumber)}</title><style>body{font-family:sans-serif;font-size:13px;padding:16px}td{padding:3px 0}table{width:100%}</style></head><body>
      <h3 style="margin:0">${esc(o.orderNumber)}</h3><div>${esc(fmtBusinessDate(o.orderDate))} · ${esc(o.customerName ?? "Walk-in")}</div><hr/>
      <table>${rows}</table><hr/><table>
      ${t.discount > 0 ? `<tr><td>Discount</td><td style="text-align:right">-${esc(fmtMoney(t.discount))}</td></tr>` : ""}
      ${t.tax > 0 ? `<tr><td>Tax</td><td style="text-align:right">${esc(fmtMoney(t.tax))}</td></tr>` : ""}
      <tr><td><b>Total</b></td><td style="text-align:right"><b>${esc(fmtMoney(t.total))}</b></td></tr>${pays}
      <tr><td><b>Balance</b></td><td style="text-align:right"><b>${esc(fmtMoney(t.balance))}</b></td></tr></table>
      ${settings.orderNote ? `<p style="white-space:pre-wrap">${esc(settings.orderNote)}</p>` : ""}
      </body></html>`)
    w.document.close(); w.focus(); w.print()
  }

  return (
    <FashionShell title={`${o.orderNumber}${o.customerName ? ` · ${o.customerName}` : ""}`}
      subtitle={o.kind === "Fabric" ? "Fabric sold over the counter" : o.styleName ?? "Sewing order"}
      actions={<>
        {sewing && <Button variant="outline" onClick={printTicket}><Printer className="h-4 w-4" /> Job ticket</Button>}
        <Button variant="outline" onClick={printReceipt}><Printer className="h-4 w-4" /> Receipt</Button>
      </>}>
      {confirmCard}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {o.kind === "Fabric" ? <span className="rounded-full bg-teal-100 px-2 py-0.5 text-xs text-teal-800">Fabric sold</span> : <StageBadge stage={o.stage} />}
        {o.customerPhone && <a href={`tel:${o.customerPhone}`} className="inline-flex items-center gap-1 text-violet-700"><Phone className="h-4 w-4" /> {o.customerPhone}</a>}
        <span className="text-slate-500">Ordered {fmtBusinessDate(o.orderDate)}</span>
        {o.pickupDate && sewing && <span className={o.overdue ? "text-rose-600 font-medium" : "text-slate-500"}>Pickup {fmtBusinessDate(o.pickupDate)}{o.overdue ? " (late)" : ""}</span>}
      </div>

      {sewing && (
        <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 space-y-2">
          <p className="text-sm text-violet-900"><b>What to do now:</b> {STAGE_GUIDE[o.stage]}</p>
          {open && (
            <div className="flex flex-wrap gap-2">
              {o.nextStages.map((s) => (
                <Button key={s} size="sm" variant="outline" disabled={!!busy} onClick={() => moveTo(s)}>→ {stageOf(s).label}</Button>
              ))}
              {o.stage === "ReadyForPickup" && (
                <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setDeliver({ note: "", letOwe: false })}>
                  <CheckCircle2 className="h-4 w-4" /> Hand over
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => setExtras({ lines: [], paid: "", note: "" })}><Plus className="h-4 w-4" /> Add extras</Button>
              <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setCancel({ reason: "", refund: false })}><Ban className="h-4 w-4" /> Cancel order</Button>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {sewing && (
            <Card title="The design" actions={open && !edit && <Button size="sm" variant="outline" onClick={openEdit}>Change</Button>}>
              {edit ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <F label="Style"><Input value={edit.styleName} onChange={(e) => setEdit({ ...edit, styleName: e.target.value })} /></F>
                  <F label="Tailor / seamstress"><NativeSelect value={edit.staffId} onChange={(v) => setEdit({ ...edit, staffId: v })}>
                    <option value="">No one yet</option>
                    {staff.map((m) => <option key={m.genericStaffId} value={m.genericStaffId}>{`${m.firstName} ${m.lastName}`.trim()}</option>)}
                  </NativeSelect></F>
                  <F label="Fitting date"><Input type="date" value={edit.fitting} onChange={(e) => setEdit({ ...edit, fitting: e.target.value })} /></F>
                  <F label="Pickup date"><Input type="date" value={edit.pickup} onChange={(e) => setEdit({ ...edit, pickup: e.target.value })} /></F>
                  <F label="Measurements to sew to"><NativeSelect value={edit.measurementId} onChange={(v) => setEdit({ ...edit, measurementId: v })}>
                    <option value="">None</option>
                    {measures.map((m) => <option key={m.measurementId} value={m.measurementId}>{m.takenOn}{m.title ? ` · ${m.title}` : ""}</option>)}
                  </NativeSelect></F>
                  {o.kind === "Sewing" && <F label="The client's cloth"><Input value={edit.ownFabric} onChange={(e) => setEdit({ ...edit, ownFabric: e.target.value })} /></F>}
                  <F label="Notes for the workshop" className="sm:col-span-2"><Textarea rows={3} value={edit.styleNotes} onChange={(e) => setEdit({ ...edit, styleNotes: e.target.value })} /></F>
                  <div className="sm:col-span-2 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setEdit(null)}>Close</Button>
                    <Button onClick={saveEdit} disabled={busy === "edit"} className="bg-violet-600 hover:bg-violet-700"><Save className="h-4 w-4" /> Save</Button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                  <div className="space-y-1 text-sm">
                    <div><span className="text-slate-500">Tailor:</span> {o.staffName || <span className="text-amber-700">not given yet</span>}</div>
                    <div><span className="text-slate-500">Fitting:</span> {o.fittingDate ? fmtBusinessDate(o.fittingDate) : "—"}</div>
                    {o.ownFabric && <div><span className="text-slate-500">Client's cloth:</span> {o.ownFabric}</div>}
                    {o.styleNotes && <p className="whitespace-pre-wrap text-slate-700">{o.styleNotes}</p>}
                  </div>
                  <div className="space-y-1">
                    {o.photoUrl ? <img src={o.photoUrl} alt="Style" className="h-32 w-32 rounded border object-cover" /> : null}
                    {open && (
                      <label className="inline-flex cursor-pointer items-center gap-1 text-xs text-violet-700">
                        <Camera className="h-3 w-3" /> {o.photoUrl ? "Change picture" : "Add a picture"}
                        <input type="file" accept="image/*" className="hidden" onChange={(e) => pickPhoto(e.target.files?.[0])} />
                      </label>
                    )}
                  </div>
                </div>
              )}
            </Card>
          )}

          {sewing && o.customerId && (
            <Card title={<span className="inline-flex items-center gap-1"><Ruler className="h-4 w-4 text-violet-600" /> Measurements</span>}
              actions={open && <Button size="sm" variant="outline" onClick={() => setMeasureOpen(true)}>Re-measure</Button>}>
              {o.measurement ? (
                <>
                  <p className="text-xs text-slate-500">Taken {o.measurement.takenOn}{o.measurement.title ? ` · ${o.measurement.title}` : ""} ({o.measurement.unit})</p>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                    {Object.entries(o.measurement.measures).map(([k, v]) => <div key={k} className="flex justify-between gap-2"><span className="text-slate-500">{k}</span><span className="tabular-nums">{v}</span></div>)}
                  </div>
                  {o.measurement.notes && <p className="text-xs text-slate-600">{o.measurement.notes}</p>}
                </>
              ) : <p className="text-sm text-slate-500">No measurements on this order. Take them, or choose a saved set under “Change”.</p>}
            </Card>
          )}

          <Card title="What is on the order">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Item</th><th>Type</th><th className="text-right">Qty</th><th className="text-right">Price</th><th className="text-right">Amount</th></tr></thead>
                <tbody>
                  {o.lines.map((l) => (
                    <tr key={l.lineId} className="border-t">
                      <td className="py-1.5">{l.description}{l.isExtra && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] text-amber-800">added later</span>}</td>
                      <td className="text-xs text-slate-500">{LINE_LABEL[l.lineType]}</td>
                      <td className="text-right tabular-nums">{qty(l.quantity)}{l.lineType === "Fabric" ? ` ${(l.unit ?? "yard").toLowerCase()}` : ""}</td>
                      <td className="text-right tabular-nums">{fmtMoney(l.unitPrice)}</td>
                      <td className="text-right tabular-nums">{fmtMoney(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ml-auto max-w-xs space-y-1 text-sm">
              {t.discount > 0 && <div className="flex justify-between"><span>Discount</span><span className="tabular-nums">-{fmtMoney(t.discount)}</span></div>}
              {t.tax > 0 && <div className="flex justify-between"><span>Tax</span><span className="tabular-nums">{fmtMoney(t.tax)}</span></div>}
              <div className="flex justify-between font-semibold"><span>Total</span><span className="tabular-nums">{fmtMoney(t.total)}</span></div>
            </div>
            <p className="text-xs text-slate-500">
              Bills: {o.bills.map((b, i) => <span key={b.saleId}>{i > 0 && ", "}<Link className="text-violet-700 hover:underline" href={`/generic-sales/${b.saleId}`}>{b.receiptNumber ?? `#${b.saleId}`}</Link>{b.status !== "Approved" && ` (${b.status.toLowerCase()})`}</span>)}
            </p>
          </Card>

          <Card title="History">
            <ul className="space-y-1 text-sm">
              {o.history.map((h, i) => (
                <li key={i} className="flex gap-2">
                  <span className="w-36 shrink-0 text-xs text-slate-400">{new Date(h.at + "Z").toLocaleString()}</span>
                  <span>{h.to && h.from !== h.to ? <b>{stageOf(h.to as FashionStage).label}. </b> : null}{h.note}{h.by ? <span className="text-slate-400"> · {h.by}</span> : null}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="space-y-4">
          <Card title={<span className="inline-flex items-center gap-1"><Wallet className="h-4 w-4 text-violet-600" /> Money</span>}>
            <div className="space-y-1 text-sm">
              <div className="flex justify-between"><span>Total</span><span className="tabular-nums">{fmtMoney(t.total)}</span></div>
              <div className="flex justify-between"><span>Paid</span><span className="tabular-nums">{fmtMoney(t.paid)}</span></div>
              <div className="flex justify-between border-t pt-1 font-semibold"><span>Balance</span><span className={t.balance > 0 ? "text-amber-700 tabular-nums" : "tabular-nums"}>{fmtMoney(t.balance)}</span></div>
            </div>
            {o.payments.length > 0 && (
              <ul className="space-y-1 text-xs text-slate-600">
                {o.payments.map((p) => <li key={p.id} className="flex justify-between"><span>{p.kind} · {fmtBusinessDate(p.date)} · {p.method}</span><span className="tabular-nums">{fmtMoney(p.amount)}</span></li>)}
              </ul>
            )}
            {t.balance > 0 && o.stage !== "Cancelled" && o.customerId && (
              <div className="space-y-2 border-t pt-2">
                <F label="Take a payment"><Input id="op-amount" type="number" min="0" step="0.01" value={pay.amount} placeholder={String(t.balance)} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></F>
                <div className="grid grid-cols-2 gap-2">
                  <F label="Method"><NativeSelect value={pay.method} onChange={(v) => setPay({ ...pay, method: v })}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</NativeSelect></F>
                  <F label="Into"><NativeSelect value={pay.accountId} onChange={(v) => setPay({ ...pay, accountId: v })}>
                    <option value="">Choose…</option>
                    {accounts.map((a) => <option key={a.genericCashAccountId} value={a.genericCashAccountId}>{a.accountName}</option>)}
                  </NativeSelect></F>
                </div>
                <F label="Reference"><Input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></F>
                <Button id="op-pay" onClick={takePayment} disabled={busy === "pay"} className="w-full bg-violet-600 hover:bg-violet-700">
                  {busy === "pay" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />} Record payment
                </Button>
              </div>
            )}
            {o.stage === "Cancelled" && <p className="text-sm text-rose-700">Cancelled: {o.cancelReason}</p>}
          </Card>
        </div>
      </div>

      <Dialog open={!!alter} onOpenChange={(x) => !x && setAlter(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>What needs adjusting?</DialogTitle></DialogHeader>
          <Textarea rows={3} value={alter?.note ?? ""} placeholder="e.g. Take in the waist 1 inch, shorten the sleeves" onChange={(e) => alter && setAlter({ note: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAlter(null)}>Close</Button>
            <Button className="bg-violet-600 hover:bg-violet-700" disabled={!alter?.note.trim()}
              onClick={() => alter && run("move", () => moveFashionOrder(o.orderId, "Alterations", alter.note.trim()), "Sent to alterations").then((ok) => ok && setAlter(null))}>
              Send to alterations
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!extras} onOpenChange={(x) => !x && setExtras(null)}>
        <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Add extras to {o.orderNumber}</DialogTitle></DialogHeader>
          <p className="text-sm text-slate-500">Extra yards, trims or work agreed at the fitting. They go on a second bill for this order.</p>
          {extras && <OrderLines lines={extras.lines} setLines={(l) => setExtras({ ...extras, lines: l })} catalog={catalog}
            allowed={o.kind === "Sewing" ? ["Trim", "Extra", "Sewing"] : ["Fabric", "Trim", "Extra", "Sewing"]} />}
          <div className="grid gap-2 sm:grid-cols-3">
            <F label="Why" hint="Shown in the history"><Input value={extras?.note ?? ""} onChange={(e) => extras && setExtras({ ...extras, note: e.target.value })} /></F>
            <F label="Paid now" hint={`Into ${accounts.find((a) => String(a.genericCashAccountId) === pay.accountId)?.accountName ?? "the first account"}`}>
              <Input type="number" min="0" step="0.01" value={extras?.paid ?? ""} onChange={(e) => extras && setExtras({ ...extras, paid: e.target.value })} />
            </F>
            <div className="flex items-end justify-end text-sm font-semibold">Extra: {fmtMoney(extras ? preview(extras.lines, catalog, 0).total : 0)}</div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setExtras(null)}>Close</Button>
            <Button className="bg-violet-600 hover:bg-violet-700" disabled={busy === "extras"} onClick={saveExtras}><Plus className="h-4 w-4" /> Add to the order</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deliver} onOpenChange={(x) => !x && setDeliver(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Hand over {o.orderNumber}</DialogTitle></DialogHeader>
          {t.balance > 0 ? (
            <div className="space-y-2 text-sm">
              <p className="text-amber-800">{fmtMoney(t.balance)} is still owed. Take the payment first, or let the client owe it.</p>
              <label className="flex items-center gap-2"><input type="checkbox" checked={!!deliver?.letOwe} onChange={(e) => deliver && setDeliver({ ...deliver, letOwe: e.target.checked })} /> Let the client owe the rest (it stays on their balance)</label>
            </div>
          ) : <p className="text-sm text-emerald-700">Paid in full.</p>}
          <F label="Note"><Input value={deliver?.note ?? ""} onChange={(e) => deliver && setDeliver({ ...deliver, note: e.target.value })} /></F>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeliver(null)}>Close</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={busy === "deliver" || (t.balance > 0 && !deliver?.letOwe)}
              onClick={() => deliver && run("deliver", () => deliverFashionOrder(o.orderId, deliver.note || null, deliver.letOwe), "Handed over").then((ok) => ok && setDeliver(null))}>
              <CheckCircle2 className="h-4 w-4" /> Hand over
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!cancel} onOpenChange={(x) => !x && setCancel(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Cancel {o.orderNumber}?</DialogTitle></DialogHeader>
          <p className="text-sm text-slate-600">The bills are reversed: the fabric goes back on the roll and the income comes off. If the cloth was already cut, adjust the stock afterwards.</p>
          <F label="Reason"><Input value={cancel?.reason ?? ""} onChange={(e) => cancel && setCancel({ ...cancel, reason: e.target.value })} /></F>
          {t.paid > 0 && (
            <div className="space-y-1 text-sm">
              <p>{fmtMoney(t.paid)} was paid:</p>
              <label className="flex items-center gap-2"><input type="radio" checked={!cancel?.refund} onChange={() => cancel && setCancel({ ...cancel, refund: false })} /> Keep it as the client's credit (used on their next order)</label>
              <label className="flex items-center gap-2"><input type="radio" checked={!!cancel?.refund} onChange={() => cancel && setCancel({ ...cancel, refund: true })} /> Pay it back from the account it went into</label>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCancel(null)}><X className="h-4 w-4" /> Keep the order</Button>
            <Button className="bg-rose-600 hover:bg-rose-700" disabled={busy === "cancel" || !cancel?.reason.trim()}
              onClick={() => cancel && run("cancel", () => cancelFashionOrder(o.orderId, cancel.reason.trim(), cancel.refund), "Order cancelled").then((ok) => ok && setCancel(null))}>
              <Ban className="h-4 w-4" /> Cancel order
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <MeasureDialog open={measureOpen} customerId={o.customerId} customerName={o.customerName}
        latest={measures[0] ?? null} settings={settings} onClose={() => setMeasureOpen(false)}
        onSaved={(mid) => {
          setMeasureOpen(false)
          run("meas", () => updateFashionOrder(o.orderId, { measurementId: mid }), "Order now uses the new measurements")
          getMeasurements(o.customerId!).then(setMeasures).catch(() => undefined)
        }} />
    </FashionShell>
  )
}
