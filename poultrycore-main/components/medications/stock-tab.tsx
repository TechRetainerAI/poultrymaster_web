"use client"

// Medicine Stock: the medicine and vaccine raw-material items and their lots,
// straight from the purchase lots the inventory already keeps. Nothing here is
// a second balance: quantity and value are the lots' remaining quantity and
// cost, the same numbers the draw engine uses.

import { useEffect, useMemo, useState } from "react"
import { History, MoreHorizontal, Pencil, Search, ShieldAlert, ShoppingCart, Syringe, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useFmt } from "@/lib/currency"
import { downloadCsv } from "@/lib/utils/download-csv"
import { listMedicineImages, stateTone, type MedicineLot, type MedicineStockRow } from "@/lib/api/medications"
import { Empty, Pill, fmtQ, td, th } from "./bits"
import { DisposeLotDialog, LotDetailsDialog, LotHistoryDialog, LotStatusDialog } from "./lot-dialogs"
import { ProductDetailsDialog } from "./product-details-dialog"

export function StockTab({
  stock, lots, businessDate, warnDays, canEdit, canCreate, onChanged, onAdminister, onWarnDays, onBuy, onAdd,
}: {
  stock: MedicineStockRow[]
  lots: MedicineLot[]
  businessDate: string
  warnDays: number
  canEdit: boolean
  canCreate: boolean
  onChanged: () => void
  onAdminister: (itemId: number) => void
  onWarnDays: (days: number) => void
  /** Opens the Record Purchase dialog on this page, item preselected. */
  onBuy: (itemId: number) => void
  /** Opens the Add medication dialog on this page. */
  onAdd: () => void
}) {
  const fmt = useFmt()
  // 552: the main picture (sortorder 1) of each medicine, shown beside its name.
  const [images, setImages] = useState<Map<number, string>>(new Map())
  useEffect(() => {
    listMedicineImages().then((r) => setImages(new Map(r.filter((x) => x.sortorder === 1).map((x) => [x.itemid, x.imageurl])))).catch(() => setImages(new Map()))
  }, [stock])
  const [view, setView] = useState<"products" | "lots">("products")
  const [search, setSearch] = useState("")
  const [category, setCategory] = useState("all")
  const [status, setStatus] = useState("all")
  const [itemFilter, setItemFilter] = useState<number | null>(null)
  const [details, setDetails] = useState<MedicineLot | null>(null)
  const [statusLot, setStatusLot] = useState<MedicineLot | null>(null)
  const [dispose, setDispose] = useState<MedicineLot | null>(null)
  const [history, setHistory] = useState<MedicineLot | null>(null)
  const [productOpen, setProductOpen] = useState<MedicineStockRow | null>(null)

  const categories = useMemo(() => [...new Set(stock.map((s) => s.category))].sort(), [stock])
  const s = search.trim().toLowerCase()

  const products = stock.filter((p) =>
    (!s || p.itemname.toLowerCase().includes(s))
    && (category === "all" || p.category === category)
    && (status === "all" || p.status === status || (status === "attention" && p.status !== "Available")))

  const lotRows = lots.filter((l) =>
    (!s || l.itemname.toLowerCase().includes(s) || (l.lotnumber ?? "").toLowerCase().includes(s))
    && (category === "all" || l.category === category)
    && (itemFilter == null || l.itemid === itemFilter)
    && (status === "all" || l.state === status || (status === "attention" && l.state !== "Available")))

  const productStatuses = ["Available", "Low stock", "Expiring soon", "Has expired lots", "Expired", "Quarantined", "Out of stock"]
  const lotStates = ["Available", "Expiring soon", "Expired", "Quarantined", "Recalled"]

  function exportCsv() {
    if (view === "products") {
      downloadCsv(`medicine-stock-${businessDate}.csv`,
        ["Product", "Category", "Usable", "On hand", "Unit", "Stock value", "Earliest expiry", "Expired qty", "Status"],
        products.map((p) => [p.itemname, p.category, p.usable, p.onhand, p.unitofmeasure, p.stockvalue, p.earliestexpiry, p.expiredqty, p.status]))
    } else {
      downloadCsv(`medicine-lots-${businessDate}.csv`,
        ["Product", "Lot", "Bought", "Supplier", "Expiry", "State", "Remaining", "Unit", "Value", "Stored at"],
        lotRows.map((l) => [l.itemname, l.lotnumber, l.purchasedate, l.suppliername, l.expirydate, l.state, l.remainingqty, l.unitofmeasure, l.remainingvalue, l.storagelocation]))
    }
  }

  const missingExpiry = lots.filter((l) => !l.expirydate && !l.isreversed).length

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
      {/* One compact toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
        <div className="flex rounded-md border border-slate-200 p-0.5 text-xs">
          {(["products", "lots"] as const).map((v) => (
            <button key={v} onClick={() => { setView(v); setStatus("all") }} className={`rounded px-2.5 py-1 ${view === v ? "bg-slate-900 text-white" : "text-slate-600"}`}>
              {v === "products" ? "Products" : "Lots & expiry"}
            </button>
          ))}
        </div>
        <div className="relative min-w-[10rem] flex-1">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="h-9 pl-8" placeholder={view === "lots" ? "Search product or lot number" : "Search product"} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="h-9 w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="h-9 w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any status</SelectItem>
            <SelectItem value="attention">Needs attention</SelectItem>
            {(view === "products" ? productStatuses : lotStates).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
          </SelectContent>
        </Select>
        {view === "lots" && itemFilter != null && (
          <Button variant="ghost" size="sm" onClick={() => setItemFilter(null)}>Show all products</Button>
        )}
        <Select value={String(warnDays)} onValueChange={(v) => onWarnDays(Number(v))} disabled={!canEdit}>
          <SelectTrigger className="h-9 w-44" title="How early a lot is flagged as expiring"><SelectValue /></SelectTrigger>
          <SelectContent>{[30, 60, 90].map((d) => <SelectItem key={d} value={String(d)}>Warn {d} days before expiry</SelectItem>)}</SelectContent>
        </Select>
        <Button variant="outline" size="sm" className="h-9" onClick={exportCsv}>Export</Button>
      </div>

      {view === "lots" && missingExpiry > 0 && (
        <p className="border-b border-slate-100 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {missingExpiry} lot{missingExpiry === 1 ? " has" : "s have"} no expiry date recorded, so {missingExpiry === 1 ? "it" : "they"} cannot be warned about.
          Use <b>Edit details</b> to add the date from the label. This does not change quantity or value.
        </p>
      )}

      {view === "products" ? (
        stock.length === 0 ? (
          <Empty title="No medicines or vaccines yet"
            body="Medicines are inventory items like any other. Add one, then record its purchase; it appears here with its stock and expiry."
            action={<Button size="sm" onClick={onAdd}>Add medication</Button>} />
        ) : products.length === 0 ? <Empty title="Nothing matches these filters" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50"><tr>
                <th className={th}>Product</th><th className={th}>Category</th><th className={`${th} text-right`}>Usable</th>
                <th className={`${th} text-right`}>Stock value</th><th className={th}>Earliest expiry</th><th className={th}>Status</th><th className={th} />
              </tr></thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.itemid} className="border-t border-slate-100 hover:bg-slate-50/60">
                    <td className={td}>
                      <div className="flex items-center gap-2">
                        {images.get(p.itemid) && <img src={images.get(p.itemid)} alt="" className="h-9 w-9 shrink-0 rounded-md border object-cover" />}
                        <button type="button" className="text-left font-medium text-slate-900 hover:text-violet-700 hover:underline" onClick={() => setProductOpen(p)}>{p.itemname}</button>
                      </div>
                      {(p.strength || p.manufacturer) && <div className="text-xs text-slate-500">{[p.strength, p.productform, p.manufacturer].filter(Boolean).join(" · ")}</div>}
                      {p.isadministrable && p.eggwithdrawaldays == null && p.meatwithdrawaldays == null && !/(supplement|vitamin)/i.test(p.category) && (
                        <div className="text-[11px] text-amber-700">Withdrawal not verified</div>
                      )}
                      <div className="text-xs text-slate-500">{p.lotcount} lot{p.lotcount === 1 ? "" : "s"}{p.usagemethod === "FEFO" ? " · earliest expiry used first" : ` · ${p.usagemethod}`}{!p.isactive ? " · inactive" : ""}</div>
                    </td>
                    <td className={td}>{p.category}</td>
                    <td className={`${td} text-right tabular-nums`}>
                      {fmtQ(p.usable)} <span className="text-xs text-slate-500">{p.unitofmeasure}</span>
                      {p.lotqty - p.usable > 0.0005 && <div className="text-[11px] text-rose-600">+{fmtQ(p.lotqty - p.usable)} not usable</div>}
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{fmt(p.stockvalue)}</td>
                    <td className={td}>{p.earliestexpiry ?? <span className="text-slate-400">{p.noexpirylots > 0 ? "not recorded" : "–"}</span>}</td>
                    <td className={td}><Pill tone={stateTone(p.status)}>{p.status}</Pill></td>
                    <td className={`${td} text-right`}>
                      <div className="flex justify-end gap-1">
                        {p.isadministrable && canCreate && p.usable > 0 && (
                          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => onAdminister(p.itemid)} title="Record administration"><Syringe className="h-4 w-4" /></Button>
                        )}
                        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => { setItemFilter(p.itemid); setView("lots"); setStatus("all") }}>Lots</Button>
                        <Button size="sm" variant={["Low stock", "Out of stock", "Expired"].includes(p.status) ? "default" : "ghost"} className="h-7 px-2" onClick={() => onBuy(p.itemid)}>
                          <ShoppingCart className="mr-1 h-3.5 w-3.5" />Buy
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setProductOpen(p)}
                          title={canEdit ? "Edit details (label, strength, storage, withdrawal)" : "View details"} aria-label={`${canEdit ? "Edit" : "View"} details of ${p.itemname}`}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : lotRows.length === 0 ? <Empty title="No lots match" body="Lots appear here once a medicine purchase is recorded." /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50"><tr>
              <th className={th}>Product / lot</th><th className={th}>Bought</th><th className={th}>Expiry</th><th className={th}>State</th>
              <th className={`${th} text-right`}>Left</th><th className={`${th} text-right`}>Value</th><th className={th}>Stored at</th><th className={th} />
            </tr></thead>
            <tbody>
              {lotRows.map((l) => (
                <tr key={l.lotid} className="border-t border-slate-100 hover:bg-slate-50/60">
                  <td className={td}>
                    <div className="font-medium text-slate-900">{l.itemname}</div>
                    <div className="text-xs text-slate-500">{l.lotnumber ?? `Lot #${l.lotid} (no lot number)`}{l.unitsperpack !== 1 && l.purchaseunit ? ` · 1 ${l.purchaseunit} = ${fmtQ(l.unitsperpack)} ${l.unitofmeasure ?? ""}` : ""}</div>
                  </td>
                  <td className={td}>{l.purchasedate}<div className="text-xs text-slate-500">{l.suppliername}</div></td>
                  <td className={td}>
                    {l.expirydate ?? <span className="text-slate-400">not recorded</span>}
                    {l.daystoexpiry != null && l.daystoexpiry >= 0 && l.daystoexpiry <= warnDays && <div className="text-xs text-amber-700">in {l.daystoexpiry} day{l.daystoexpiry === 1 ? "" : "s"}</div>}
                  </td>
                  <td className={td}><Pill tone={stateTone(l.state)}>{l.state}</Pill>{l.lotstatusreason && l.state !== "Available" && <div className="mt-0.5 max-w-[12rem] truncate text-xs text-slate-500" title={l.lotstatusreason}>{l.lotstatusreason}</div>}</td>
                  <td className={`${td} text-right tabular-nums`}>{fmtQ(l.remainingqty)} <span className="text-xs text-slate-500">{l.unitofmeasure}</span></td>
                  <td className={`${td} text-right tabular-nums`}>{fmt(l.remainingvalue)}</td>
                  <td className={td}>{l.storagelocation ?? <span className="text-slate-400">–</span>}</td>
                  <td className={`${td} text-right`}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label="Lot actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {canEdit && <DropdownMenuItem onClick={() => setDetails(l)}><Pencil className="mr-2 h-4 w-4" />Edit details</DropdownMenuItem>}
                        {canEdit && l.lotstatus !== "Disposed" && <DropdownMenuItem onClick={() => setStatusLot(l)}><ShieldAlert className="mr-2 h-4 w-4" />{l.lotstatus === "Available" ? "Quarantine / recall" : "Change status"}</DropdownMenuItem>}
                        {canCreate && l.remainingqty > 0 && <DropdownMenuItem onClick={() => setDispose(l)}><Trash2 className="mr-2 h-4 w-4" />Dispose of stock</DropdownMenuItem>}
                        <DropdownMenuItem onClick={() => setHistory(l)}><History className="mr-2 h-4 w-4" />History</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ProductDetailsDialog product={productOpen} canEdit={canEdit} onClose={() => setProductOpen(null)} onSaved={onChanged} />
      <LotDetailsDialog lot={details} onClose={() => setDetails(null)} onSaved={onChanged} />
      <LotStatusDialog lot={statusLot} onClose={() => setStatusLot(null)} onSaved={onChanged} />
      <DisposeLotDialog lot={dispose} businessDate={businessDate} onClose={() => setDispose(null)} onSaved={onChanged} />
      <LotHistoryDialog lot={history} onClose={() => setHistory(null)} />
    </div>
  )
}
