"use client"

// Car dealership -> Vehicle stock (553, reworked in Phase 4 Part 6). Each car is a serial unit (VIN) of
// its model product, so the counts and the value come from Generic stock: owned cars only. Consignment
// cars are the owners' and are counted apart. The stage tiles overlap (a reserved car can be in transit);
// "owned" is the total. Table view for many cars, card view with the dealer's own photos.
// Cost columns are empty for people not allowed to see cost (the server leaves them out).
// Links from the overview: ?stage=InPrep,  ?alert=docs | release | delayed.

import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Car, HandCoins, LayoutGrid, Loader2, PackagePlus, Rows3, Search, X } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { CarShell, StatusBadge } from "@/components/generic/cars/car-shell"
import { useCarSettings } from "@/components/generic/cars/use-car-settings"
import { getUserContext } from "@/lib/api/config"
import { getCarSetup, getCars, unitCostsOf, type CarVehicle } from "@/lib/api/generic-cars"
import { getProjectOptions, type ProjectOption } from "@/lib/api/generic-projects"
import { isSoldNow } from "@/lib/generic/car-sell-check"
import { usePermissions } from "@/hooks/use-permissions"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { ACQUISITIONS, CONDITIONS, STATUSES, carTitle, distinctText, labelOf, sameText } from "@/lib/generic/cars"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { cn } from "@/lib/utils"

const PAGE = 50
const INCOMING = ["Ordered", "AwaitingShipment", "InTransit", "AtPort", "Clearing"]
const SOLD = ["SoldPendingDvla", "Delivered"]
const GONE = ["Returned", "WrittenOff", "Withdrawn"]
type Show = "owned" | "available" | "incoming" | "reserved" | "prep" | "sold" | "consignment" | "all"

export default function CarStockPage() {
  return <Suspense fallback={null}><CarStock /></Suspense>
}

