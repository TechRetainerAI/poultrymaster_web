"use client"

/**
 * 709: one batch / one individual item: what it is, where it went (recall trace),
 * its history, and -- only for users who may see inventory costs -- its cost and profit.
 * Blocking / releasing a batch needs inventory approve rights (checked by the API).
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { Loader2, Lock, Unlock } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { AdditionalCostsFor } from "@/components/generic/inventory-costs/additional-costs-panel"
import {
  correctIdentifier, getBatchDetail, getTrackedCosts, getUnitDetail, setBatchStatus,
  type BatchDetail, type TrackedCosts, type TrackedMovement, type UnitDetail,
} from "@/lib/api/generic-inventory-tracking"

const qty = (n: number | null | undefined) => Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 3 })
const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : "—")

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
      {children}
    </div>
  )
}

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
      {rows.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-slate-500">{k}</dt>
          <dd className="truncate text-slate-900">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  )
}

function referenceHref(m: TrackedMovement) {
  if (m.referenceType === "Sale" && m.referenceId) return `/generic-sales/${m.referenceId}`
  if (m.referenceType === "Purchase" && m.referenceId) return `/generic-purchases/${m.referenceId}`
  return null
}

function MovementsTable({ rows, unit }: { rows: TrackedMovement[]; unit?: string }) {
  if (rows.length === 0) return <p className="text-sm text-slate-500">No movements yet.</p>
  return (
    <Table>
      <TableHeader>
        <TableRow><TableHead>Date</TableHead><TableHead>What</TableHead><TableHead>Reference</TableHead><TableHead className="text-right">Quantity</TableHead></TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((m) => {
          const href = referenceHref(m)
          return (
            <TableRow key={m.movementId}>
              <TableCell className="whitespace-nowrap text-xs">{fmtDateTime(m.date)}</TableCell>
              <TableCell className="text-xs">{m.type}</TableCell>
              <TableCell className="text-xs">{href ? <Link className="text-blue-700 hover:underline" href={href}>{m.reference}</Link> : m.reference}</TableCell>
              <TableCell className={`text-right tabular-nums ${m.quantity < 0 ? "text-red-700" : m.quantity > 0 ? "text-emerald-700" : ""}`}>
                {m.quantity > 0 ? "+" : ""}{qty(m.quantity)}{unit ? ` ${unit}` : ""}
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function CostsSection({ costs }: { costs: TrackedCosts }) {
  const gh = useFmt()
  return (
    <Section title="Cost and profit">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([["Value on hand", costs.onHandValue], ["Sales", costs.revenue], ["Cost of sales", costs.costOfSales], ["Profit", costs.profit]] as const).map(([k, v]) => (
          <div key={k} className="rounded-md border bg-slate-50 p-2">
            <div className="text-xs text-slate-500">{k}</div>
            <div className={`font-semibold tabular-nums ${k === "Profit" && v < 0 ? "text-red-700" : ""}`}>{gh(v)}</div>
          </div>
        ))}
      </div>
      {costs.layers.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow><TableHead>Acquired</TableHead><TableHead>From</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Left</TableHead><TableHead className="text-right">Unit cost</TableHead><TableHead>Cost basis</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {costs.layers.map((l) => (
              <TableRow key={l.layerId}>
                <TableCell className="text-xs">{day(l.date)}</TableCell>
                <TableCell className="text-xs">{l.label}</TableCell>
                <TableCell className="text-right tabular-nums">{qty(l.quantity)}</TableCell>
                <TableCell className="text-right tabular-nums">{qty(l.remaining)}</TableCell>
                <TableCell className="text-right tabular-nums">{gh(l.unitCost)}</TableCell>
                <TableCell className="text-xs">{l.costSource === "Estimated" ? <Badge variant="outline" className="border-amber-300 text-amber-700">Estimated</Badge> : (l.costSource ?? "—")}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  )
}

export function BatchDetailDialog({ batchId, onOpenChange, onChanged }: {
  batchId: number | null
  onOpenChange: (open: boolean) => void
  onChanged?: () => void
}) {
  const { toast } = useToast()
  const [d, setD] = useState<BatchDetail | null>(null)
  const [costs, setCosts] = useState<TrackedCosts | null>(null)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setD(null); setCosts(null); setReason("")
    if (!batchId) return
    let live = true
    getBatchDetail(batchId).then((r) => { if (live) setD(r) })
      .catch((e) => toast({ title: "Could not load the batch", description: e?.message, variant: "destructive" }))
    getTrackedCosts("batch", batchId).then((c) => { if (live) setCosts(c) })
    return () => { live = false }
  }, [batchId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function toggle() {
    if (!d) return
    setBusy(true)
    try {
      const r = await setBatchStatus(d.batchId, d.status === "Blocked" ? "Release" : "Block", reason.trim() || undefined)
      setD(r); setReason("")
      toast({ title: r.status === "Blocked" ? "Batch blocked" : "Batch released" })
      onChanged?.()
    } catch (e: any) {
      toast({ title: "Could not change the batch", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <Dialog open={batchId != null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{d ? `${d.productName} — ${d.lotNumber ?? d.internalRef}` : "Batch"}</DialogTitle>
          <DialogDescription>Where this batch came from, what is left, and who received it.</DialogDescription>
        </DialogHeader>
        {!d ? <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div> : (
          <div className="space-y-5">
            <div className="flex flex-wrap gap-2">
              {d.status === "Blocked" && <Badge className="bg-red-100 text-red-800">Blocked</Badge>}
              {d.expired && <Badge className="bg-red-100 text-red-800">Expired</Badge>}
              {!d.expired && d.daysToExpiry != null && d.daysToExpiry <= 30 && <Badge className="bg-amber-100 text-amber-800">Expires in {d.daysToExpiry} days</Badge>}
              {d.isPreTracking && <Badge variant="outline">Stock from before batch tracking</Badge>}
            </div>
            <Facts rows={[
              ["Lot / batch no.", d.lotNumber], ["Internal ref", d.internalRef], ["Manufacturer", d.manufacturer],
              ["Manufactured", day(d.mfgDate)], ["Expiry", day(d.expiryDate)], ["On hand", `${qty(d.qtyOnHand)} ${d.unit}`],
              ["Received", `${qty(d.qtyReceived)} ${d.unit}`],
              ...(d.status === "Blocked" ? [["Blocked because", d.blockReason] as [string, React.ReactNode], ["Blocked by", d.blockedBy] as [string, React.ReactNode]] : []),
            ]} />

            <Section title={d.status === "Blocked" ? "Release the batch" : "Block the batch (recall, quality hold)"}>
              <p className="text-xs text-slate-500">
                {d.status === "Blocked" ? "Released stock can be sold and used again." : "A blocked batch cannot be sold, loaded or used until it is released. It can still be written off or returned."}
              </p>
              <Textarea rows={2} placeholder={d.status === "Blocked" ? "Note (optional)" : "Why is it blocked? (required)"} value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button size="sm" variant={d.status === "Blocked" ? "outline" : "destructive"} disabled={busy || (d.status !== "Blocked" && reason.trim().length < 3)} onClick={toggle}>
                {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : d.status === "Blocked" ? <Unlock className="mr-1 h-4 w-4" /> : <Lock className="mr-1 h-4 w-4" />}
                {d.status === "Blocked" ? "Release batch" : "Block batch"}
              </Button>
            </Section>

            <Section title="Customers who received this batch">
              {d.customers.length === 0 ? <p className="text-sm text-slate-500">None sold yet.</p> : (
                <Table>
                  <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead>Sales</TableHead><TableHead>Last</TableHead><TableHead className="text-right">Quantity</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {d.customers.map((c, i) => (
                      <TableRow key={`${c.customerId}-${i}`}>
                        <TableCell>{c.customerName ?? "Walk-in"}</TableCell>
                        <TableCell className="text-xs">{c.sales.map((s, j) => (
                          <span key={s.saleId}>{j > 0 && ", "}<Link className="text-blue-700 hover:underline" href={`/generic-sales/${s.saleId}`}>{s.receiptNumber || `#${s.saleId}`}</Link></span>
                        ))}</TableCell>
                        <TableCell className="text-xs">{day(c.lastDate)}</TableCell>
                        <TableCell className="text-right tabular-nums">{qty(c.quantity)} {d.unit}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>

            {costs && <CostsSection costs={costs} />}
            {d && <AdditionalCostsFor productId={d.productId} target={{ type: "Batch", batchId: d.batchId, label: `${d.productName} · Batch ${d.lotNumber ?? d.internalRef}` }}
              onChanged={() => getTrackedCosts("batch", d.batchId).then(setCosts).catch(() => {})} />}

            <Section title="Movements"><MovementsTable rows={d.movements} unit={d.unit} /></Section>

            {d.events.length > 0 && (
              <Section title="Batch history">
                <ul className="space-y-1 text-xs text-slate-600">
                  {d.events.map((e, i) => <li key={i}>{fmtDateTime(e.at)} · {e.action}{e.reason ? ` — ${e.reason}` : ""}{e.by ? ` (${e.by})` : ""}</li>)}
                </ul>
              </Section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

const STATE_TONE: Record<string, string> = {
  Available: "bg-emerald-100 text-emerald-800", Reserved: "bg-blue-100 text-blue-800", Unavailable: "bg-amber-100 text-amber-800",
}

/** a short plain-words state for an individual item */
export function unitStateLabel(u: { ownership: string; physical: string; availability: string; disposition: string | null }) {
  if (u.ownership !== "Owned") return u.disposition && u.disposition !== "None" ? u.disposition : "Not in stock"
  if (u.physical === "Loaded") return "On a delivery vehicle"
  return u.availability
}

