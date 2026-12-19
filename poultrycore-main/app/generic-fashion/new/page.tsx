"use client"

// Fashion -> New order (migration 693). One screen for the three real cases:
//   Fabric only      a walk-in buys cloth (by the yard or piece) and leaves: paid in full, done.
//   Sewing only      the client brings their own cloth and pays for the sewing.
//   Fabric + sewing  the client picks cloth from the shop and orders an outfit from it.
// Saving bills the order at once (one Generic sale: the yards leave the roll and the income
// shows today) and takes the deposit into the chosen cash account. ?customer=<id> starts with
// that client.

import { Suspense, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Camera, Loader2, Ruler, Save, UserPlus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, F, FashionShell, NativeSelect, useFashionSettings, DEFAULT_FASHION_SETTINGS } from "@/components/generic/fashion/fashion-shell"
import { useGarageConfirm } from "@/components/generic/garage/garage-confirm"
import { MeasureDialog } from "@/components/generic/fashion/measure-dialog"
import { newLine, OrderLines, toInput, type LineRow } from "@/components/generic/fashion/order-lines"
import {
  createFashionOrder, getFashionCatalog, getMeasurements, type FashionCatalog, type FashionKind, type Measurement,
} from "@/lib/api/generic-fashion"
import { createCustomer, getCashAccounts, getCustomers, getStaff, type GenericCashAccount, type GenericCustomer, type GenericStaff } from "@/lib/api/generic"
import { addDays, KINDS, missingFor, PAY_METHODS, preview } from "@/lib/generic/fashion"
import { companyToday } from "@/lib/regional/business-time"
import { fmtMoney } from "@/lib/currency"
import { cn } from "@/lib/utils"

const MAX_PHOTO = 1_500_000