function CarStock() {
  const params = useSearchParams()
  const { toast } = useToast()
  const fmt = useFmt()
  const slowDays = useCarSettings()?.slowDays ?? 90
  const [loading, setLoading] = useState(true)
  const [cars, setCars] = useState<CarVehicle[]>([])
  const [canSeeCost, setCanSeeCost] = useState(false)
  const [view, setView] = useState<"table" | "cards">("table")
  const [show, setShow] = useState<Show>("owned")
  const [page, setPage] = useState(0)
  const [q, setQ] = useState("")
  const [f, setF] = useState({ make: "all", model: "all", year: "all", trim: "all", condition: "all", acquisition: "all", supplier: "all", shipment: "all",
    location: "all", project: "all", stage: params.get("stage") ?? "all", alert: params.get("alert") ?? "", minMileage: "", maxMileage: "", minCost: "", maxCost: "", minPrice: "", maxPrice: "" })
  const set = (p: Partial<typeof f>) => { setF((x) => ({ ...x, ...p })); setPage(0) }
  const { enabled: projectsOn } = useProjectsEnabled()
  const [projects, setProjects] = useState<ProjectOption[]>([])

  useEffect(() => {
    ;(async () => {
      try {
        const [setup, list] = await Promise.all([getCarSetup(), getCars()])
        setCanSeeCost(setup.canSeeCost); setCars(list)
      } catch (e: any) { toast({ title: "Could not load the cars", description: e?.message, variant: "destructive" }) }
      finally { setLoading(false) }
    })()
  }, [toast])
  useEffect(() => { if (projectsOn) getProjectOptions(true).then(setProjects).catch(() => {}) }, [projectsOn])
  useEffect(() => { if (params.get("stage") || params.get("alert")) setShow("all") }, [params])

  const owned = (c: CarVehicle) => c.ownership !== "Consignment" && !SOLD.includes(c.status) && !GONE.includes(c.status)
  const kpi = useMemo(() => {
    const o = cars.filter(owned)
    return {
      owned: o.length,
      available: o.filter((c) => c.status === "Available" && c.availability !== "Unavailable").length,
      incoming: o.filter((c) => INCOMING.includes(c.status)).length,
      reserved: o.filter((c) => c.status === "Reserved").length,
      prep: o.filter((c) => ["Received", "InPrep"].includes(c.status)).length,
      consignment: cars.filter((c) => c.ownership === "Consignment" && !SOLD.includes(c.status) && !GONE.includes(c.status)).length,
      value: o.reduce((a, c) => a + (c.stockValue ?? unitCostsOf(c)?.held ?? c.landedCost ?? 0), 0),
      aged: o.filter((c) => c.daysInStock > slowDays).length,
    }
  }, [cars, slowDays])

  const opts = useMemo(() => {
    const u = distinctText
    return {
      make: u(cars.map((c) => c.make)), model: u(cars.filter((c) => f.make === "all" || sameText(c.make, f.make)).map((c) => c.model)),
      year: u(cars.map((c) => c.yearMade)).reverse(), trim: u(cars.map((c) => c.trimLevel)), supplier: u(cars.map((c) => c.supplierName)),
      shipment: u(cars.map((c) => c.shipmentRef)), location: u(cars.map((c) => c.location)),
    }
  }, [cars, f.make])

  const costOf = (c: CarVehicle) => unitCostsOf(c)?.complete ?? c.landedCost ?? null
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    const num = (x: string) => (x === "" ? null : Number(x))
    return cars.filter((c) => {
      const isOwned = owned(c)
      if (show === "owned" && !isOwned) return false
      if (show === "available" && !(isOwned && c.status === "Available" && c.availability !== "Unavailable")) return false
      if (show === "incoming" && !(isOwned && INCOMING.includes(c.status))) return false
      if (show === "reserved" && c.status !== "Reserved") return false
      if (show === "prep" && !(isOwned && ["Received", "InPrep"].includes(c.status))) return false
      if (show === "sold" && !SOLD.includes(c.status)) return false
      if (show === "consignment" && c.ownership !== "Consignment") return false
      if (f.stage !== "all" && !f.stage.split(",").includes(c.status)) return false
      if (f.alert === "docs" && !(c.missingDocs?.length)) return false
      if (f.alert === "release" && !(SOLD.includes(c.status) && c.status !== "Delivered")) return false
      if (f.make !== "all" && !sameText(c.make, f.make)) return false
      if (f.model !== "all" && !sameText(c.model, f.model)) return false
      if (f.year !== "all" && String(c.yearMade) !== f.year) return false
      if (f.trim !== "all" && !sameText(c.trimLevel, f.trim)) return false
      if (f.condition !== "all" && c.condition !== f.condition) return false
      if (f.acquisition !== "all" && c.acquisition !== f.acquisition) return false
      if (f.supplier !== "all" && !sameText(c.supplierName, f.supplier)) return false
      if (f.shipment !== "all" && !sameText(c.shipmentRef, f.shipment)) return false
      if (f.location !== "all" && !sameText(c.location, f.location)) return false
      if (f.project !== "all") {
        const pid = unitCostsOf(c)?.projectId ?? null
        if (f.project === "general" ? pid != null : String(pid) !== f.project) return false
      }
      const mi = num(f.minMileage), ma = num(f.maxMileage), cmi = num(f.minCost), cma = num(f.maxCost), pmi = num(f.minPrice), pma = num(f.maxPrice)
      if (mi != null && (c.mileage ?? 0) < mi) return false
      if (ma != null && (c.mileage ?? 0) > ma) return false
      if (canSeeCost && cmi != null && (costOf(c) ?? 0) < cmi) return false
      if (canSeeCost && cma != null && (costOf(c) ?? 0) > cma) return false
      if (pmi != null && (c.askingPrice ?? 0) < pmi) return false
      if (pma != null && (c.askingPrice ?? 0) > pma) return false
      if (!s) return true
      return [c.vin, c.plateNo, c.make, c.model, c.stockNumber, c.trimLevel, c.exteriorColour, c.sale?.buyerName, c.reservation?.customerName]
        .some((x) => (x ?? "").toLowerCase().includes(s))
    })
  }, [cars, q, show, f, canSeeCost])
  const pageRows = shown.slice(page * PAGE, page * PAGE + PAGE)
  const anyFilter = Object.entries(f).some(([k, v]) => (k === "alert" ? v !== "" : v !== "all" && v !== ""))
  const farmId = getUserContext().farmId ?? null
  const { canOpen } = usePermissions()
  const maySell = canOpen("/generic-cars/sell")
  const mayBuy = canOpen("/generic-cars/buy")
  // `sellable` is the server's answer: a car that was sold and came back keeps its old sale on record but can be sold again
  const showSell = (c: CarVehicle) => maySell && (c.sellable || c.status === "Reserved") && c.ownership !== "Consignment" && !isSoldNow(c)

  const tiles: { key: Show; label: string; value: string | number }[] = [
    { key: "owned", label: "Total owned", value: kpi.owned },
    { key: "available", label: "Available for sale", value: kpi.available },
    { key: "incoming", label: "In transit / clearing", value: kpi.incoming },
    { key: "reserved", label: "Reserved", value: kpi.reserved },
    { key: "prep", label: "Under preparation", value: kpi.prep },
    { key: "consignment", label: "Consignment (not ours)", value: kpi.consignment },
  ]

  return (
    <CarShell title="Vehicle stock" subtitle="Every car, from the ship to the buyer's hands"
      actions={<>
        {maySell && <Button asChild variant="outline"><Link href="/generic-cars/sell"><HandCoins className="h-4 w-4 mr-1" /> Sell a car</Link></Button>}
        {mayBuy && <Button asChild><Link href="/generic-cars/buy"><PackagePlus className="h-4 w-4 mr-1" /> Acquire vehicle</Link></Button>}
      </>}>
      <div className={`grid gap-3 grid-cols-2 md:grid-cols-4 ${canSeeCost ? "xl:grid-cols-8" : "xl:grid-cols-6"}`}>
        {tiles.map((t) => (
          <button key={t.key} onClick={() => { setShow(t.key); setPage(0) }}
            className={cn("rounded-lg border bg-white px-3 py-2 text-left transition hover:border-indigo-300", show === t.key && "border-indigo-600 ring-1 ring-indigo-600")}>
            <div className="text-[11px] uppercase tracking-wide text-slate-500">{t.label}</div>
            <div className="text-lg font-semibold text-slate-900">{t.value}</div>
          </button>
        ))}
        {canSeeCost && <div className="col-span-2 rounded-lg border bg-white px-3 py-2"><div className="text-[11px] uppercase tracking-wide text-slate-500">Owned inventory value</div><div className="text-lg font-semibold break-words">{fmt(kpi.value)}</div></div>}
      </div>
      <p className="text-xs text-slate-500">The stage counts overlap (a reserved car may still be in transit). Total owned counts each owned car once. {kpi.aged > 0 && <span className="text-rose-600">{kpi.aged} owned for over {slowDays} days.</span>}</p>

      <div className="space-y-2 rounded-lg border bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
            <Input className="pl-8" placeholder="VIN / chassis, stock no., registration, make, model, buyer…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} />
          </div>
          <div className="w-44">
            <Select value={show} onValueChange={(v) => { setShow(v as Show); setPage(0) }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {[["owned", "Owned stock"], ["available", "Available"], ["incoming", "In transit / clearing"], ["reserved", "Reserved"], ["prep", "Under preparation"],
                  ["sold", "Sold"], ["consignment", "Consignment"], ["all", "Every car"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex rounded-md border p-0.5">
            <button title="Table" onClick={() => setView("table")} className={cn("rounded p-1.5", view === "table" ? "bg-indigo-600 text-white" : "text-slate-500")}><Rows3 className="h-4 w-4" /></button>
            <button title="Cards" onClick={() => setView("cards")} className={cn("rounded p-1.5", view === "cards" ? "bg-indigo-600 text-white" : "text-slate-500")}><LayoutGrid className="h-4 w-4" /></button>
          </div>
          {anyFilter && <Button variant="ghost" size="sm" onClick={() => set({ make: "all", model: "all", year: "all", trim: "all", condition: "all", acquisition: "all", supplier: "all", shipment: "all", location: "all", project: "all", stage: "all", alert: "", minMileage: "", maxMileage: "", minCost: "", maxCost: "", minPrice: "", maxPrice: "" })}><X className="h-4 w-4 mr-1" /> Clear filters</Button>}
        </div>
        <div className="grid gap-2 grid-cols-2 md:grid-cols-4 lg:grid-cols-8">
          <Pick label="Make" value={f.make} onChange={(v) => set({ make: v, model: "all" })} options={opts.make} />
          <Pick label="Model" value={f.model} onChange={(v) => set({ model: v })} options={opts.model} />
          <Pick label="Year" value={f.year} onChange={(v) => set({ year: v })} options={opts.year} />
          <Pick label="Trim" value={f.trim} onChange={(v) => set({ trim: v })} options={opts.trim} />
          <Pick label="Condition" value={f.condition} onChange={(v) => set({ condition: v })} options={CONDITIONS.map((c) => c.value)} labels={Object.fromEntries(CONDITIONS.map((c) => [c.value, c.label]))} />
          <Pick label="Came in as" value={f.acquisition} onChange={(v) => set({ acquisition: v })} options={ACQUISITIONS.map((c) => c.value)} labels={Object.fromEntries(ACQUISITIONS.map((c) => [c.value, c.label]))} />
          <Pick label="Supplier" value={f.supplier} onChange={(v) => set({ supplier: v })} options={opts.supplier} />
          <Pick label="Shipment" value={f.shipment} onChange={(v) => set({ shipment: v })} options={opts.shipment} />
          <Pick label="Stage" value={f.stage} onChange={(v) => set({ stage: v })} options={STATUSES.map((s) => s.value)} labels={Object.fromEntries(STATUSES.map((s) => [s.value, s.label]))} />
          <Pick label="Location" value={f.location} onChange={(v) => set({ location: v })} options={opts.location} />
          {projectsOn && <Pick label="Project" value={f.project} onChange={(v) => set({ project: v })} options={["general", ...projects.map((p) => String(p.projectId))]}
            labels={{ general: "General", ...Object.fromEntries(projects.map((p) => [String(p.projectId), p.label])) }} />}
          <Range label="Mileage" a={f.minMileage} b={f.maxMileage} onA={(v) => set({ minMileage: v })} onB={(v) => set({ maxMileage: v })} />
          <Range label="Asking price" a={f.minPrice} b={f.maxPrice} onA={(v) => set({ minPrice: v })} onB={(v) => set({ maxPrice: v })} />
          {canSeeCost && <Range label="Cost" a={f.minCost} b={f.maxCost} onA={(v) => set({ minCost: v })} onB={(v) => set({ maxCost: v })} />}
        </div>
        {f.alert && <p className="text-xs text-amber-700">Showing: {f.alert === "docs" ? "cars missing required documents" : f.alert === "release" ? "sold cars not yet released" : f.alert}</p>}
      </div>

      {loading ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
        : shown.length === 0 ? (
          <div className="rounded-lg border bg-white py-12 text-center text-slate-500">
            {cars.length === 0 ? <>No cars yet. <Link href="/generic-cars/buy" className="text-indigo-600 underline">Record the first car</Link>.</> : "No car matches."}
          </div>
        ) : view === "cards" ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {pageRows.map((c) => {
              const photo = toReceiptViewUrl(c.photoUrl, farmId)
              return (
                <div key={c.genericCarVehicleId} className="flex flex-col overflow-hidden rounded-lg border bg-white transition hover:shadow" data-testid="car-card">
                <Link href={`/generic-cars/${c.genericCarVehicleId}`} className="block flex-1">
                  <div className="grid h-36 place-items-center overflow-hidden bg-slate-100">
                    {photo ? <img src={photo} alt={carTitle(c)} className="h-36 w-full object-cover" /> : <div className="text-center text-xs text-slate-400"><Car className="mx-auto h-8 w-8" />No photo yet</div>}
                  </div>
                  <div className="space-y-1 p-3">
                    <div className="truncate font-medium text-slate-900">{carTitle(c)}</div>
                    <div className="truncate text-xs text-slate-500">VIN ending {c.vin.slice(-6)} · {labelOf(CONDITIONS, c.condition)}</div>
                    {c.sale && !isSoldNow(c) && <div className="truncate text-xs text-slate-500" title={`Sold to ${c.sale.buyerName} on ${c.sale.saleDate}`}>Bought back (sold to {c.sale.buyerName} on {c.sale.saleDate})</div>}
                    <div className="flex items-end justify-between gap-2">
                      <div className="text-xs">
                        {canSeeCost && <div className="text-slate-500">Cost {costOf(c) != null ? fmt(costOf(c)!) : "—"}</div>}
                        <div className="font-semibold text-slate-900">{c.askingPrice != null ? fmt(c.askingPrice) : "No price"}</div>
                      </div>
                      <StatusBadge status={c.status} availability={c.availability} />
                    </div>
                    {c.availability === "Unavailable" && c.unavailableReason && <div className="truncate text-[11px] text-rose-700" title={c.unavailableReason}>{c.unavailableReason}</div>}
                  </div>
                </Link>
                {showSell(c) && (
                  <div className="border-t p-2">
                    <Button size="sm" variant="outline" className="w-full" asChild><Link href={`/generic-cars/sell?car=${c.genericCarVehicleId}`}><HandCoins className="h-4 w-4 mr-1" />{c.status === "Reserved" ? "Sell to the customer" : "Sell"}</Link></Button>
                  </div>
                )}
                </div>
              )
            })}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>
                <th className="px-3 py-2">Vehicle</th><th className="px-3 py-2">VIN / stock no.</th><th className="px-3 py-2">Year</th><th className="px-3 py-2">Condition</th>
                <th className="px-3 py-2 text-right">Mileage</th>
                {canSeeCost && <th className="px-3 py-2 text-right">Acquisition</th>}
                {canSeeCost && <th className="px-3 py-2 text-right">Additional</th>}
                {canSeeCost && <th className="px-3 py-2 text-right">Complete cost</th>}
                <th className="px-3 py-2 text-right">Asking</th><th className="px-3 py-2 text-right">Age (days)</th><th className="px-3 py-2">Location</th>
                {projectsOn && <th className="px-3 py-2">Project</th>}
                <th className="px-3 py-2">Status</th><th className="px-3 py-2" />
              </tr></thead>
              <tbody>
                {pageRows.map((c) => {
                  const uc = unitCostsOf(c)
                  const pid = uc?.projectId ?? null
                  return (
                    <tr key={c.genericCarVehicleId} className="border-t hover:bg-slate-50">
                      <td className="px-3 py-2">
                        <Link href={`/generic-cars/${c.genericCarVehicleId}`} className="font-medium text-indigo-700 hover:underline">{carTitle(c)}</Link>
                        <div className="text-xs text-slate-500">{labelOf(ACQUISITIONS, c.acquisition)}{c.ownership === "Consignment" ? " · owner's car" : ""}{c.reservation ? ` · for ${c.reservation.customerName}` : ""}{c.sale ? (isSoldNow(c) ? ` · sold to ${c.sale.buyerName}` : ` · bought back (sold to ${c.sale.buyerName} on ${c.sale.saleDate})`) : ""}</div>
                      </td>
                      <td className="px-3 py-2 font-mono text-xs">{c.vin}<div className="text-slate-500">{c.stockNumber}{c.plateNo ? ` · ${c.plateNo}` : ""}</div></td>
                      <td className="px-3 py-2">{c.yearMade ?? "—"}</td>
                      <td className="px-3 py-2">{labelOf(CONDITIONS, c.condition)}</td>
                      <td className="px-3 py-2 text-right">{c.mileage != null ? `${c.mileage.toLocaleString()} ${c.mileageUnit ?? ""}` : "—"}</td>
                      {canSeeCost && <td className="px-3 py-2 text-right">{uc ? fmt(uc.purchase) : "—"}</td>}
                      {canSeeCost && <td className="px-3 py-2 text-right">{uc ? fmt(uc.additional) : "—"}</td>}
                      {canSeeCost && <td className="px-3 py-2 text-right font-medium">{costOf(c) != null ? fmt(costOf(c)!) : "—"}</td>}
                      <td className="px-3 py-2 text-right">{c.askingPrice != null ? fmt(c.askingPrice) : "—"}</td>
                      <td className={cn("px-3 py-2 text-right", c.daysInStock > slowDays && owned(c) && "font-medium text-rose-600")}>{c.daysInStock}</td>
                      <td className="px-3 py-2">{c.location ?? "—"}</td>
                      {projectsOn && <td className="px-3 py-2 text-xs">{pid ? projects.find((p) => p.projectId === pid)?.label ?? `#${pid}` : "General"}</td>}
                      <td className="px-3 py-2"><StatusBadge status={c.status} availability={c.availability} />{c.availability === "Unavailable" && c.unavailableReason && <div className="max-w-[180px] truncate text-[11px] text-slate-500" title={c.unavailableReason}>{c.unavailableReason}</div>}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {showSell(c) && (
                          <Button size="sm" variant="outline" asChild><Link href={`/generic-cars/sell?car=${c.genericCarVehicleId}`}>{c.status === "Reserved" ? "Sell to the customer" : "Sell"}</Link></Button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      {shown.length > PAGE && (
        <div className="flex items-center justify-end gap-2 text-sm text-slate-600">
          {page * PAGE + 1}–{Math.min(shown.length, page * PAGE + PAGE)} of {shown.length}
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={(page + 1) * PAGE >= shown.length} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      )}
    </CarShell>
  )
}

function Pick({ label, value, onChange, options, labels }: { label: string; value: string; onChange: (v: string) => void; options: string[]; labels?: Record<string, string> }) {
  return (
    <label className="space-y-0.5 text-[11px] text-slate-500">{label}
      <Select value={options.includes(value) || value === "all" ? value : "all"} onValueChange={onChange}>
        <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Any</SelectItem>
          {options.map((o) => <SelectItem key={o} value={o}>{labels?.[o] ?? o}</SelectItem>)}
        </SelectContent>
      </Select>
    </label>
  )
}

function Range({ label, a, b, onA, onB }: { label: string; a: string; b: string; onA: (v: string) => void; onB: (v: string) => void }) {
  return (
    <label className="space-y-0.5 text-[11px] text-slate-500">{label}
      <div className="flex gap-1">
        <Input className="h-8 text-sm" type="number" placeholder="from" value={a} onChange={(e) => onA(e.target.value)} />
        <Input className="h-8 text-sm" type="number" placeholder="to" value={b} onChange={(e) => onB(e.target.value)} />
      </div>
    </label>
  )
}