export function UnitDetailDialog({ unitId, onOpenChange }: { unitId: number | null; onOpenChange: (open: boolean) => void }) {
  const { toast } = useToast()
  const [d, setD] = useState<UnitDetail | null>(null)
  const [costs, setCosts] = useState<TrackedCosts | null>(null)

  useEffect(() => {
    setD(null); setCosts(null)
    if (!unitId) return
    let live = true
    getUnitDetail(unitId).then((r) => { if (live) setD(r) })
      .catch((e) => toast({ title: "Could not load the item", description: e?.message, variant: "destructive" }))
    getTrackedCosts("unit", unitId).then((c) => { if (live) setCosts(c) })
    return () => { live = false }
  }, [unitId]) // eslint-disable-line react-hooks/exhaustive-deps

  const state = d ? unitStateLabel(d) : ""
  return (
    <Dialog open={unitId != null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{d ? `${d.productName} — ${d.identifierLabel} ${d.identifier}` : "Item"}</DialogTitle>
          <DialogDescription>One physical item: its identifiers, where it is, and its history.</DialogDescription>
        </DialogHeader>
        {!d ? <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div> : (
          <div className="space-y-5">
            <div className="flex flex-wrap gap-2">
              <Badge className={STATE_TONE[state] ?? "bg-slate-100 text-slate-700"}>{state}</Badge>
              {d.reservedFor && <Link href={`/generic-customer-orders/${d.reservedFor.orderId}`}><Badge variant="outline">Reserved for order #{d.reservedFor.orderId}</Badge></Link>}
              {d.acquisitionCount > 1 && <Badge variant="outline">Acquired {d.acquisitionCount} times</Badge>}
            </div>
            <Facts rows={[
              ...d.identifiers.map((i) => [i.label, i.value] as [string, React.ReactNode]),
              ["Internal ref", d.internalRef], ["Condition", d.condition], ["Belongs to", d.scope],
              ...(d.unavailableReason ? [["Unavailable because", d.unavailableReason] as [string, React.ReactNode]] : []),
            ]} />
            {d.notes && <p className="text-sm text-slate-600">{d.notes}</p>}

            {d.sales.length > 0 && (
              <Section title="Sales">
                <ul className="space-y-1 text-sm">
                  {d.sales.map((s) => (
                    <li key={s.saleId}>
                      <Link className="text-blue-700 hover:underline" href={`/generic-sales/${s.saleId}`}>{s.receiptNumber || `Sale #${s.saleId}`}</Link>
                      {" "}· {day(s.date)} · {s.customerName ?? "Walk-in"} · {s.status}
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {costs && <CostsSection costs={costs} />}
            {d && <AdditionalCostsFor productId={d.productId} target={{ type: "Unit", unitId: d.unitId, label: `${d.productName} · ${d.identifier}` }}
              onChanged={() => getTrackedCosts("unit", d.unitId).then(setCosts).catch(() => {})} />}

            <Section title="Movements"><MovementsTable rows={d.movements} /></Section>

            <CorrectIdentifier unit={d} onDone={setD} />

            {d.corrections.length > 0 && (
              <Section title="Identifier corrections">
                <ul className="space-y-1 text-xs text-slate-600">
                  {d.corrections.map((c, i) => <li key={i}>{fmtDateTime(c.changedat)} · {c.oldvalue} → {c.newvalue} — {c.reason}</li>)}
                </ul>
              </Section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** 711: fix a mistyped identifier on the same item (needs approve rights; the API checks) */
function CorrectIdentifier({ unit, onDone }: { unit: UnitDetail; onDone: (u: UnitDetail) => void }) {
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [key, setKey] = useState<string>("")
  const [value, setValue] = useState("")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const current = unit.identifiers.find((i) => i.key === key) ?? unit.identifiers.find((i) => i.primary)
  if (!open) return <Button variant="outline" size="sm" onClick={() => { setOpen(true); setKey(unit.identifiers.find((i) => i.primary)?.key ?? ""); setValue("") }}>Correct an identifier</Button>
  return (
    <Section title="Correct an identifier">
      <p className="text-xs text-slate-500">For a value typed wrongly. The item keeps its history and costs; the old value is kept in the corrections list.</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <select className="h-9 rounded-md border px-2 text-sm" value={key} onChange={(e) => setKey(e.target.value)}>
          {unit.identifiers.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}
        </select>
        <Input placeholder={`New value (now ${current?.value ?? "—"})`} value={value} onChange={(e) => setValue(e.target.value)} />
        <Input placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || reason.trim().length < 3} onClick={async () => {
          setBusy(true)
          try {
            const r = await correctIdentifier(unit.unitId, key || null, value, reason.trim())
            onDone(r); setOpen(false); setValue(""); setReason("")
            toast({ title: "Identifier corrected" })
          } catch (e: any) {
            toast({ title: "Could not correct it", description: e?.message, variant: "destructive" })
          } finally { setBusy(false) }
        }}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save correction</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </Section>
  )
}
