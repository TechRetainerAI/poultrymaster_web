"use client"

// Medication Purchases tab on /poultry-medications: every purchase of a
// medicine / vaccine / supplement item, read from the same purchase records
// Inventory & Supply Purchases keeps (no separate purchase list). Lot number
// and expiry come from the medicine lot each purchase created.

import { useEffect, useMemo, useState } from "react"
import { Loader2, Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useFmt } from "@/lib/currency"
import { listPoultryRawMaterialPurchases, type PoultryRawMaterialPurchase } from "@/lib/api/poultry-inventory"
import { isHealthStockCategory, type MedicineLot, type MedicineStockRow } from "@/lib/api/medications"
import { Empty, Panel, Pill, fmtQ } from "./bits"

export function PurchasesTab({ stock, lots, from, to, onRange, canCreate, onBuy, reloadKey }: {
  stock: MedicineStockRow[]
  lots: MedicineLot[]
  from: string
  to: string
  onRange: (from: string, to: string) => void
  canCreate: boolean
  onBuy: (itemId?: number | null) => void
  /** Bumped by the page after a purchase is recorded, so the list refreshes. */
  reloadKey?: number
}) {
  const fmt = useFmt()
  const [rows, setRows] = useState<PoultryRawMaterialPurchase[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [item, setItem] = useState("all")

  const medicineIds = useMemo(() => new Set(stock.map((s) => s.itemid)), [stock])
  const lotById = useMemo(() => new Map(lots.map((l) => [l.lotid, l])), [lots])

  useEffect(() => {
    if (!from || !to) return
    setLoading(true); setError(null)
    listPoultryRawMaterialPurchases({ fromDate: from, toDate: to })
      .then((all) => setRows(all.filter((p) => medicineIds.has(p.poultryRawMaterialItemId) || isHealthStockCategory(p.category))))
      .catch((e) => setError(e?.message ?? "Could not load medication purchases."))
      .finally(() => setLoading(false))
  }, [from, to, medicineIds, reloadKey])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows
      .filter((p) => item === "all" || String(p.poultryRawMaterialItemId) === item)
      .filter((p) => !q || [p.itemName, p.supplierName, p.notes, p.receiptNumber, lotById.get(p.poultryRawMaterialPurchaseId)?.lotnumber]
        .some((v) => (v ?? "").toLowerCase().includes(q)))
      .sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate) || b.poultryRawMaterialPurchaseId - a.poultryRawMaterialPurchaseId)
  }, [rows, item, search, lotById])

  const live = shown.filter((p) => !p.isReversed)
  const total = live.reduce((s, p) => s + Number(p.totalCost ?? 0), 0)
  const paid = live.reduce((s, p) => s + Number(p.amountPaid ?? 0), 0)
  const owed = live.reduce((s, p) => s + Number(p.balance ?? 0), 0)

  return (
    <Panel
      title="Medication purchases"
      right={canCreate ? <Button size="sm" onClick={() => onBuy(item === "all" ? null : Number(item))}><Plus className="mr-1 h-4 w-4" />Record purchase</Button> : undefined}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2">
        <div className="relative">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search medicine, supplier, lot…" className="h-9 w-60 pl-8" />
        </div>
        <Select value={item} onValueChange={setItem}>
          <SelectTrigger className="h-9 w-56"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All medicines</SelectItem>
            {stock.map((s) => <SelectItem key={s.itemid} value={String(s.itemid)}>{s.itemname}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input type="date" value={from} onChange={(e) => onRange(e.target.value, to)} className="h-9 w-40" />
        <Input type="date" value={to} onChange={(e) => onRange(from, e.target.value)} className="h-9 w-40" />
        <div className="ml-auto text-xs text-slate-600">
          {live.length} purchase{live.length === 1 ? "" : "s"} · total <b className="tabular-nums">{fmt(total)}</b> · paid {fmt(paid)}
          {owed > 0 && <> · <span className="text-amber-700">owed {fmt(owed)}</span></>}
        </div>
      </div>

      {loading ? <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
        : error ? <p className="px-4 py-6 text-sm text-rose-700">{error}</p>
        : shown.length === 0 ? (
          <Empty title="No medication purchases in this period"
            body="Purchases recorded here or on Inventory & Supply Purchases for medicines, vaccines and supplements appear in this list."
            action={canCreate ? <Button size="sm" onClick={() => onBuy(null)}>Record purchase</Button> : undefined} />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Medicine</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Lot</TableHead>
                  <TableHead>Expiry</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead className="text-right">Remaining</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((p) => {
                  const lot = lotById.get(p.poultryRawMaterialPurchaseId)
                  return (
                    <TableRow key={p.poultryRawMaterialPurchaseId} className={p.isReversed ? "text-slate-400" : ""}>
                      <TableCell className="whitespace-nowrap tabular-nums">{p.purchaseDate?.slice(0, 10)}</TableCell>
                      <TableCell>
                        <div className="font-medium">{p.itemName ?? `Item #${p.poultryRawMaterialItemId}`}</div>
                        {p.receiptNumber && <div className="text-xs text-slate-500">{p.receiptNumber}</div>}
                      </TableCell>
                      <TableCell>{p.supplierName ?? "—"}</TableCell>
                      <TableCell className="text-xs">{lot?.lotnumber ?? "—"}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">{lot?.expirydate ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtQ(p.quantity)} {p.unitOfMeasure ?? ""}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(p.unitCost)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(p.totalCost)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(p.amountPaid)}</TableCell>
                      <TableCell className={`text-right tabular-nums ${p.balance > 0 && !p.isReversed ? "text-amber-700" : ""}`}>{fmt(p.balance)}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.isReversed ? "—" : `${fmtQ(p.remainingQuantity)} ${p.unitOfMeasure ?? ""}`}</TableCell>
                      <TableCell>
                        {p.isReversed ? <Pill tone="bad">Reversed</Pill>
                          : p.balance > 0 ? <Pill tone="warn">{p.amountPaid > 0 ? "Part paid" : "Unpaid"}</Pill>
                          : <Pill tone="ok">Paid</Pill>}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={7}>Total (excluding reversed)</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(total)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(paid)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(owed)}</TableCell>
                  <TableCell colSpan={2} />
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
    </Panel>
  )
}
