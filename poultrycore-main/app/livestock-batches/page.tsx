"use client"

// Intake Batches -- the poultry Flock Batch page for livestock, laid out the
// same way: farm totals, filters, then a table with a status badge and the
// row actions (cards on a phone). Animals bought or brought in together are
// divided into groups (poultry's Divide Into Flocks); a batch shows how many
// of its animals are not in a group yet.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowDown, ArrowUp, ArrowUpDown, Calendar, ChevronDown, DollarSign, Layers, Package, PawPrint, Pencil, Plus, RefreshCw, Search,
  ShoppingCart, Split, Trash2, Truck, Users, Warehouse, X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useIsMobile } from "@/hooks/use-mobile"
import { getUserContext } from "@/lib/api/config"
import { getSuppliers } from "@/lib/api/supplier"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { useToast } from "@/hooks/use-toast"
import {
  deleteBatch, divideBatch, listBatches, listPens, saveBatch,
  type BatchInput, type DivideGroupInput, type IntakeSource, type LivestockBatch, type LivestockPen,
} from "@/lib/api/livestock"
import { useLivestockSpecies } from "@/hooks/use-livestock-species"
import {
  AMBER_BUTTON, EmptyState, LivestockPage, LoadError, Loading, fmtDate, fmtMoney, fmtNum, todayIso,
} from "@/components/livestock/livestock-page"
import { AgeTextInput, BreedMultiSelect } from "@/components/livestock/breed-age-inputs"
import { QuickPensDialog } from "@/components/livestock/quick-pens-dialog"
import { AnimalPurchaseDialog } from "@/components/livestock/animal-purchase-dialog"
import { usePermissions } from "@/hooks/use-permissions"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const NONE = "__none"
const ALL = "__all"

const SOURCE_LABEL: Record<IntakeSource, string> = { Purchased: "Bought", Gift: "Gift", Transfer: "Another farm", Other: "Other" }
type Stage = "notDivided" | "part" | "divided"
const stageOf = (b: LivestockBatch): Stage => (b.unallocated <= 0 ? "divided" : b.allocated > 0 ? "part" : "notDivided")
function StageBadge({ b }: { b: LivestockBatch }) {
  const st = stageOf(b)
  return st === "divided"
    ? <Badge className="bg-green-100 text-green-800 border border-green-200 hover:bg-green-100">In groups</Badge>
    : st === "part"
      ? <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200">Part divided</Badge>
      : <Badge variant="outline" className="bg-sky-50 text-sky-800 border-sky-200">Not divided</Badge>
}
const totalOf = (b: LivestockBatch) => b.totalCost ?? (b.costPerHead != null ? Math.round(b.costPerHead * b.quantity * 100) / 100 : 0)

type SortField = "batchCode" | "quantity" | "totalCost" | "intakeDate" | "supplier"

function ScoreCard({ label, value, description, icon: Icon, tint }: {
  label: string; value: string; description: string; icon: typeof Package; tint: "amber" | "sky" | "emerald" | "blue"
}) {
  const t = {
    amber: { chip: "bg-amber-100 text-amber-700", value: "text-amber-700", card: "bg-amber-50 border-amber-200 sm:bg-white sm:border-slate-200" },
    sky: { chip: "bg-sky-100 text-sky-700", value: "text-sky-700", card: "bg-sky-50 border-sky-200 sm:bg-white sm:border-slate-200" },
    emerald: { chip: "bg-emerald-100 text-emerald-700", value: "text-emerald-600", card: "bg-emerald-50 border-emerald-200 sm:bg-white sm:border-slate-200" },
    blue: { chip: "bg-blue-100 text-blue-700", value: "text-blue-700", card: "bg-blue-50 border-blue-200 sm:bg-white sm:border-slate-200" },
  }[tint]
  return (
    <div className={cn("p-4 rounded-xl border shadow-sm", t.card)}>
      <div className="flex items-center gap-2">
        <div className={cn("rounded-lg p-1.5 shrink-0", t.chip)}><Icon className="w-4 h-4" /></div>
        <div className="text-sm font-semibold text-slate-900 leading-snug min-w-0">{label}</div>
      </div>
      <div className={cn("mt-2 text-2xl font-bold tabular-nums", t.value)}>{value}</div>
      <p className="mt-1 text-xs text-slate-500">{description}</p>
    </div>
  )
}

