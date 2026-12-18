"use client"

// Livestock Capital Investments / Assets -- poultry's register
// (app/poultry-assets): numbered investments with category, location and
// serial number, what they cost (plus added costs), depreciation so far and
// book value; each row expands into the shared AssetDetailsPanel (overview,
// cost history, depreciation history). New / Edit / Add cost / Correct
// original cost / Sold or scrapped / Reverse. Bought on credit: the part not
// paid becomes a supplier debt. Migration 582.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { Building2, ChevronDown, ChevronRight, Loader2, Plus, Search, Trash2, Undo2 } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { AssetDetailsPanel, type AssetDetailsNotes, type AssetDetailsView } from "@/components/capital-assets/asset-details-panel"
import { CorrectOriginalCostDialog } from "@/components/capital-assets/correct-original-cost-dialog"
import { CostDetailDialog } from "@/components/capital-assets/cost-detail-dialog"
import { SupplierSelect } from "@/components/livestock/supplier-select"
import { usePermissions } from "@/hooks/use-permissions"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import {
  addAssetCost, correctAssetCost, createAssetFull, disposeAsset, getAsset, listAssetCategories, listAssetRegister, listCashAccounts,
  reverseAsset, reverseAssetCost, updateAsset,
  type AssetCostLine, type AssetFull, type CashAccount,
} from "@/lib/api/livestock"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const STATUS_LABEL: Record<AssetFull["status"], string> = { Active: "In service", Disposed: "Sold / scrapped", FullyDepreciated: "Fully depreciated", Reversed: "Reversed" }
const STATUS_CLS: Record<AssetFull["status"], string> = {
  Active: "bg-emerald-100 text-emerald-700", Disposed: "bg-stone-100 text-stone-600", FullyDepreciated: "bg-blue-100 text-blue-700", Reversed: "bg-amber-100 text-amber-800 line-through",
}
const NOTES: AssetDetailsNotes = {
  acquisitionCostTooltip: "What the investment cost when it was bought (or the corrected figure).",
  additionalCostTooltip: "Costs added later that are part of the investment: delivery, installation, an upgrade.",
  totalCapitalizedCostTooltip: "Original cost plus added costs: what is spread over its useful life.",
  bookValueTooltip: "Total cost less depreciation so far: what it is still worth on the books.",
  depreciationNonCashNote: "Depreciation moves no money. It spreads the cost over the months the investment is used, on Profit & Loss.",
  depreciationConventionNote: "Straight line by day from the in-service date (or purchase date), worked out each month — nothing to post by hand.",
  costLockedByDepreciationNote: "Correcting the cost changes the depreciation worked out for every month, including past ones.",
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <Card><CardContent className="p-4"><p className="text-xs font-medium uppercase tracking-wider text-slate-500 truncate">{label}</p><div className="text-lg sm:text-xl font-bold mt-1 text-slate-900 truncate">{value}</div>{hint && <p className="text-xs text-slate-500">{hint}</p>}</CardContent></Card>
}

function toView(a: AssetFull): AssetDetailsView {
  return {
    id: a.assetId, assetNumber: a.assetNumber, assetName: a.name, categoryName: a.category, description: a.description,
    location: a.location, serialNumber: a.serialNumber, notes: a.notes, supplierName: a.supplierName,
    status: a.status, statusLabel: STATUS_LABEL[a.status], acquisitionDate: a.acquiredDate, inServiceDate: a.inServiceDate,
    acquisitionCost: a.cost, additionalCost: a.addedCost, totalCapitalizedCost: a.totalCost, residualValue: a.salvageValue,
    depreciableAmount: Math.max(a.totalCost - a.salvageValue, 0), usefulLifeMonths: a.usefulMonths, monthlyDepreciation: a.monthlyDepreciation,
    accumulatedDepreciation: a.depreciationToDate, currentBookValue: a.bookValue,
    remainingDepreciable: Math.max(a.bookValue - a.salvageValue, 0), isFullyDepreciated: a.status === "FullyDepreciated",
    depreciationEntries: a.depreciation?.length ?? 0, createdBy: a.createdBy, createdAt: a.createdAt,
    costs: (a.costs ?? []).map((c) => ({ ...c, sourceType: "Added cost" })),
    depreciation: (a.depreciation ?? []).map((d) => ({ ...d, depreciationDate: d.periodEnd })),
  }
}