function NewOrder() {
  const router = useRouter()
  const params = useSearchParams()
  const { toast } = useToast()
  const [ask, confirmCard] = useGarageConfirm()
  const settings = useFashionSettings()
  const s = settings ?? DEFAULT_FASHION_SETTINGS
  const today = companyToday()

  const [kind, setKind] = useState<FashionKind>("Combo")
  const [catalog, setCatalog] = useState<FashionCatalog | null>(null)
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [staff, setStaff] = useState<GenericStaff[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [customerId, setCustomerId] = useState(params.get("customer") ?? "")
  const [newClient, setNewClient] = useState<null | { name: string; phone: string }>(null)
  const [measures, setMeasures] = useState<Measurement[]>([])
  const [measurementId, setMeasurementId] = useState("")
  const [measureOpen, setMeasureOpen] = useState(false)
  const [lines, setLines] = useState<LineRow[]>([newLine("Fabric"), newLine("Sewing")])
  const [style, setStyle] = useState({ name: "", notes: "", photo: "", ownFabric: "" })
  const [dates, setDates] = useState({ fitting: "", pickup: "" })
  const [staffId, setStaffId] = useState("")
  const [discount, setDiscount] = useState("")
  const [pay, setPay] = useState({ amount: "", method: "Cash", accountId: "", reference: "" })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getFashionCatalog().then(setCatalog).catch((e) => toast({ title: "Could not load fabrics and styles", description: e?.message, variant: "destructive" }))
    getCustomers().then((c) => setCustomers(c.filter((x) => x.isActive !== false))).catch(() => undefined)
    getStaff().then((x) => setStaff(x.filter((m) => m.isActive !== false))).catch(() => undefined)
    getCashAccounts().then((a) => { const act = a.filter((x) => x.isActive); setAccounts(act); if (act[0]) setPay((p) => ({ ...p, accountId: String(act[0].genericCashAccountId) })) }).catch(() => undefined)
  }, [toast])

  useEffect(() => {
    if (!settings) return
    setDates({ fitting: addDays(today, settings.fittingDays), pickup: addDays(today, settings.pickupDays) })
  }, [settings, today])

  useEffect(() => {
    setMeasures([]); setMeasurementId("")
    if (!customerId) return
    getMeasurements(Number(customerId)).then((m) => { setMeasures(m); if (m[0]) setMeasurementId(String(m[0].measurementId)) }).catch(() => undefined)
  }, [customerId])

  const chooseKind = (k: FashionKind) => {
    setKind(k)
    // Keep what was typed, drop lines the new kind cannot have, add the line it needs.
    let next = lines.filter((l) => k === "Fabric" ? l.lineType === "Fabric" || l.lineType === "Trim"
      : k === "Sewing" ? l.lineType !== "Fabric" : true)
    if (k !== "Sewing" && !next.some((l) => l.lineType === "Fabric")) next = [newLine("Fabric"), ...next]
    if (k !== "Fabric" && !next.some((l) => l.lineType === "Sewing")) next = [...next, newLine("Sewing")]
    setLines(next)
  }

  const p = preview(lines, catalog, Number(discount) || 0)
  const suggested = kind === "Fabric" ? p.total : Math.round(p.total * s.depositPct) / 100
  const chosen = measures.find((m) => String(m.measurementId) === measurementId) ?? null
  const client = customers.find((c) => String(c.genericCustomerId) === customerId)
  const hasClient = !!customerId || !!newClient?.name.trim()
  const lack = missingFor(kind, lines, hasClient)
  const allowed = useMemo(() => kind === "Fabric" ? (["Fabric", "Trim"] as const) : kind === "Sewing" ? (["Sewing", "Trim", "Extra"] as const) : (["Fabric", "Sewing", "Trim", "Extra"] as const), [kind])

  const pickPhoto = (file?: File) => {
    if (!file) return
    if (file.size > MAX_PHOTO) { toast({ title: "Picture too large", description: "Use one under 1.5 MB.", variant: "destructive" }); return }
    const r = new FileReader()
    r.onload = () => setStyle((x) => ({ ...x, photo: String(r.result ?? "") }))
    r.readAsDataURL(file)
  }

  const save = async () => {
    if (lack) { toast({ title: lack, variant: "destructive" }); return }
    for (const l of lines) {
      if ((l.lineType === "Fabric" || l.lineType === "Trim") && !l.productId) { toast({ title: "Choose the item on every line", variant: "destructive" }); return }
      if (l.lineType === "Sewing" && !l.serviceId) { toast({ title: "Choose the style on every sewing line", variant: "destructive" }); return }
      if (l.lineType === "Extra" && !l.description?.trim()) { toast({ title: "Describe the extra work", variant: "destructive" }); return }
      if (!(l.quantity > 0)) { toast({ title: "Every line needs a quantity", variant: "destructive" }); return }
    }
    const paid = pay.amount === "" ? (kind === "Fabric" ? p.total : 0) : Number(pay.amount) || 0
    if (paid > p.total) { toast({ title: "The amount paid is more than the order", variant: "destructive" }); return }
    if (kind === "Fabric" && !hasClient && paid < p.total) { toast({ title: "A walk-in pays in full", description: "Or choose the client so they can owe.", variant: "destructive" }); return }
    if (paid > 0 && !pay.accountId) { toast({ title: "Choose where the money went", variant: "destructive" }); return }
    const acc = accounts.find((a) => String(a.genericCashAccountId) === pay.accountId)
    if (!(await ask({
      title: kind === "Fabric" ? "Sell this fabric?" : "Place this order?", tone: "money",
      confirmLabel: kind === "Fabric" ? "Sell" : "Place order",
      facts: [
        { label: "Client", value: client?.customerName ?? newClient?.name ?? "Walk-in" },
        { label: "Order total", value: fmtMoney(p.total) + " (+ tax if switched on)" },
        { label: kind === "Fabric" ? "Paid" : "Deposit now", value: paid > 0 ? `${fmtMoney(paid)} into ${acc?.accountName ?? ""}` : "Nothing yet" },
        ...(kind !== "Fabric" ? [{ label: "Owed at pickup", value: fmtMoney(Math.max(p.total - paid, 0)) }] : []),
      ],
      message: kind === "Fabric" ? "The yards leave the roll now." : "The fabric is cut from the roll now, and the order goes to the workshop as “Pending cut”.",
    }))) return

    setBusy(true)
    try {
      let cid = customerId ? Number(customerId) : null
      if (!cid && newClient?.name.trim()) {
        const c = await createCustomer({ customerName: newClient.name.trim(), phoneNumber: newClient.phone.trim() || null, customerType: "Individual",
          creditLimit: 0, paymentTermsDays: 0, openingBalance: 0, isActive: true } as any)
        if (!c) throw new Error("The client could not be saved.")
        cid = c.genericCustomerId
      }
      const r = await createFashionOrder({
        kind, customerId: cid, lines: toInput(lines), discount: Number(discount) || 0,
        amountPaid: paid, cashAccountId: paid > 0 ? Number(pay.accountId) : null, method: pay.method, reference: pay.reference || null,
        orderDate: today,
        fittingDate: kind === "Fabric" ? null : dates.fitting || null, pickupDate: kind === "Fabric" ? null : dates.pickup || null,
        staffId: staffId ? Number(staffId) : null, measurementId: measurementId ? Number(measurementId) : null,
        styleName: style.name || null, styleNotes: style.notes || null, photoUrl: style.photo || null,
        ownFabric: kind === "Sewing" ? style.ownFabric || null : null,
      })
      toast({ title: kind === "Fabric" ? "Fabric sold" : "Order placed" })
      router.push(`/generic-fashion/orders/${r.orderId}`)
    } catch (e: any) {
      toast({ title: "Not saved", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <FashionShell title="New order" subtitle="Fabric, sewing, or both. The order is billed when you save it." settings={settings}>
      {confirmCard}
      <div className="grid gap-3 sm:grid-cols-3">
        {KINDS.map((k) => (
          <button key={k.value} onClick={() => chooseKind(k.value)}
            className={cn("rounded-lg border bg-white p-3 text-left transition", kind === k.value ? "border-violet-500 ring-2 ring-violet-200" : "hover:border-violet-300")}>
            <div className="font-medium text-slate-900">{k.label}</div>
            <div className="text-xs text-slate-500">{k.hint}</div>
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Card title="Client" actions={!newClient && <Button size="sm" variant="outline" onClick={() => { setNewClient({ name: "", phone: "" }); setCustomerId("") }}><UserPlus className="h-4 w-4" /> New client</Button>}>
            {newClient ? (
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] items-end">
                <F label="Name"><Input id="no-new-name" value={newClient.name} onChange={(e) => setNewClient({ ...newClient, name: e.target.value })} /></F>
                <F label="Phone"><Input value={newClient.phone} onChange={(e) => setNewClient({ ...newClient, phone: e.target.value })} /></F>
                <Button variant="ghost" onClick={() => setNewClient(null)}><X className="h-4 w-4" /> Pick a saved client</Button>
              </div>
            ) : (
              <F label={kind === "Fabric" ? "Client (optional for a walk-in)" : "Client"}>
                <NativeSelect id="no-client" value={customerId} onChange={setCustomerId}>
                  <option value="">{kind === "Fabric" ? "Walk-in (no record)" : "Choose…"}</option>
                  {customers.map((c) => <option key={c.genericCustomerId} value={c.genericCustomerId}>{c.customerName}{c.phoneNumber ? ` · ${c.phoneNumber}` : ""}</option>)}
                </NativeSelect>
              </F>
            )}
            {kind !== "Fabric" && customerId && (
              <div className="rounded-md bg-slate-50 p-2 text-sm space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Ruler className="h-4 w-4 text-violet-600" />
                  {measures.length === 0 ? <span className="text-slate-500">No measurements yet.</span> : (
                    <NativeSelect className="max-w-xs" value={measurementId} onChange={setMeasurementId}>
                      {measures.map((m, i) => <option key={m.measurementId} value={m.measurementId}>{i === 0 ? "Latest · " : ""}{m.takenOn}{m.title ? ` · ${m.title}` : ""}</option>)}
                    </NativeSelect>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setMeasureOpen(true)}>{measures.length ? "Re-measure" : "Take measurements"}</Button>
                </div>
                {chosen && <p className="text-xs text-slate-600">{Object.entries(chosen.measures).map(([k, v]) => `${k} ${v}`).join(" · ")} ({chosen.unit})</p>}
              </div>
            )}
            {kind !== "Fabric" && newClient && <p className="text-xs text-slate-500">Take the measurements on the order page once it is saved, or from Clients &amp; measurements.</p>}
          </Card>

          <Card title="What is on the order">
            <OrderLines lines={lines} setLines={setLines} catalog={catalog} allowed={[...allowed]} />
            {catalog && catalog.fabrics.length === 0 && kind !== "Sewing" && (
              <p className="text-sm text-amber-700">No fabrics yet. Add them on the Fabrics page first.</p>
            )}
            {catalog && catalog.styles.length === 0 && kind !== "Fabric" && (
              <p className="text-sm text-amber-700">No sewing styles yet. Add them (Kaba &amp; Slit, Kaftan…) on the Service menu with their price.</p>
            )}
          </Card>

          {kind !== "Fabric" && (
            <Card title="The design">
              <div className="grid gap-3 sm:grid-cols-2">
                <F label="Style" hint="e.g. Kaba & slit, off shoulder"><Input value={style.name} onChange={(e) => setStyle({ ...style, name: e.target.value })} /></F>
                <F label="Tailor / seamstress">
                  <NativeSelect value={staffId} onChange={setStaffId}>
                    <option value="">Give it later</option>
                    {staff.map((m) => <option key={m.genericStaffId} value={m.genericStaffId}>{`${m.firstName} ${m.lastName}`.trim()}</option>)}
                  </NativeSelect>
                </F>
                {kind === "Sewing" && <F label="The client's cloth" hint="What they brought, e.g. 6 yards blue lace" className="sm:col-span-2"><Input value={style.ownFabric} onChange={(e) => setStyle({ ...style, ownFabric: e.target.value })} /></F>}
                <F label="Notes for the workshop" className="sm:col-span-2"><Textarea rows={3} value={style.notes} onChange={(e) => setStyle({ ...style, notes: e.target.value })} /></F>
                <F label="Fitting date"><Input type="date" value={dates.fitting} onChange={(e) => setDates({ ...dates, fitting: e.target.value })} /></F>
                <F label="Pickup date"><Input type="date" value={dates.pickup} onChange={(e) => setDates({ ...dates, pickup: e.target.value })} /></F>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm hover:bg-slate-50">
                  <Camera className="h-4 w-4" /> {style.photo ? "Change the picture" : "Add a reference picture"}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => pickPhoto(e.target.files?.[0])} />
                </label>
                {style.photo && (<>
                  <img src={style.photo} alt="Style" className="h-20 w-20 rounded object-cover border" />
                  <Button size="sm" variant="ghost" onClick={() => setStyle({ ...style, photo: "" })}><X className="h-4 w-4" /> Remove</Button>
                </>)}
              </div>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card title="Money">
            <div className="space-y-1 text-sm">
              <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{fmtMoney(p.subtotal)}</span></div>
              <div className="flex items-center justify-between gap-2"><span>Discount</span>
                <Input className="h-8 w-28 text-right" type="number" min="0" step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} /></div>
              <div className="flex justify-between border-t pt-1 font-semibold"><span>Total</span><span className="tabular-nums">{fmtMoney(p.total)}</span></div>
              <p className="text-[11px] text-slate-400">Tax is added on the bill if it is switched on for the business.</p>
            </div>
            <F label={kind === "Fabric" ? "Paid now" : "Deposit now"} hint={kind === "Fabric" ? "A walk-in pays in full" : `Suggested ${s.depositPct}%: ${fmtMoney(suggested)}`}>
              <Input id="no-paid" type="number" min="0" step="0.01" value={pay.amount} placeholder={String(suggested)} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
            </F>
            <div className="grid grid-cols-2 gap-2">
              <F label="Method"><NativeSelect value={pay.method} onChange={(v) => setPay({ ...pay, method: v })}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</NativeSelect></F>
              <F label="Into"><NativeSelect value={pay.accountId} onChange={(v) => setPay({ ...pay, accountId: v })}>
                <option value="">Choose…</option>
                {accounts.map((a) => <option key={a.genericCashAccountId} value={a.genericCashAccountId}>{a.accountName}</option>)}
              </NativeSelect></F>
            </div>
            <F label="Reference" hint="MoMo / bank ref"><Input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></F>
            {lack && <p className="text-sm text-amber-700">{lack}</p>}
            <Button id="no-save" onClick={save} disabled={busy || !catalog} className="w-full bg-violet-600 hover:bg-violet-700">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {kind === "Fabric" ? "Sell fabric" : "Place order"}
            </Button>
          </Card>
        </div>
      </div>

      <MeasureDialog open={measureOpen} customerId={customerId ? Number(customerId) : null} customerName={client?.customerName}
        latest={measures[0] ?? null} settings={s} onClose={() => setMeasureOpen(false)}
        onSaved={(id) => {
          setMeasureOpen(false)
          getMeasurements(Number(customerId)).then((m) => { setMeasures(m); setMeasurementId(String(id)) }).catch(() => undefined)
        }} />
    </FashionShell>
  )
}

export default function FashionNewOrderPage() {
  return <Suspense fallback={null}><NewOrder /></Suspense>
}
