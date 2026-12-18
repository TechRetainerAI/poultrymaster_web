"use client"

// Fashion -> Workshop (migration 693): every sewing order in progress, one column per stage
// (Pending cut -> Cutting -> Sewing -> Ready for fitting -> Alterations -> Ready for pickup).
// Drag a card to the next column (only allowed moves light up), or open it. Below: what was
// handed over or cancelled lately, and the fabric sold over the counter.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { AlertTriangle, Camera, Loader2, PlusCircle, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, FashionShell, StageBadge } from "@/components/generic/fashion/fashion-shell"
import { getFashionOrders, moveFashionOrder, type FashionOrderCard, type FashionStage } from "@/lib/api/generic-fashion"
import { BOARD_STAGES, nextStages, stageOf } from "@/lib/generic/fashion"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { fmtMoney } from "@/lib/currency"
import { cn } from "@/lib/utils"

export default function FashionBoardPage() {
  const { toast } = useToast()
  const [orders, setOrders] = useState<FashionOrderCard[] | null>(null)
  const [find, setFind] = useState("")
  const [drag, setDrag] = useState<FashionOrderCard | null>(null)
  const [alter, setAlter] = useState<null | { order: FashionOrderCard; note: string }>(null)

  const load = useCallback(() => {
    getFashionOrders(30).then(setOrders).catch((e) => { setOrders([]); toast({ title: "Could not load the orders", description: e?.message, variant: "destructive" }) })
  }, [toast])
  useEffect(() => { load() }, [load])

  const shown = useMemo(() => {
    const t = find.trim().toLowerCase()
    return (orders ?? []).filter((o) => !t || [o.orderNumber, o.customerName, o.customerPhone, o.styleName, o.staffName, o.summary]
      .some((x) => (x ?? "").toLowerCase().includes(t)))
  }, [orders, find])

  const move = async (o: FashionOrderCard, to: FashionStage, note?: string) => {
    try {
      await moveFashionOrder(o.orderId, to, note)
      toast({ title: `${o.orderNumber} → ${stageOf(to).label}` })
      load()
      return true
    } catch (e: any) { toast({ title: "Not moved", description: e?.message, variant: "destructive" }); return false }
  }

  const drop = (to: FashionStage) => {
    const o = drag
    setDrag(null)
    if (!o || o.stage === to) return
    if (!nextStages(o.stage).includes(to)) {
      toast({ title: "Not that way", description: `From ${stageOf(o.stage).label} it can go to: ${nextStages(o.stage).map((s) => stageOf(s).label).join(", ") || "nowhere"}.`, variant: "destructive" })
      return
    }
    if (to === "Alterations") { setAlter({ order: o, note: "" }); return }
    move(o, to)
  }

  const open = shown.filter((o) => BOARD_STAGES.includes(o.stage) && o.kind !== "Fabric")
  const done = shown.filter((o) => !BOARD_STAGES.includes(o.stage))
  const overdue = open.filter((o) => o.overdue).length

  return (
    <FashionShell title="Workshop" subtitle="Every outfit being made, by stage. Drag a card to move it on."
      actions={<Link href="/generic-fashion/new"><Button className="bg-violet-600 hover:bg-violet-700"><PlusCircle className="h-4 w-4" /> New order</Button></Link>}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="pl-8" placeholder="Find an order, client, tailor…" value={find} onChange={(e) => setFind(e.target.value)} />
        </div>
        <span className="text-sm text-slate-500">{open.length} in the workshop</span>
        {overdue > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-medium text-rose-700"><AlertTriangle className="h-3 w-3" /> {overdue} past pickup date</span>}
      </div>

      {orders === null ? (
        <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : (
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          {BOARD_STAGES.map((st) => {
            const cards = open.filter((o) => o.stage === st)
            const canDrop = !!drag && nextStages(drag.stage).includes(st)
            return (
              <div key={st}
                onDragOver={(e) => { if (canDrop) e.preventDefault() }}
                onDrop={() => drop(st)}
                className={cn("rounded-lg border bg-white p-2 min-h-[160px] space-y-2 transition",
                  canDrop && "ring-2 ring-violet-400 bg-violet-50/50", drag && !canDrop && drag.stage !== st && "opacity-60")}>
                <div className="flex items-center justify-between px-1">
                  <StageBadge stage={st} />
                  <span className="text-xs text-slate-400">{cards.length}</span>
                </div>
                <p className="px-1 text-[11px] text-slate-400">{stageOf(st).hint}</p>
                {cards.map((o) => (
                  <Link key={o.orderId} href={`/generic-fashion/orders/${o.orderId}`}
                    draggable onDragStart={() => setDrag(o)} onDragEnd={() => setDrag(null)}
                    className={cn("block rounded-md border p-2 text-sm hover:border-violet-300 hover:shadow-sm bg-white cursor-grab",
                      o.overdue && "border-rose-300")}>
                    <div className="flex items-center gap-1">
                      <span className="font-medium text-slate-900">{o.orderNumber}</span>
                      {o.hasPhoto && <Camera className="h-3 w-3 text-slate-400" />}
                      <span className="ml-auto text-xs text-slate-400">{o.kind === "Sewing" ? "own cloth" : ""}</span>
                    </div>
                    <div className="text-slate-700 truncate">{o.customerName ?? "Walk-in"}</div>
                    <div className="text-xs text-slate-500 truncate">{o.styleName || o.summary}</div>
                    <div className="mt-1 flex items-center gap-1 text-xs">
                      <span className={cn(o.overdue ? "text-rose-600 font-medium" : "text-slate-500")}>
                        {o.pickupDate ? `Pickup ${fmtBusinessDate(o.pickupDate)}` : ""}
                      </span>
                      {o.totals.balance > 0 && <span className="ml-auto text-amber-700">owes {fmtMoney(o.totals.balance)}</span>}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">{o.staffName ? `Tailor: ${o.staffName}` : "No tailor yet"}</div>
                  </Link>
                ))}
              </div>
            )
          })}
        </div>
      )}

      {done.length > 0 && (
        <Card title="Last 30 days: handed over, sold or cancelled">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Order</th><th>Client</th><th>What</th><th>Stage</th><th className="text-right">Total</th><th className="text-right">Owed</th></tr></thead>
              <tbody>
                {done.map((o) => (
                  <tr key={o.orderId} className="border-t">
                    <td className="py-1.5"><Link className="text-violet-700 hover:underline" href={`/generic-fashion/orders/${o.orderId}`}>{o.orderNumber}</Link></td>
                    <td>{o.customerName ?? "Walk-in"}</td>
                    <td className="max-w-[320px] truncate text-slate-600">{o.styleName || o.summary}</td>
                    <td>{o.kind === "Fabric" ? <span className="text-xs text-slate-500">Fabric sold</span> : <StageBadge stage={o.stage} />}</td>
                    <td className="text-right tabular-nums">{fmtMoney(o.totals.total)}</td>
                    <td className="text-right tabular-nums">{o.totals.balance > 0 ? fmtMoney(o.totals.balance) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Dialog open={!!alter} onOpenChange={(o) => !o && setAlter(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>What needs adjusting on {alter?.order.orderNumber}?</DialogTitle></DialogHeader>
          <Textarea rows={3} value={alter?.note ?? ""} placeholder="e.g. Take in the waist 1 inch, shorten the sleeves"
            onChange={(e) => alter && setAlter({ ...alter, note: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAlter(null)}>Close</Button>
            <Button className="bg-violet-600 hover:bg-violet-700" disabled={!alter?.note.trim()}
              onClick={async () => { if (alter && await move(alter.order, "Alterations", alter.note.trim())) setAlter(null) }}>
              Send to alterations
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </FashionShell>
  )
}