export default function LivestockAssetsPage() {
  const fmt = useFmt()
  const logout = useLogout()
  const { toast } = useToast()
  const { can } = usePermissions()
  const [rows, setRows] = useState<AssetFull[] | null>(null)
  const [details, setDetails] = useState<Record<number, AssetFull>>({})
  const [open, setOpen] = useState<number | null>(null)
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [categories, setCategories] = useState<string[]>([])
  const [status, setStatus] = useState("live")
  const [category, setCategory] = useState("all")
  const [search, setSearch] = useState("")
  const [editing, setEditing] = useState<AssetFull | "new" | null>(null)
  const [costFor, setCostFor] = useState<AssetFull | null>(null)
  const [correcting, setCorrecting] = useState<AssetFull | null>(null)
  const [disposing, setDisposing] = useState<AssetFull | null>(null)
  const [reversing, setReversing] = useState<AssetFull | null>(null)
  const [viewCost, setViewCost] = useState<{ asset: AssetFull; row: AssetCostLine } | null>(null)
  const [reversingCost, setReversingCost] = useState<AssetCostLine | null>(null)
  const canCreate = can("livestock.assets.create")

  const load = useCallback(async () => {
    try { setRows(await listAssetRegister()) } catch (e: any) { toast({ title: "Could not load", description: e?.message ?? String(e), variant: "destructive" }); setRows([]) }
  }, [toast])
  const loadDetail = useCallback(async (id: number) => {
    try { const a = await getAsset(id); setDetails((d) => ({ ...d, [id]: a })) } catch { /* the panel shows its own retry */ }
  }, [])
  const reloadAll = useCallback(async () => { await load(); if (open) await loadDetail(open) }, [load, loadDetail, open])
  useEffect(() => { load(); listCashAccounts().then(setAccounts).catch(() => {}); listAssetCategories().then(setCategories).catch(() => {}) }, [load])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (rows ?? []).filter((a) => (status === "all" || (status === "live" ? a.status === "Active" || a.status === "FullyDepreciated" : a.status === status))
      && (category === "all" || a.category === category)
      && (!q || [a.name, a.assetNumber, a.location ?? "", a.serialNumber ?? ""].some((x) => x.toLowerCase().includes(q))))
  }, [rows, status, category, search])
  const live = (rows ?? []).filter((a) => a.status === "Active" || a.status === "FullyDepreciated")
  const monthStart = todayIso().slice(0, 8) + "01"

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <div className="flex items-end justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><Building2 className="h-6 w-6 text-amber-700" /> Capital Investments/Assets</h1>
              <p className="text-sm text-slate-500 max-w-2xl">Buildings, equipment, vehicles and land. Buying one is <strong>not</strong> an expense: its cost is spread over its useful life as depreciation.</p>
            </div>
            {canCreate && <Button className="h-11 sm:h-10 bg-amber-700 hover:bg-amber-800" onClick={() => setEditing("new")}><Plus className="h-4 w-4 mr-1" /> New capital investment</Button>}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Stat label="Total capitalised cost" value={fmt(live.reduce((t, a) => t + a.totalCost, 0))} />
            <Stat label="Depreciation so far" value={fmt(live.reduce((t, a) => t + a.depreciationToDate, 0))} />
            <Stat label="Book value" value={fmt(live.reduce((t, a) => t + a.bookValue, 0))} />
            <Stat label="Added this month" value={fmt(live.filter((a) => a.acquiredDate >= monthStart).reduce((t, a) => t + a.totalCost, 0))} />
            <Stat label="Active investments" value={String(live.length)} />
          </div>
          <Card><CardContent className="p-3 flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input className="pl-10" placeholder="Search name, number, location, serial…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Select value={status} onValueChange={setStatus}><SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="live">In service</SelectItem><SelectItem value="Disposed">Sold / scrapped</SelectItem><SelectItem value="Reversed">Reversed</SelectItem><SelectItem value="all">All</SelectItem></SelectContent></Select>
            <Select value={category} onValueChange={setCategory}><SelectTrigger className="w-[170px]"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All categories</SelectItem>{categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select>
          </CardContent></Card>
          <Card><CardContent className="p-0 overflow-x-auto">
            {!rows ? <p className="p-6 text-sm text-slate-500">Loading…</p> : shown.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">No capital investments.</p> : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead className="w-8" /><TableHead>Investment #</TableHead><TableHead>Investment</TableHead><TableHead>Category</TableHead><TableHead>Acquired</TableHead>
                  <TableHead className="text-right">Capitalised cost</TableHead><TableHead className="text-right">Depreciation</TableHead><TableHead className="text-right">Book value</TableHead>
                  <TableHead>Useful life</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {shown.map((a) => (
                    <Fragment key={a.assetId}>
                      <TableRow>
                        <TableCell><Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => { const n = open === a.assetId ? null : a.assetId; setOpen(n); if (n) loadDetail(n) }}>
                          {open === a.assetId ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</Button></TableCell>
                        <TableCell className="font-medium">{a.assetNumber}</TableCell>
                        <TableCell>{a.name}{a.location && <div className="text-xs text-slate-500">{a.location}</div>}{a.owedToSupplier > 0 && <div className="text-xs text-rose-700">Owed {fmt(a.owedToSupplier)} to {a.supplierName}</div>}</TableCell>
                        <TableCell>{a.category}</TableCell>
                        <TableCell className="whitespace-nowrap">{formatDateShort(a.acquiredDate)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(a.totalCost)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(a.depreciationToDate)}</TableCell>
                        <TableCell className="text-right tabular-nums font-semibold">{fmt(a.bookValue)}</TableCell>
                        <TableCell>{a.usefulMonths ? `${a.usefulMonths} months` : "Not depreciated"}</TableCell>
                        <TableCell><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", STATUS_CLS[a.status])}>{STATUS_LABEL[a.status]}</span></TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <ViewImpactButton type="asset" id={a.assetId} />
                          {(a.status === "Active" || a.status === "FullyDepreciated") && canCreate && <Button size="sm" variant="outline" className="mr-1" onClick={() => setDisposing(a)}>Sold / scrapped</Button>}
                          {a.status === "Disposed" && canCreate && <Button size="sm" variant="ghost" title="Undo sale" onClick={() => setReversing(a)}><Undo2 className="h-4 w-4" /></Button>}
                          {(a.status === "Active" || a.status === "FullyDepreciated") && canCreate && <Button size="sm" variant="ghost" title="Reverse" className="text-red-600" onClick={() => setReversing(a)}><Trash2 className="h-4 w-4" /></Button>}
                        </TableCell>
                      </TableRow>
                      {open === a.assetId && (
                        <TableRow className="hover:bg-transparent"><TableCell colSpan={11} className="p-0 bg-slate-50/60">
                          <AssetDetailsPanel
                            view={details[a.assetId] ? toView(details[a.assetId]) : null}
                            loading={!details[a.assetId]}
                            term="investment" notes={NOTES} fmt={fmt} expensesHref="/livestock-expenses"
                            onEdit={a.status !== "Reversed" && canCreate ? () => setEditing(details[a.assetId] ?? a) : undefined}
                            onAddCost={a.status === "Active" && canCreate ? () => setCostFor(a) : undefined}
                            onCorrectOriginalCost={a.status === "Active" && canCreate ? () => setCorrecting(details[a.assetId] ?? a) : undefined}
                            onViewCost={(row) => setViewCost({ asset: a, row: row as AssetCostLine })}
                            onReverseCost={canCreate ? (row) => setReversingCost(row as AssetCostLine) : undefined}
                            onRetry={() => loadDetail(a.assetId)}
                          />
                        </TableCell></TableRow>
                      )}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent></Card>
        </main>
      </div>

      {editing && <AssetDialog asset={editing === "new" ? null : editing} categories={categories} accounts={accounts} onClose={() => setEditing(null)} onDone={() => { setEditing(null); reloadAll() }} />}
      {costFor && <AddCostDialog asset={costFor} accounts={accounts} onClose={() => setCostFor(null)} onDone={() => { setCostFor(null); reloadAll() }} />}
      {disposing && <DisposeDialog asset={disposing} accounts={accounts} onClose={() => setDisposing(null)} onDone={() => { setDisposing(null); reloadAll() }} />}
      <CorrectOriginalCostDialog
        asset={correcting ? { id: correcting.assetId, assetName: correcting.name, assetNumber: correcting.assetNumber, acquisitionCost: correcting.cost,
          additionalCost: correcting.addedCost, totalCapitalizedCost: correcting.totalCost, residualValue: correcting.salvageValue,
          usefulLifeMonths: correcting.usefulMonths, accumulatedDepreciation: correcting.depreciationToDate, currentBookValue: correcting.bookValue,
          depreciationEntries: correcting.depreciation?.length ?? 0 } : null}
        onClose={() => setCorrecting(null)} fmt={fmt} term="investment"
        notes={{ correctOriginalCostNote: "The correction is kept with your reason. If it was paid in full, the payment moves with it; if money is still owed, the supplier debt is corrected.",
          correctionDepreciationNote: NOTES.costLockedByDepreciationNote }}
        onSubmit={async (input) => { await correctAssetCost(correcting!.assetId, input); toast({ title: "Original cost corrected" }); await reloadAll() }}
      />
      <CostDetailDialog cost={viewCost?.row ?? null} assetName={viewCost?.asset.name} onClose={() => setViewCost(null)} fmt={fmt} term="investment"
        expensesHref="/livestock-expenses" onReverse={canCreate ? (row) => { setViewCost(null); setReversingCost(row as AssetCostLine) } : undefined} />
      <PromptDialog open={!!reversingCost} onOpenChange={(o) => !o && setReversingCost(null)} title="Reverse this added cost?"
        description="The investment's cost goes down by this amount; money paid comes back and anything owed for it is cancelled." label="Why" confirmLabel="Reverse" confirmVariant="destructive"
        onSubmit={async (reason) => { await reverseAssetCost(reversingCost!.id, reason); setReversingCost(null); await reloadAll() }} />
      <PromptDialog open={!!reversing} onOpenChange={(o) => !o && setReversing(null)}
        title={reversing?.status === "Disposed" ? "Undo the sale or scrapping?" : `Reverse ${reversing?.assetNumber}?`}
        description={reversing?.status === "Disposed" ? "It goes back into service; money received for it goes back out." : "It is kept in the list, reversed: money paid comes back and anything owed for it is cancelled."}
        label="Why" confirmLabel="Reverse" confirmVariant="destructive"
        onSubmit={async (reason) => { await reverseAsset(reversing!.assetId, reason); setReversing(null); await reloadAll() }} />
    </div>
  )
}

function AccountPick({ accounts, value, onChange }: { accounts: CashAccount[]; value: number | null; onChange: (v: number) => void }) {
  const fmt = useFmt()
  return (
    <Select value={value ? String(value) : ""} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger className="bg-white"><SelectValue placeholder="Choose" /></SelectTrigger>
      <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} · {fmt(a.balance)}</SelectItem>)}</SelectContent>
    </Select>
  )
}

