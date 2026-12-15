"use client"

// Administration history: every recorded administration, with what it drew,
// which flocks it went to and what it cost. Reversal (reason required) puts
// the stock back on its lots and takes the medicine off the flock records;
// the administration stays in the list marked Reversed.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Loader2, RotateCcw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ReasonDialog } from "@/components/closing/daily-closing-dialogs"
import { STOCK_REVERSAL_REASONS } from "@/lib/reversal-reasons"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { downloadCsv } from "@/lib/utils/download-csv"
import { ADMIN_TYPES, getAdministrationDetail, reverseAdministration, type AdministrationDetail, type AdministrationRow } from "@/lib/api/medications"
import { Empty, Pill, fmtQ, td, th } from "./bits"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

export function AdministrationTab({
  rows, from, to, onRange, canCreate, canReverse, onRecord, onChanged, healthRecordId, onClearHealth,
}: {
  rows: AdministrationRow[]
  from: string
  to: string
  onRange: (from: string, to: string) => void
  canCreate: boolean
  canReverse: boolean
  onRecord: () => void
  onChanged: () => void
  healthRecordId: number | null
  onClearHealth: () => void
}) {
  const fmt = useFmt()
  const [search, setSearch] = useState("")
  const [type, setType] = useState("all")
  const [status, setStatus] = useState("Posted")
  const [open, setOpen] = useState<AdministrationRow | null>(null)

  const s = search.trim().toLowerCase()
  const shown = useMemo(() => rows.filter((r) =>
    (type === "all" || r.admintype === type)
    && (status === "all" || r.status === status)
    && (healthRecordId == null || r.healthrecordid === healthRecordId)
    && (!s || [r.adminno, r.products, r.flocks, r.batchname, r.reason, r.responsible].some((x) => (x ?? "").toLowerCase().includes(s)))), [rows, type, status, s, healthRecordId])

  const total = shown.filter((r) => r.status === "Posted").reduce((a, r) => a + r.totalcost, 0)

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
        <div className="relative min-w-[10rem] flex-1">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="h-9 pl-8" placeholder="Search number, product, flock, reason" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Input type="date" className="h-9 w-36" value={from} onChange={(e) => onRange(e.target.value, to)} aria-label="From" />
        <Input type="date" className="h-9 w-36" value={to} onChange={(e) => onRange(from, e.target.value)} aria-label="To" />
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="h-9 w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All types</SelectItem>{ADMIN_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="h-9 w-32"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="Posted">Recorded</SelectItem><SelectItem value="Reversed">Reversed</SelectItem><SelectItem value="all">All</SelectItem></SelectContent>
        </Select>
        <Button variant="outline" size="sm" className="h-9" onClick={() => downloadCsv(`administrations-${from}-${to}.csv`,
          ["No", "Date", "Type", "Products", "Flocks", "Batch", "Route", "Reason", "Given by", "Cost", "Status"],
          shown.map((r) => [r.adminno, r.administereddate, r.admintype, r.products, r.flocks, r.batchname, r.route, r.reason, r.responsible, r.totalcost, r.status]))}>Export</Button>
      </div>
      {healthRecordId != null && (
        <div className="flex items-center justify-between border-b border-slate-100 bg-violet-50 px-3 py-2 text-xs text-violet-800">
          Showing administrations linked to health record #{healthRecordId}.
          <button className="underline" onClick={onClearHealth}>Show all</button>
        </div>
      )}

      {rows.length === 0 ? (
        <Empty title="No administrations in this period"
          body="Record what was given to birds: the stock, the flock's records and the cost are updated in one step."
          action={canCreate ? <Button size="sm" onClick={onRecord}>Record first administration</Button> : undefined} />
      ) : shown.length === 0 ? <Empty title="Nothing matches these filters" /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50"><tr>
              <th className={th}>No. / date</th><th className={th}>Type</th><th className={th}>Products</th><th className={th}>Flocks</th>
              <th className={`${th} text-right`}>Cost</th><th className={th}>Status</th>
            </tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50/60" onClick={() => setOpen(r)}>
                  <td className={td}><div className="font-medium text-slate-900">{r.adminno}</div><div className="text-xs text-slate-500">{r.administereddate}{r.administeredtime ? ` ${r.administeredtime.slice(0, 5)}` : ""}</div></td>
                  <td className={td}>{r.admintype}{r.route && <div className="text-xs text-slate-500">{r.route}</div>}</td>
                  <td className={td}>{r.products}{r.reason && <div className="text-xs text-slate-500">{r.reason}</div>}</td>
                  <td className={td}>{r.scope === "Batch" ? <span>{r.batchname} <span className="text-xs text-slate-500">({r.flockcount} flocks)</span></span> : r.flocks}</td>
                  <td className={`${td} text-right tabular-nums`}>{fmt(r.totalcost)}</td>
                  <td className={td}><Pill tone={r.status === "Posted" ? "ok" : "muted"}>{r.status === "Posted" ? "Recorded" : "Reversed"}</Pill></td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="border-t border-slate-200 font-medium"><td className={td} colSpan={4}>Total recorded cost</td><td className={`${td} text-right tabular-nums`}>{fmt(total)}</td><td /></tr></tfoot>
          </table>
        </div>
      )}

      <AdministrationDetailDialog row={open} canReverse={canReverse} onClose={() => setOpen(null)} onChanged={onChanged} />
    </div>
  )
}