export default function LivestockBatchesPage() {
  const { toast } = useToast()
  const router = useRouter()
  const { kept, byCode, loaded } = useLivestockSpecies()
  const [batches, setBatches] = useState<LivestockBatch[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ id?: number; input: BatchInput } | null>(null)
  const [saving, setSaving] = useState(false)
  const [dividing, setDividing] = useState<LivestockBatch | null>(null)
  const [deleting, setDeleting] = useState<LivestockBatch | null>(null)
  const [buying, setBuying] = useState(false)
  const isMobile = useIsMobile()
  const [tableOnPhone, setTableOnPhone] = useState(false)
  const [suppliers, setSuppliers] = useState<Map<number, string>>(new Map())
  const [search, setSearch] = useState("")
  const [species, setSpecies] = useState(ALL)
  const [stage, setStage] = useState<Stage | typeof ALL>(ALL)
  const [source, setSource] = useState<IntakeSource | typeof ALL>(ALL)
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [sortField, setSortField] = useState<SortField | null>(null)
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc")

  useEffect(() => {
    const { userId, farmId } = getUserContext()
    getSuppliers(userId, farmId).then((r) => setSuppliers(new Map((r.data ?? []).map((x) => [x.supplierId, x.name])))).catch(() => {})
  }, [])
  const supplierName = useCallback((b: LivestockBatch) => (b.supplierId ? suppliers.get(b.supplierId) ?? "—" : "—"), [suppliers])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (batches ?? []).filter((b) => {
      if (q && !`${b.batchCode} ${b.breed ?? ""} ${supplierName(b)} ${b.groups.map((g) => g.name).join(" ")}`.toLowerCase().includes(q)) return false
      if (species !== ALL && b.speciesCode !== species) return false
      if (stage !== ALL && stageOf(b) !== stage) return false
      if (source !== ALL && b.source !== source) return false
      if (dateFrom && b.intakeDate.slice(0, 10) < dateFrom) return false
      if (dateTo && b.intakeDate.slice(0, 10) > dateTo) return false
      return true
    })
    if (!sortField) return list
    const dir = sortDir === "asc" ? 1 : -1
    const key = (b: LivestockBatch): string | number =>
      sortField === "totalCost" ? totalOf(b) : sortField === "supplier" ? supplierName(b) : sortField === "quantity" ? b.quantity : b[sortField]
    return [...list].sort((a, b) => {
      const x = key(a), y = key(b)
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * dir
    })
  }, [batches, search, species, stage, source, dateFrom, dateTo, sortField, sortDir, supplierName])
  const pg = usePagination(shown, 10)
  const filtering = !!search || species !== ALL || stage !== ALL || source !== ALL || !!dateFrom || !!dateTo
  const clear = () => { setSearch(""); setSpecies(ALL); setStage(ALL); setSource(ALL); setDateFrom(""); setDateTo("") }
  const totals = useMemo(() => ({
    cost: shown.reduce((s, b) => s + totalOf(b), 0),
    animals: shown.reduce((s, b) => s + b.quantity, 0),
    inGroups: shown.reduce((s, b) => s + b.allocated, 0),
    notInGroup: shown.reduce((s, b) => s + b.unallocated, 0),
  }), [shown])

  const sortBy = (f: SortField) => {
    if (sortField === f) setSortDir((d) => (d === "asc" ? "desc" : "asc"))
    else { setSortField(f); setSortDir("asc") }
  }
  const SortHead = ({ field, children, className }: { field: SortField; children: React.ReactNode; className?: string }) => (
    <TableHead className={cn("font-semibold text-slate-900 cursor-pointer hover:bg-slate-100", className)} onClick={() => sortBy(field)}>
      <div className="flex items-center gap-2">
        {children}
        {sortField === field ? (sortDir === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />) : <ArrowUpDown className="h-4 w-4 text-slate-400" />}
      </div>
    </TableHead>
  )
  const startEdit = (b: LivestockBatch) => setEditing({ id: b.batchId, input: {
    batchCode: b.batchCode, speciesCode: b.speciesCode, breed: b.breed, quantity: b.quantity, intakeDate: b.intakeDate,
    source: b.source, supplierId: b.supplierId, costPerHead: b.costPerHead, totalCost: b.totalCost,
    ageAtIntake: b.ageAtIntake, notes: b.notes } })
  const rowActions = (b: LivestockBatch, wide = false) => wide ? (
    <>
      {b.unallocated > 0 && <Button variant="outline" size="sm" className="flex-1 h-10" onClick={() => setDividing(b)}><Split className="h-4 w-4 mr-2" />Divide</Button>}
      <Button variant="outline" size="sm" className="flex-1 h-10" onClick={() => startEdit(b)}><Pencil className="h-4 w-4 mr-2" />Edit</Button>
      <Button variant="outline" size="sm" className="flex-1 h-10 text-red-600 border-red-200 hover:bg-red-50" onClick={() => setDeleting(b)}><Trash2 className="h-4 w-4 mr-2" />Delete</Button>
    </>
  ) : (
    <div className="flex items-center justify-center gap-1">
      <ViewImpactButton type="batch" id={b.batchId} />
      {b.unallocated > 0 ? (
        <Button variant="ghost" size="icon" className="h-8 w-8 text-indigo-600 hover:bg-indigo-50" title="Divide into groups" onClick={() => setDividing(b)}>
          <Split className="w-4 h-4" />
        </Button>
      ) : <span className="inline-block h-8 w-8" aria-hidden />}
      <Button variant="ghost" size="icon" className="h-8 w-8 hover:bg-blue-50 hover:text-blue-600" title="Edit" aria-label={`Edit ${b.batchCode}`} onClick={() => startEdit(b)}>
        <Pencil className="w-4 h-4" />
      </Button>
      <Button variant="ghost" size="icon" className="h-8 w-8 text-red-600 hover:text-red-700 hover:bg-red-50" title="Delete" aria-label={`Delete ${b.batchCode}`} onClick={() => setDeleting(b)}>
        <Trash2 className="w-4 h-4" />
      </Button>
    </div>
  )

  // After buying, the new batch opens straight into Divide, like Record intake.
  const bought = async () => {
    const before = new Set((batches ?? []).map((b) => b.batchId))
    try {
      const all = await listBatches()
      setBatches(all)
      const fresh = all.filter((b) => !before.has(b.batchId) && b.unallocated > 0)
      if (fresh.length === 1) setDividing(fresh[0])
    } catch (e: any) { setError(e?.message ?? String(e)) }
  }

  const load = useCallback(async () => {
    setError(null)
    try { setBatches(await listBatches()) } catch (e: any) { setError(e?.message ?? String(e)) }
  }, [])
  useEffect(() => { load() }, [load])

  const blank = (): BatchInput => ({
    batchCode: null, speciesCode: kept[0]?.speciesCode ?? "", breed: null, quantity: 0, intakeDate: todayIso(),
    source: "Purchased", supplierId: null, costPerHead: null, totalCost: null, ageAtIntake: null, notes: null,
  })
  const set = <K extends keyof BatchInput>(k: K, v: BatchInput[K]) =>
    setEditing((e) => (e ? { ...e, input: { ...e.input, [k]: v } } : e))

  const save = async () => {
    if (!editing) return
    setSaving(true)
    try {
      const { batchId } = await saveBatch(editing.input, editing.id)
      toast({ title: editing.id ? "Batch updated" : "Batch recorded" })
      const wasNew = !editing.id
      setEditing(null)
      await load()
      if (wasNew) {
        const fresh = (await listBatches()).find((b) => b.batchId === batchId)
        if (fresh) setDividing(fresh)
      }
    } catch (e: any) {
      toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <LivestockPage
      title="Intake batches"
      description="Animals bought or brought in together, then divided into groups."
      icon={Package}
      actions={
        <>
          <Button variant="outline" disabled={loaded && kept.length === 0} onClick={() => setBuying(true)}><ShoppingCart className="h-4 w-4 mr-1" />Buy animals</Button>
          <Button className={AMBER_BUTTON} disabled={loaded && kept.length === 0} onClick={() => setEditing({ input: blank() })}>
            <Plus className="h-4 w-4 mr-1" /> Record intake
          </Button>
        </>
      }
    >
      {batches && batches.length > 0 && (
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          <ScoreCard label="Total cost" value={fmtMoney(totals.cost)} description="What every batch shown cost." icon={DollarSign} tint="emerald" />
          <ScoreCard label="Animals brought in" value={fmtNum(totals.animals)} description={`Across ${fmtNum(shown.length)} batch${shown.length === 1 ? "" : "es"}.`} icon={PawPrint} tint="amber" />
          <ScoreCard label="In groups" value={fmtNum(totals.inGroups)} description="Divided into groups." icon={Layers} tint="blue" />
          <ScoreCard label="Not in a group yet" value={fmtNum(totals.notInGroup)} description="Still to divide into groups." icon={Split} tint="sky" />
        </div>
      )}

      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative">
          <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-slate-400" />
          <Input className="pl-8 w-56 bg-white" placeholder="Search batches..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={species} onValueChange={setSpecies}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All animals</SelectItem>
            {kept.map((x) => <SelectItem key={x.speciesCode} value={x.speciesCode}>{x.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={stage} onValueChange={(v) => setStage(v as Stage | typeof ALL)}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            <SelectItem value="notDivided">Not divided</SelectItem>
            <SelectItem value="part">Part divided</SelectItem>
            <SelectItem value="divided">In groups</SelectItem>
          </SelectContent>
        </Select>
        <Select value={source} onValueChange={(v) => setSource(v as IntakeSource | typeof ALL)}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any source</SelectItem>
            {(Object.keys(SOURCE_LABEL) as IntakeSource[]).map((k) => <SelectItem key={k} value={k}>{SOURCE_LABEL[k]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input type="date" title="From date" className="w-[140px] bg-white" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        <Input type="date" title="To date" className="w-[140px] bg-white" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        <div className="ml-auto flex items-center gap-3">
          {batches && <span className="text-sm text-slate-500">{shown.length} batch{shown.length === 1 ? "" : "es"}</span>}
          {filtering && <Button variant="outline" size="sm" onClick={clear}><RefreshCw className="h-4 w-4 mr-2" />Reset</Button>}
        </div>
      </div>

      {error ? <LoadError message={error} onRetry={load} /> : !batches ? <Loading label="Loading batches..." /> : shown.length === 0 ? (
        <Card className="border-dashed border-slate-200 bg-white">
          <CardContent className="p-12 text-center">
            <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-2xl bg-amber-50 text-amber-700"><Package className="h-8 w-8" /></div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">{filtering ? "No batch matches" : "No intake batches yet"}</h3>
            <p className="text-slate-600 mb-6">
              {filtering ? "Try other filters, or reset them." : "When you buy or bring in animals, record them here, then divide them into groups."}
              {!filtering && loaded && kept.length === 0 && <> First <Link className="underline" href="/livestock-animals-kept">choose the animals you keep</Link>.</>}
            </p>
            {!filtering && kept.length > 0 && (
              <div className="flex flex-col sm:flex-row gap-2 justify-center">
                <Button variant="outline" onClick={() => setBuying(true)}><ShoppingCart className="h-4 w-4 mr-1" />Buy animals</Button>
                <Button className={AMBER_BUTTON} onClick={() => setEditing({ input: blank() })}><Plus className="h-4 w-4 mr-1" />Record intake</Button>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card className="bg-white overflow-hidden gap-0 py-0">
          <CardContent className="p-0">
            {isMobile && !tableOnPhone ? (
              <div className="space-y-3 p-3">
                {pg.pageItems.map((b, idx) => (
                  <Collapsible key={b.batchId} defaultOpen className={cn("group overflow-hidden rounded-xl border shadow-sm",
                    idx % 2 === 0 ? "bg-amber-50 border-amber-200" : "bg-white border-slate-200")}>
                    <div className="p-4">
                      <CollapsibleTrigger asChild>
                        <div className="flex items-start justify-between gap-3 cursor-pointer">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-700"><Package className="h-4 w-4" /></span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="truncate font-semibold text-slate-900">{b.batchCode}</span>
                                <StageBadge b={b} />
                              </div>
                              <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                                <span className="text-lg font-bold tabular-nums text-amber-800">{fmtNum(b.quantity)}</span>
                                <span className="text-xs text-slate-500">{b.speciesName.toLowerCase()}</span>
                                <span className="text-slate-300">•</span>
                                <span className="text-sm text-slate-600">{fmtDate(b.intakeDate)}</span>
                              </div>
                            </div>
                          </div>
                          <ChevronDown className="h-5 w-5 text-slate-400 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
                        </div>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-sm">
                          <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-violet-200 bg-violet-50"><span className="text-violet-700">Breed</span> <span className="truncate font-medium text-slate-900">{b.breed || "—"}</span></div>
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-emerald-200 bg-emerald-50"><span className="text-emerald-700">Total</span> <span className="truncate font-medium text-slate-900">{fmtMoney(totalOf(b))}</span></div>
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-blue-200 bg-blue-50"><span className="text-blue-700">In groups</span> <span className="truncate font-medium text-slate-900">{fmtNum(b.allocated)}</span></div>
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-sky-200 bg-sky-50"><span className="text-sky-700">Supplier</span> <span className="truncate font-medium text-slate-900">{supplierName(b)}</span></div>
                          </div>
                          <div className="flex gap-2 pt-2">{rowActions(b, true)}</div>
                        </div>
                      </CollapsibleContent>
                    </div>
                  </Collapsible>
                ))}
                <Button variant="ghost" size="sm" className="w-full text-slate-600" onClick={() => setTableOnPhone(true)}>
                  View table format <ChevronDown className="h-4 w-4 ml-1" />
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                {isMobile && (
                  <div className="px-4 py-2 border-b bg-slate-50 flex items-center justify-between">
                    <span className="text-xs text-slate-600">Table • Scroll → for more</span>
                    <Button variant="ghost" size="sm" onClick={() => setTableOnPhone(false)}>Cards</Button>
                  </div>
                )}
                <Table className="w-full min-w-[1100px]">
                  <TableHeader>
                    <TableRow className="border-b bg-slate-50">
                      <SortHead field="batchCode" className="min-w-[120px]">Batch</SortHead>
                      <TableHead className="font-semibold text-slate-900">Animal</TableHead>
                      <SortHead field="quantity" className="min-w-[170px]">Number of animals</SortHead>
                      <TableHead className="font-semibold text-slate-900">Breed</TableHead>
                      <TableHead className="font-semibold text-slate-900 text-right">Cost each</TableHead>
                      <SortHead field="totalCost">Total cost</SortHead>
                      <SortHead field="supplier">Supplier</SortHead>
                      <TableHead className="font-semibold text-slate-900">Came from</TableHead>
                      <TableHead className="font-semibold text-slate-900">Status</TableHead>
                      <SortHead field="intakeDate">Came in</SortHead>
                      <TableHead className="font-semibold text-slate-900">Groups</TableHead>
                      <TableHead className="font-semibold text-slate-900 text-center min-w-[100px]">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pg.pageItems.map((b) => (
                      <TableRow key={b.batchId} className="hover:bg-slate-50 transition-colors">
                        <TableCell className="font-medium text-slate-900">{b.batchCode}</TableCell>
                        <TableCell className="text-slate-600">{b.speciesName}</TableCell>
                        <TableCell className="text-slate-600">
                          <div className="flex items-center gap-2"><Users className="w-4 h-4 text-slate-400" /><span className="font-medium text-slate-900">{fmtNum(b.quantity)} animals</span></div>
                          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                            {fmtNum(b.allocated)} in groups
                            {b.unallocated > 0 && <span className="text-amber-600"> · {fmtNum(b.unallocated)} not in a group</span>}
                          </div>
                        </TableCell>
                        <TableCell className="text-slate-600 max-w-[180px]">
                          <div className="flex items-center gap-2 min-w-0"><PawPrint className="w-4 h-4 shrink-0 text-slate-400" /><span className="truncate" title={b.breed ?? ""}>{b.breed || "—"}</span></div>
                        </TableCell>
                        <TableCell className="text-right text-slate-600 tabular-nums">{b.costPerHead != null ? fmtMoney(b.costPerHead) : "—"}</TableCell>
                        <TableCell className="text-slate-700 font-medium tabular-nums">{fmtMoney(totalOf(b))}</TableCell>
                        <TableCell className="text-slate-600">
                          <div className="flex items-center gap-2"><Truck className="w-4 h-4 text-slate-400" /><span>{supplierName(b)}</span></div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={b.source === "Purchased" ? "border-blue-200 bg-blue-50 text-blue-800" : "border-purple-200 bg-purple-50 text-purple-800"}>{SOURCE_LABEL[b.source]}</Badge>
                        </TableCell>
                        <TableCell><StageBadge b={b} /></TableCell>
                        <TableCell className="text-slate-600 whitespace-nowrap">
                          <div className="flex items-center gap-2"><Calendar className="w-4 h-4 text-slate-400" /><span>{fmtDate(b.intakeDate)}</span></div>
                        </TableCell>
                        {/* Two names at most, so a batch split into many groups
                            does not run over the Actions column. */}
                        <TableCell className="text-sm min-w-[160px] max-w-[220px] whitespace-normal">
                          {b.groups.length === 0 ? <span className="text-slate-400">—</span> : (
                            <div className="flex flex-col gap-0.5 min-w-0">
                              {b.groups.slice(0, 2).map((g) => (
                                <Link key={g.groupId} className="truncate text-amber-800 hover:underline" title={g.name} href={`/livestock-groups/${g.groupId}`}>{g.name}</Link>
                              ))}
                              {b.groups.length > 2 && (
                                <span className="text-xs text-slate-500 cursor-help" title={b.groups.map((g) => g.name).join(", ")}>+{b.groups.length - 2} more</span>
                              )}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-center whitespace-nowrap bg-white">{rowActions(b)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            <DataPagination {...pg.paginationProps} variant="records" />
          </CardContent>
        </Card>
      )}

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{editing?.id ? "Edit intake batch" : "Record an intake"}</DialogTitle></DialogHeader>
          {editing && (
            <div className="space-y-3 max-h-[70vh] overflow-y-auto pr-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Animal</Label>
                  <Select value={editing.input.speciesCode} onValueChange={(v) => setEditing((s) => s && ({ ...s, input: { ...s.input, speciesCode: v, breed: null } }))}>
                    <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                    <SelectContent>{kept.map((s) => <SelectItem key={s.speciesCode} value={s.speciesCode}>{s.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="b-code">Batch code</Label>
                  <Input id="b-code" value={editing.input.batchCode ?? ""} placeholder="Made for you"
                    onChange={(e) => set("batchCode", e.target.value || null)} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="b-qty">How many animals</Label>
                  <Input id="b-qty" type="number" min={1} inputMode="numeric" value={editing.input.quantity || ""}
                    onChange={(e) => set("quantity", Number(e.target.value))} />
                </div>
                <div>
                  <Label htmlFor="b-date">Date they came in</Label>
                  <Input id="b-date" type="date" max={todayIso()} value={editing.input.intakeDate} onChange={(e) => set("intakeDate", e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Came from</Label>
                  <Select value={editing.input.source} onValueChange={(v) => set("source", v as IntakeSource)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Purchased">Bought</SelectItem>
                      <SelectItem value="Gift">Gift</SelectItem>
                      <SelectItem value="Transfer">Another farm of ours</SelectItem>
                      <SelectItem value="Other">Other</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="b-age">Age when they came</Label>
                  <AgeTextInput key={editing.id ?? "new"} id="b-age" value={editing.input.ageAtIntake} onChange={(v) => set("ageAtIntake", v)} />
                </div>
              </div>
              {editing.input.source === "Purchased" && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="b-cph">Cost per animal</Label>
                    <Input id="b-cph" type="number" min={0} step="0.01" value={editing.input.costPerHead ?? ""}
                      onChange={(e) => setEditing((s) => s && ({ ...s, input: { ...s.input,
                        costPerHead: e.target.value === "" ? null : Number(e.target.value), totalCost: null } }))} />
                  </div>
                  <div>
                    <Label htmlFor="b-total">Total cost</Label>
                    <Input id="b-total" type="number" min={0} step="0.01"
                      value={editing.input.totalCost ?? (editing.input.costPerHead != null && editing.input.quantity
                        ? Math.round(editing.input.costPerHead * editing.input.quantity * 100) / 100 : "")}
                      onChange={(e) => setEditing((s) => s && ({ ...s, input: { ...s.input,
                        totalCost: e.target.value === "" ? null : Number(e.target.value), costPerHead: null } }))} />
                  </div>
                </div>
              )}
              <div>
                <Label htmlFor="b-breed">Breed</Label>
                <BreedMultiSelect id="b-breed" speciesCode={editing.input.speciesCode} value={editing.input.breed} onChange={(v) => set("breed", v)} />
              </div>
              <div>
                <Label htmlFor="b-notes">Notes</Label>
                <Textarea id="b-notes" rows={2} value={editing.input.notes ?? ""} onChange={(e) => set("notes", e.target.value || null)} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button className={AMBER_BUTTON} disabled={saving || !editing?.input.speciesCode || !(editing?.input.quantity > 0)} onClick={save}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {dividing && (
        <DivideDialog batch={dividing} groupTerm={byCode.get(dividing.speciesCode)?.groupTerm ?? "Group"}
          penTerm={byCode.get(dividing.speciesCode)?.penTerm ?? "Pen"}
          onClose={() => setDividing(null)}
          onDone={(ids) => { setDividing(null); load(); if (ids.length === 1) router.push(`/livestock-groups/${ids[0]}`) }} />
      )}

      <AnimalPurchaseDialog open={buying} onOpenChange={setBuying} onSaved={bought} />

      <ConfirmDeleteDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete intake batch?"
        itemLabel={deleting?.batchCode}
        onConfirm={() => deleteBatch(deleting!.batchId)}
        onSuccess={() => { setDeleting(null); load() }}
      />
    </LivestockPage>
  )
}

function DivideDialog({ batch, groupTerm, penTerm, onClose, onDone }: {
  batch: LivestockBatch
  groupTerm: string
  penTerm: string
  onClose: () => void
  onDone: (groupIds: number[]) => void
}) {
  const { toast } = useToast()
  const [pens, setPens] = useState<LivestockPen[]>([])
  const [startDate, setStartDate] = useState(batch.intakeDate)
  const [rows, setRows] = useState<DivideGroupInput[]>([
    { name: `${batch.batchCode} ${groupTerm} 1`, penId: null, quantity: batch.unallocated, purpose: "Meat", notes: null },
  ])
  const [saving, setSaving] = useState(false)
  const [addingPens, setAddingPens] = useState(false)
  const { isAdmin } = usePermissions()

  const loadPens = useCallback(async () => {
    try {
      const p = await listPens()
      setPens(p.filter((x) => x.isActive && (!x.speciesCode || x.speciesCode === batch.speciesCode)))
    } catch { setPens([]) }
  }, [batch.speciesCode])
  useEffect(() => { loadPens() }, [loadPens])

  // New pens fill the groups that have no pen yet, in order; any pens left
  // over each get a new group, so "add 4 hutches" gives 4 groups to fill.
  const pensCreated = async (penIds: number[]) => {
    setAddingPens(false)
    await loadPens()
    setRows((rs) => {
      const queue = [...penIds]
      const next = rs.map((r) => (r.penId == null && queue.length ? { ...r, penId: queue.shift()! } : r))
      for (const penId of queue) {
        next.push({ name: `${batch.batchCode} ${groupTerm} ${next.length + 1}`, penId, quantity: 0, purpose: "Meat", notes: null })
      }
      return next
    })
  }

  const total = rows.reduce((s, r) => s + (Number(r.quantity) || 0), 0)
  const left = batch.unallocated - total
  const setRow = (i: number, patch: Partial<DivideGroupInput>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  const save = async () => {
    setSaving(true)
    try {
      const ids = await divideBatch(batch.batchId, startDate, rows)
      toast({ title: `${ids.length} group(s) created` })
      onDone(ids)
    } catch (e: any) {
      toast({ title: "Not divided", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>Divide {batch.batchCode} into groups</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-stone-600">{batch.unallocated} of {batch.quantity} {batch.speciesName.toLowerCase()} are not in a group yet.</p>
          {batch.ageAtIntake && (
            <p className="text-xs text-stone-500">They were {batch.ageAtIntake} old when they came in on {fmtDate(batch.intakeDate)}; the groups&apos; age carries on from that.</p>
          )}
          <div className="w-48">
            <Label htmlFor="d-date">Groups start on</Label>
            <Input id="d-date" type="date" min={batch.intakeDate} max={todayIso()} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_7rem_10rem_auto] gap-2 items-end">
                <div>
                  {i === 0 && <Label>Name</Label>}
                  <Input value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} />
                </div>
                <div>
                  {i === 0 && <Label>Animals</Label>}
                  <Input type="number" min={1} inputMode="numeric" value={r.quantity || ""} onChange={(e) => setRow(i, { quantity: Number(e.target.value) })} />
                </div>
                <div>
                  {i === 0 && <Label>Pen</Label>}
                  <Select value={r.penId ? String(r.penId) : NONE} onValueChange={(v) => setRow(i, { penId: v === NONE ? null : Number(v) })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>No pen</SelectItem>
                      {pens.map((p) => <SelectItem key={p.penId} value={String(p.penId)}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <Button variant="ghost" size="icon" aria-label="Remove row" disabled={rows.length === 1}
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 flex-wrap w-full">
            <Button variant="outline" size="sm" onClick={() => setRows((rs) => [...rs, {
              name: `${batch.batchCode} ${groupTerm} ${rs.length + 1}`, penId: null, quantity: Math.max(left, 0), purpose: "Meat", notes: null }])}>
              <Plus className="h-4 w-4 mr-1" /> Add a group
            </Button>
            {isAdmin && (
              <Button variant="outline" size="sm" onClick={() => setAddingPens(true)}>
                <Warehouse className="h-4 w-4 mr-1" /> Quickly add {penTerm.toLowerCase()}s
              </Button>
            )}
            <span className={`ml-auto text-sm ${left < 0 ? "text-rose-700 font-medium" : "text-stone-600"}`}>
              {left < 0 ? `${-left} more than the batch has` : `${left} left over`}
            </span>
            </div>
          </div>
          {pens.length === 0 && (
            <p className="text-xs text-stone-500">No {penTerm.toLowerCase()}s for {batch.speciesName.toLowerCase()} yet.{isAdmin ? ` Use "Quickly add ${penTerm.toLowerCase()}s" to make some now.` : " Ask the owner to add them on Setup → Pens."}</p>
          )}
        </div>
        {addingPens && (
          <QuickPensDialog speciesCode={batch.speciesCode} speciesName={batch.speciesName} penTerm={penTerm}
            existing={pens} onClose={() => setAddingPens(false)} onCreated={pensCreated} />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button className={AMBER_BUTTON} disabled={saving || left < 0 || total === 0 || rows.some((r) => !r.name.trim() || !(r.quantity > 0))} onClick={save}>
            {saving ? "Saving…" : "Create groups"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