function AssetDialog({ asset, categories, accounts, onClose, onDone }: { asset: AssetFull | null; categories: string[]; accounts: CashAccount[]; onClose: () => void; onDone: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const editing = !!asset
  const [f, setF] = useState({
    name: asset?.name ?? "", category: asset?.category ?? "Equipment", description: asset?.description ?? "", location: asset?.location ?? "",
    serialNumber: asset?.serialNumber ?? "", acquiredDate: asset?.acquiredDate?.slice(0, 10) ?? todayIso(), inServiceDate: asset?.inServiceDate?.slice(0, 10) ?? "",
    cost: asset ? String(asset.cost) : "", salvage: asset ? String(asset.salvageValue) : "0", months: asset?.usefulMonths ? String(asset.usefulMonths) : "60", notes: asset?.notes ?? "",
  })
  const [supplierId, setSupplierId] = useState<number | null>(null)
  const [paidHow, setPaidHow] = useState<"full" | "part" | "credit" | "owned">("full")
  const [paidNow, setPaidNow] = useState("")
  const [accountId, setAccountId] = useState<number | null>(accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [saving, setSaving] = useState(false)
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  const cost = Number(f.cost) || 0
  const amountPaid = paidHow === "full" ? cost : paidHow === "part" ? Number(paidNow) || 0 : 0
  const ok = f.name.trim() && f.category && (editing || (cost >= 0 && f.cost !== "")) && (f.category === "Land" || Number(f.months) > 0)
    && (editing || ((amountPaid === 0 || !!accountId) && (paidHow === "full" || paidHow === "owned" || !!supplierId)))
  const save = async () => {
    setSaving(true)
    try {
      if (editing) {
        await updateAsset(asset!.assetId, { name: f.name.trim(), category: f.category, description: f.description.trim() || null, location: f.location.trim() || null,
          serialNumber: f.serialNumber.trim() || null, inServiceDate: f.inServiceDate || null, salvageValue: Number(f.salvage) || 0,
          usefulMonths: f.category === "Land" ? null : Number(f.months), notes: f.notes.trim() || null })
        toast({ title: "Saved" })
      } else {
        const r = await createAssetFull({ name: f.name.trim(), category: f.category, description: f.description.trim() || null, location: f.location.trim() || null,
          serialNumber: f.serialNumber.trim() || null, acquiredDate: f.acquiredDate, inServiceDate: f.inServiceDate || null, cost, salvageValue: Number(f.salvage) || 0,
          usefulMonths: f.category === "Land" ? null : Number(f.months), supplierId: paidHow === "owned" ? null : supplierId, amountPaid,
          accountId: amountPaid > 0 ? accountId : null, notes: f.notes.trim() || null })
        toast({ title: `${r.assetNumber} added`, description: r.owedToSupplier > 0 ? `${fmt(r.owedToSupplier)} is owed to the supplier (Supplier Balances).` : undefined })
      }
      onDone()
    } catch (e: any) { toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" }) }
    finally { setSaving(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={Building2} color="amber">{editing ? `Edit ${asset!.assetNumber}` : "New capital investment"}</FormDialogTitle>
          <DialogDescription>{editing ? "What it cost is changed with Correct original cost or Add cost." : "Not an expense: the cost is spread over its useful life."}</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          <FormSection title="Investment" color="amber" tinted columns={2}>
            <FormField label="Name *"><Input className="bg-white" value={f.name} onChange={(e) => set("name", e.target.value)} /></FormField>
            <FormField label="Category *">
              <Select value={f.category} onValueChange={(v) => set("category", v)}><SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
                <SelectContent>{categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select>
            </FormField>
            <FormField label="Location"><Input className="bg-white" value={f.location} onChange={(e) => set("location", e.target.value)} /></FormField>
            <FormField label="Serial number"><Input className="bg-white" value={f.serialNumber} onChange={(e) => set("serialNumber", e.target.value)} /></FormField>
            <div className="sm:col-span-2"><FormField label="Description"><Textarea rows={2} className="bg-white" value={f.description} onChange={(e) => set("description", e.target.value)} /></FormField></div>
          </FormSection>
          <FormSection title="Cost and life" color="blue" tinted columns={3}>
            {!editing && <FormField label="Bought on *"><Input type="date" className="bg-white" max={todayIso()} value={f.acquiredDate} onChange={(e) => set("acquiredDate", e.target.value)} /></FormField>}
            {!editing && <FormField label="Cost *"><Input type="number" min={0} step="0.01" className="bg-white" value={f.cost} onChange={(e) => set("cost", e.target.value)} /></FormField>}
            <FormField label="In service from"><Input type="date" className="bg-white" value={f.inServiceDate} onChange={(e) => set("inServiceDate", e.target.value)} /></FormField>
            {f.category !== "Land" && <FormField label="Useful life (months) *"><Input type="number" min={1} step={1} className="bg-white" value={f.months} onChange={(e) => set("months", e.target.value)} /></FormField>}
            <FormField label="Worth at the end"><Input type="number" min={0} step="0.01" className="bg-white" value={f.salvage} onChange={(e) => set("salvage", e.target.value)} /></FormField>
            <FormField label="Method"><Input className="bg-white" value="Straight line" disabled /></FormField>
          </FormSection>
          {!editing && (
            <FormSection title="Payment" color="emerald" tinted columns={2}>
              <FormField label="Paid">
                <Select value={paidHow} onValueChange={(v) => setPaidHow(v as typeof paidHow)}><SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="full">Paid in full</SelectItem><SelectItem value="part">Part paid, the rest owed</SelectItem>
                    <SelectItem value="credit">Bought on credit</SelectItem><SelectItem value="owned">Already owned (no payment)</SelectItem></SelectContent></Select>
              </FormField>
              {(paidHow === "part" || paidHow === "credit" || paidHow === "full") && (
                <FormField label={paidHow === "full" ? "Supplier" : "Supplier (owed the rest) *"}><SupplierSelect value={supplierId} onChange={setSupplierId} allowNone={paidHow === "full"} /></FormField>
              )}
              {paidHow === "part" && <FormField label="Paid now *"><Input type="number" min={0} step="0.01" className="bg-white" value={paidNow} onChange={(e) => setPaidNow(e.target.value)} /></FormField>}
              {amountPaid > 0 && <FormField label="Paid from *"><AccountPick accounts={accounts} value={accountId} onChange={setAccountId} /></FormField>}
              {paidHow !== "full" && paidHow !== "owned" && cost > amountPaid && <p className="sm:col-span-2 text-xs text-slate-600">{fmt(cost - amountPaid)} becomes a supplier debt, paid on Supplier Balances.</p>}
            </FormSection>
          )}
          <FormField label="Notes"><Textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></FormField>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={!ok || saving} className="bg-amber-700 text-white hover:bg-amber-800" onClick={save}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{editing ? "Save changes" : "Add investment"}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AddCostDialog({ asset, accounts, onClose, onDone }: { asset: AssetFull; accounts: CashAccount[]; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast()
  const [date, setDate] = useState(todayIso())
  const [description, setDescription] = useState("")
  const [category, setCategory] = useState("Installation")
  const [amount, setAmount] = useState("")
  const [paidHow, setPaidHow] = useState<"full" | "part" | "credit">("full")
  const [paidNow, setPaidNow] = useState("")
  const [supplierId, setSupplierId] = useState<number | null>(null)
  const [accountId, setAccountId] = useState<number | null>(accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [method, setMethod] = useState("Cash")
  const [saving, setSaving] = useState(false)
  const amt = Number(amount) || 0
  const paid = paidHow === "full" ? amt : paidHow === "part" ? Number(paidNow) || 0 : 0
  const ok = amt > 0 && description.trim() && (paid === 0 || !!accountId) && (paidHow === "full" || !!supplierId)
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
        <DialogHeader><FormDialogTitle icon={Plus} color="amber">Add cost · {asset.assetNumber}</FormDialogTitle>
          <DialogDescription>Part of the investment (delivery, installation, an upgrade): it is added to what is depreciated, not an expense.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Date"><Input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
            <FormField label="Type"><Select value={category} onValueChange={setCategory}><SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{["Delivery", "Installation", "Upgrade", "Improvement", "Other"].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></FormField>
          </div>
          <FormField label="What for *"><Input value={description} onChange={(e) => setDescription(e.target.value)} /></FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Amount *"><Input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
            <FormField label="Paid"><Select value={paidHow} onValueChange={(v) => setPaidHow(v as typeof paidHow)}><SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="full">Paid in full</SelectItem><SelectItem value="part">Part paid</SelectItem><SelectItem value="credit">On credit</SelectItem></SelectContent></Select></FormField>
          </div>
          {paidHow !== "full" && <FormField label="Supplier (owed the rest) *"><SupplierSelect value={supplierId} onChange={setSupplierId} /></FormField>}
          {paidHow === "part" && <FormField label="Paid now"><Input type="number" min={0} step="0.01" value={paidNow} onChange={(e) => setPaidNow(e.target.value)} /></FormField>}
          {paid > 0 && (
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Paid from *"><AccountPick accounts={accounts} value={accountId} onChange={setAccountId} /></FormField>
              <FormField label="Method"><Select value={method} onValueChange={setMethod}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{["Cash", "MoMo", "Bank Transfer", "Cheque", "Other"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select></FormField>
            </div>
          )}
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={!ok || saving} className="bg-amber-700 text-white hover:bg-amber-800" onClick={async () => {
            setSaving(true)
            try { await addAssetCost(asset.assetId, { costDate: date, description: description.trim(), costCategory: category, amount: amt, supplierId, amountPaid: paid, accountId: paid > 0 ? accountId : null, method: paid > 0 ? method : null }); toast({ title: "Cost added" }); onDone() }
            catch (e: any) { toast({ title: "Not added", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Add cost</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DisposeDialog({ asset, accounts, onClose, onDone }: { asset: AssetFull; accounts: CashAccount[]; onClose: () => void; onDone: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [date, setDate] = useState(todayIso())
  const [amount, setAmount] = useState("")
  const [accountId, setAccountId] = useState<number | null>(accounts.find((a) => a.isDefault)?.accountId ?? null)
  const [saving, setSaving] = useState(false)
  const amt = Number(amount) || 0
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader><FormDialogTitle icon={Building2} color="amber">Sold or scrapped · {asset.assetNumber}</FormDialogTitle>
          <DialogDescription>Book value now {fmt(asset.bookValue)}. Selling for more is a gain, for less a loss, on Profit & Loss.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <FormField label="Date"><Input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
          <FormField label="Received for it (0 if scrapped)"><Input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
          {amt > 0 && <FormField label="Into *"><AccountPick accounts={accounts} value={accountId} onChange={setAccountId} /></FormField>}
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={saving || (amt > 0 && !accountId)} className={FORM_DIALOG_PRIMARY.amber} onClick={async () => {
            setSaving(true)
            try { const r = await disposeAsset(asset.assetId, { date, amount: amt, accountId: amt > 0 ? accountId : null }); toast({ title: "Recorded", description: `${r.gain >= 0 ? "Gain" : "Loss"} of ${fmt(Math.abs(r.gain))}.` }); onDone() }
            catch (e: any) { toast({ title: "Not recorded", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Record</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