export function AdministrationDetailDialog({ row, canReverse, onClose, onChanged }: { row: AdministrationRow | null; canReverse: boolean; onClose: () => void; onChanged: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [detail, setDetail] = useState<AdministrationDetail | null>(null)
  const [reversing, setReversing] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!row) return
    setDetail(null)
    getAdministrationDetail(row.id).then(setDetail).catch(() => setDetail({ lines: [] }))
  }, [row])

  async function reverse(reason: string) {
    if (!row || busy) return
    setBusy(true)
    try {
      await reverseAdministration(row.id, reason)
      toast({ title: `${row.adminno} reversed`, description: "Stock went back to its lots and the medicine was taken off the flock records." })
      setReversing(false); onClose(); onChanged()
    } catch (e: any) {
      toast({ title: "Could not reverse", description: e?.message, variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Dialog open={!!row && !reversing} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          {row && (
            <>
              <DialogHeader>
                <DialogTitle>{row.adminno} · {row.admintype}</DialogTitle>
                <DialogDescription>
                  {row.administereddate}{row.route ? ` · ${row.route}` : ""}{row.reason ? ` · ${row.reason}` : ""}
                  {row.status === "Reversed" && ` · Reversed by ${row.reversedby}: ${row.reversalreason}`}
                </DialogDescription>
              </DialogHeader>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                <dt className="text-slate-500">Given by</dt><dd>{row.responsible ?? "–"}</dd>
                <dt className="text-slate-500">Vet</dt><dd>{row.veterinarian ?? "–"}</dd>
                <dt className="text-slate-500">Recorded by</dt><dd>{row.postedby}</dd>
                <dt className="text-slate-500">Health record</dt><dd>{row.healthrecordid ? <Link className="text-violet-700 underline" href="/health">#{row.healthrecordid}</Link> : "–"}</dd>
              </dl>
              {row.notes && <p className="text-sm text-slate-700">{row.notes}</p>}
              {!detail ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" /> : detail.lines.map((l) => (
                <div key={l.lineId} className="rounded-lg border border-slate-200 p-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="font-medium">{l.itemName} · {fmtQ(l.quantity)} {l.unit}</div>
                    <div className="tabular-nums">{fmt(l.totalCost)}</div>
                  </div>
                  <div className="mt-1 space-y-0.5 text-xs text-slate-600">
                    <div>Lot{l.lotsDrawn.length === 1 ? "" : "s"} drawn: {l.lotsDrawn.length ? l.lotsDrawn.join(", ") : "–"}{l.lotChoiceReason ? ` (chosen: ${l.lotChoiceReason})` : ""}</div>
                    {l.doseInstructions && <div>Dose: {l.doseInstructions}</div>}
                    <div>
                      Withdrawal: {l.eggWithdrawalDays == null && l.meatWithdrawalDays == null ? <span className="text-amber-700">Not verified</span>
                        : <>eggs {l.eggWithdrawalDays ?? "not verified"} d, meat {l.meatWithdrawalDays ?? "not verified"} d <span className="text-slate-400">({l.withdrawalSource})</span></>}
                    </div>
                  </div>
                  <table className="mt-2 w-full text-xs">
                    <thead><tr className="text-left text-slate-500"><th className="py-1">Flock</th><th>Batch</th><th className="text-right">Birds</th><th className="text-right">Quantity</th><th className="text-right">Cost</th></tr></thead>
                    <tbody>
                      {l.targets.map((t) => (
                        <tr key={t.flockId} className="border-t border-slate-100">
                          <td className="py-1"><Link className="hover:underline" href={`/flocks/${t.flockId}`}>{t.flockName}</Link>{t.createdRecord && <span className="ml-1 text-slate-400">(record made)</span>}</td>
                          <td>{t.batchName ?? "–"}</td>
                          <td className="text-right tabular-nums">{t.birds?.toLocaleString() ?? "–"}</td>
                          <td className="text-right tabular-nums">{fmtQ(t.quantity)}</td>
                          <td className="text-right tabular-nums">{t.totalCost == null ? "–" : fmt(t.totalCost)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {l.targets.some((t) => t.reversalNote) && <p className="mt-1 text-xs text-slate-500">{l.targets.find((t) => t.reversalNote)?.reversalNote}</p>}
                </div>
              ))}
              <div className="flex justify-end gap-2">
                <ViewImpactButton type="medication" id={row.id} label className="border" />
                {row.status === "Posted" && canReverse && (
                  <Button variant="outline" onClick={() => setReversing(true)}><RotateCcw className="mr-1 h-4 w-4" />Reverse</Button>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <ReasonDialog
        open={reversing}
        onOpenChange={(o) => !o && setReversing(false)}
        title={`Reverse ${row?.adminno ?? ""}?`}
        description="The medicine goes back to its lots and comes off each flock's record for the day. The administration stays in the list as Reversed. To correct it, reverse and record it again."
        confirmLabel="Reverse"
        busy={busy}
        destructive
        options={STOCK_REVERSAL_REASONS}
        onConfirm={reverse}
      />
    </>
  )
}
