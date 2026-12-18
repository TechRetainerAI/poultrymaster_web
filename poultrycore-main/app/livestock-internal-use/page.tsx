"use client"

// Livestock Internal Use -- poultry's page (app/poultry-internal-use): stock
// the farm uses itself (eggs, milk or meat given to staff, taken by the owner,
// samples, donations, farm use). Draft -> Posted -> Reversed. Posting takes
// the stock out at what it cost; that cost is stock used on Expenses and
// Profit & Loss (no money moves). Migration 580.

import { useCallback, useEffect, useMemo, useState } from "react"
import { CheckCircle2, Edit, Eye, Loader2, PackageMinus, Plus, Search, Send, Trash2, Undo2 } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import { DataPagination } from "@/components/ui/data-pagination"
import { RepeatPreviousButton } from "@/components/repeat/repeat-previous"
import { usePagination } from "@/hooks/use-pagination"
import { usePermissions } from "@/hooks/use-permissions"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { INTERNAL_USE_REVERSAL_REASONS } from "@/lib/api/internal-use"
import {
  INTERNAL_USE_CATEGORY_LABEL, deleteInternalUse, listInternalUse, listItems, postInternalUse, reverseInternalUse, saveInternalUse,
  type InternalUse, type InternalUseCategory, type LivestockItem,
} from "@/lib/api/livestock"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const STATUS_CLS = { Draft: "bg-slate-100 text-slate-700", Posted: "bg-emerald-100 text-emerald-700", Reversed: "bg-amber-100 text-amber-800" }
const CATEGORIES = Object.keys(INTERNAL_USE_CATEGORY_LABEL) as InternalUseCategory[]
const STAFF_BASED: InternalUseCategory[] = ["StaffWelfare"]

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card><CardContent className="p-4">
      <p className="text-xs font-medium uppercase tracking-wider text-slate-500 truncate">{label}</p>
      <div className="text-lg sm:text-xl font-bold mt-1 truncate text-slate-900">{value}</div>
    </CardContent></Card>
  )
}

export default function LivestockInternalUsePage() {
  const fmt = useFmt()
  const logout = useLogout()
  const { toast } = useToast()
  const { can } = usePermissions()
  const [rows, setRows] = useState<InternalUse[] | null>(null)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("all")
  const [items, setItems] = useState<LivestockItem[]>([])
  const [editing, setEditing] = useState<InternalUse | "new" | null>(null)
  const [viewing, setViewing] = useState<InternalUse | null>(null)
  const [confirm, setConfirm] = useState<{ row: InternalUse; kind: "post" | "delete" } | null>(null)
  const [reversing, setReversing] = useState<InternalUse | null>(null)
  const [busy, setBusy] = useState(false)

  const canCreate = can("livestock.internal-use.create")
  const canEdit = can("livestock.internal-use.edit") || canCreate
  const canDelete = can("livestock.internal-use.delete") || canCreate

  const load = useCallback(async () => {
    try { setRows(await listInternalUse({ from, to })) } catch (e: any) {
      toast({ title: "Could not load", description: e?.message ?? String(e), variant: "destructive" }); setRows([])
    }
  }, [from, to, toast])
  useEffect(() => { load() }, [load])
  useEffect(() => { listItems().then((l) => setItems(l.filter((i) => i.isActive))).catch(() => setItems([])) }, [])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (rows ?? []).filter((r) => (status === "all" || r.status === status) &&
      (!q || [r.useNumber, r.itemName, r.recipient ?? "", r.detail ?? "", INTERNAL_USE_CATEGORY_LABEL[r.category]].some((x) => x.toLowerCase().includes(q))))
  }, [rows, search, status])
  const pg = usePagination(shown, 10)
  const stats = useMemo(() => ({
    records: (rows ?? []).length,
    drafts: (rows ?? []).filter((r) => r.status === "Draft").length,
    postedCost: (rows ?? []).filter((r) => r.status === "Posted").reduce((t, r) => t + Number(r.totalCost ?? 0), 0),
    reversed: (rows ?? []).filter((r) => r.status === "Reversed").length,
  }), [rows])
  const last = useMemo(() => [...(rows ?? [])].sort((a, b) => b.internalUseId - a.internalUseId)[0] ?? null, [rows])

  const runConfirm = async () => {
    if (!confirm) return
    setBusy(true)
    try {
      if (confirm.kind === "post") { await postInternalUse(confirm.row.internalUseId); toast({ title: `${confirm.row.useNumber} posted`, description: "The stock has left the store." }) }
      else { await deleteInternalUse(confirm.row.internalUseId); toast({ title: "Draft deleted" }) }
      setConfirm(null); load()
    } catch (e: any) {
      toast({ title: "Not done", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setBusy(false) }
  }

  const rowActions = (r: InternalUse) => (
    <div className="flex justify-end gap-0.5">
      <Button size="sm" variant="ghost" title="View details" onClick={() => setViewing(r)}><Eye className="h-4 w-4" /></Button>
      <ViewImpactButton type="internal-use" id={r.internalUseId} />
      {r.status === "Draft" && canEdit && <Button size="sm" variant="ghost" title="Edit" onClick={() => setEditing(r)}><Edit className="h-4 w-4" /></Button>}
      {r.status === "Draft" && canEdit && <Button size="sm" variant="ghost" title="Post" className="text-emerald-700" onClick={() => setConfirm({ row: r, kind: "post" })}><Send className="h-4 w-4" /></Button>}
      {r.status === "Draft" && canDelete && <Button size="sm" variant="ghost" title="Delete" className="text-red-600" onClick={() => setConfirm({ row: r, kind: "delete" })}><Trash2 className="h-4 w-4" /></Button>}
      {r.status === "Posted" && canEdit && <Button size="sm" variant="ghost" title="Reverse" className="text-amber-700" onClick={() => setReversing(r)}><Undo2 className="h-4 w-4" /></Button>}
    </div>
  )

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <div className="flex items-end justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <PackageMinus className="h-6 w-6 text-amber-700" /> Internal Use
              </h1>
              <p className="text-sm text-slate-500 max-w-2xl">
                Eggs, milk, meat or other stock the farm uses itself — staff allowance, owner use, samples, donations.
                It leaves stock at what it cost and shows as stock used, <strong>not</strong> as money spent.
              </p>
            </div>
            {canCreate && (
              <Button className="h-11 sm:h-10 bg-amber-700 hover:bg-amber-800" onClick={() => setEditing("new")}>
                <Plus className="h-4 w-4 mr-1" /> Record internal use
              </Button>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Records" value={String(stats.records)} />
            <Stat label="Drafts" value={String(stats.drafts)} />
            <Stat label="Posted cost" value={fmt(stats.postedCost)} />
            <Stat label="Reversed" value={String(stats.reversed)} />
          </div>

          <Card><CardContent className="p-3 flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input className="pl-10" placeholder="Search number, product, recipient…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Input type="date" className="w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <Input type="date" className="w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="Draft">Draft</SelectItem>
                <SelectItem value="Posted">Posted</SelectItem>
                <SelectItem value="Reversed">Reversed</SelectItem>
              </SelectContent>
            </Select>
          </CardContent></Card>

          <Card>
            <CardContent className="p-0">
              {!rows ? <p className="p-6 text-sm text-slate-500">Loading…</p> : shown.length === 0 ? (
                <p className="p-6 text-center text-sm text-slate-500">No internal use recorded{search || status !== "all" ? " that matches" : " yet"}.</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader><TableRow>
                      <TableHead>Date</TableHead><TableHead>Number</TableHead><TableHead>Reason</TableHead><TableHead>Product</TableHead>
                      <TableHead>Quantity</TableHead><TableHead className="text-right">Cost</TableHead><TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {pg.pageItems.map((r) => (
                        <TableRow key={r.internalUseId}>
                          <TableCell className="whitespace-nowrap">{formatDateShort(r.date)}</TableCell>
                          <TableCell className="font-medium">{r.useNumber}</TableCell>
                          <TableCell>{INTERNAL_USE_CATEGORY_LABEL[r.category]}{r.recipient && <div className="text-xs text-slate-500">{r.recipient}</div>}</TableCell>
                          <TableCell>{r.itemName}</TableCell>
                          <TableCell className="whitespace-nowrap">{Number(r.quantity).toLocaleString()} {r.unit}{r.staffCount ? <div className="text-xs text-slate-500">{r.staffCount} staff × {r.quantityEach}</div> : null}</TableCell>
                          <TableCell className="text-right tabular-nums">{r.totalCost != null ? fmt(r.totalCost) : "—"}{r.status === "Draft" && <div className="text-[11px] text-slate-500">if posted now</div>}</TableCell>
                          <TableCell><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_CLS[r.status])}>{r.status}</span></TableCell>
                          <TableCell>{rowActions(r)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {shown.length > 0 && <DataPagination {...pg.paginationProps} variant="records" />}
            </CardContent>
          </Card>
        </main>
      </div>

      {editing && (
        <InternalUseDialog row={editing === "new" ? null : editing} repeatFrom={editing === "new" ? last : null} items={items}
          onClose={() => setEditing(null)} onDone={() => { setEditing(null); load() }} />
      )}

      <Dialog open={!!viewing} onOpenChange={(o) => { if (!o) setViewing(null) }}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
          <DialogHeader><FormDialogTitle icon={PackageMinus} color="amber">{viewing?.useNumber}</FormDialogTitle></DialogHeader>
          {viewing && (
            <div className="space-y-3 pb-4 text-sm">
              <FormSection title="What was used" color="amber" tinted columns={1}>
                <Row label="Product" value={viewing.itemName} />
                <Row label="Quantity" value={`${Number(viewing.quantity).toLocaleString()} ${viewing.unit}`} />
                <Row label="Cost" value={viewing.totalCost != null ? fmt(viewing.totalCost) : "—"} />
                <Row label="Date" value={formatDateShort(viewing.date)} />
              </FormSection>
              <FormSection title="Who and why" color="sky" tinted columns={1}>
                <Row label="Reason" value={INTERNAL_USE_CATEGORY_LABEL[viewing.category]} />
                <Row label="Recipient" value={viewing.recipient} />
                <Row label="Staff" value={viewing.staffCount ? String(viewing.staffCount) : null} />
                <Row label="Detail" value={viewing.detail} />
                <Row label="Notes" value={viewing.notes} />
              </FormSection>
              <FormSection title="History" color="slate" tinted columns={1}>
                <Row label="Created" value={`${viewing.createdBy ?? ""} · ${formatDateShort(viewing.createdAt)}`} />
                {viewing.postedAt && <Row label="Posted" value={`${viewing.postedBy ?? ""} · ${formatDateShort(viewing.postedAt)}`} />}
                {viewing.reversedAt && <Row label="Reversed" value={`${viewing.reversedBy ?? ""} · ${formatDateShort(viewing.reversedAt)} · ${viewing.reversalReason ?? ""}`} />}
              </FormSection>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.kind === "post" ? `Post ${confirm.row.useNumber}?` : `Delete draft ${confirm?.row.useNumber}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "post"
                ? `${Number(confirm.row.quantity).toLocaleString()} ${confirm.row.unit} of ${confirm.row.itemName} leaves stock now, at what it cost.`
                : "The draft is removed. Nothing in stock changes."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); runConfirm() }}
              className={confirm?.kind === "delete" ? "bg-red-600 hover:bg-red-700" : "bg-emerald-600 hover:bg-emerald-700"}>
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{confirm?.kind === "post" ? "Post" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ReverseDialog row={reversing} onClose={() => setReversing(null)} onDone={() => { setReversing(null); load() }} />
    </div>
  )
}

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return <div className="flex justify-between gap-3"><span className="text-slate-500">{label}</span><span className="text-right font-medium text-slate-900">{value}</span></div>
}

function ReverseDialog({ row, onClose, onDone }: { row: InternalUse | null; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast()
  const [reason, setReason] = useState("")
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  useEffect(() => { setReason(""); setNote("") }, [row])
  const full = [reason, note.trim()].filter(Boolean).join(": ")
  const ok = !!reason && (reason !== "Other" || note.trim().length > 0)
  return (
    <Dialog open={!!row} onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader>
          <FormDialogTitle icon={Undo2} color="amber">Reverse this internal use?</FormDialogTitle>
          <DialogDescription>{row ? `${row.useNumber}: ${Number(row.quantity).toLocaleString()} ${row.unit} of ${row.itemName} goes back into stock.` : ""}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Reason for reversal</Label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger><SelectValue placeholder="Choose a reason" /></SelectTrigger>
              <SelectContent>{INTERNAL_USE_REVERSAL_REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={reason === "Other" ? "Say what happened (needed for Other)" : "Note (optional)"} />
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={!ok || saving} className={FORM_DIALOG_PRIMARY.amber} onClick={async () => {
            setSaving(true)
            try { await reverseInternalUse(row!.internalUseId, full); toast({ title: "Reversed", description: "The stock is back." }); onDone() }
            catch (e: any) { toast({ title: "Not reversed", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Reverse</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function InternalUseDialog({ row, repeatFrom, items, onClose, onDone }: {
  row: InternalUse | null
  repeatFrom: InternalUse | null
  items: LivestockItem[]
  onClose: () => void
  onDone: () => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [date, setDate] = useState(row?.date?.slice(0, 10) ?? todayIso())
  const [category, setCategory] = useState<InternalUseCategory>(row?.category ?? "StaffWelfare")
  const [recipient, setRecipient] = useState(row?.recipient ?? "")
  const [detail, setDetail] = useState(row?.detail ?? "")
  const [itemId, setItemId] = useState<number | null>(row?.itemId ?? null)
  const [perStaff, setPerStaff] = useState(!!row?.staffCount)
  const [quantity, setQuantity] = useState(row && !row.staffCount ? String(row.quantity) : "")
  const [staffCount, setStaffCount] = useState(row?.staffCount ? String(row.staffCount) : "")
  const [each, setEach] = useState(row?.quantityEach ? String(row.quantityEach) : "")
  const [notes, setNotes] = useState(row?.notes ?? "")
  const [saving, setSaving] = useState<null | "draft" | "post">(null)

  const item = items.find((i) => i.itemId === itemId)
  const qty = perStaff ? (Number(staffCount) || 0) * (Number(each) || 0) : Number(quantity) || 0
  const unitCost = (item as any)?.avgCost ?? null
  const cost = unitCost != null ? qty * Number(unitCost) : null
  const stock = Number((item as any)?.stock ?? 0)
  const over = !!item && qty > stock
  const ok = !!itemId && qty > 0 && !!date && (category !== "Other" || detail.trim().length > 0)

  const repeat = () => {
    if (!repeatFrom) return
    setCategory(repeatFrom.category); setRecipient(repeatFrom.recipient ?? ""); setDetail(repeatFrom.detail ?? "")
    setItemId(repeatFrom.itemId); setPerStaff(!!repeatFrom.staffCount)
    setQuantity(repeatFrom.staffCount ? "" : String(repeatFrom.quantity))
    setStaffCount(repeatFrom.staffCount ? String(repeatFrom.staffCount) : ""); setEach(repeatFrom.quantityEach ? String(repeatFrom.quantityEach) : "")
  }

  const save = async (andPost: boolean) => {
    setSaving(andPost ? "post" : "draft")
    try {
      const r = await saveInternalUse({ date, category, recipient: recipient.trim() || null, detail: detail.trim() || null, itemId: itemId!,
        quantity: perStaff ? null : qty, staffCount: perStaff ? Number(staffCount) : null, quantityEach: perStaff ? Number(each) : null,
        notes: notes.trim() || null }, row?.internalUseId)
      if (andPost) { await postInternalUse(r.internalUseId); toast({ title: "Posted", description: "The stock has left the store." }) }
      else toast({ title: "Saved as draft", description: "Nothing leaves stock until it is posted." })
      onDone()
    } catch (e: any) {
      toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setSaving(null) }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={PackageMinus} color="amber">{row ? `Edit ${row.useNumber}` : "Record internal use"}</FormDialogTitle>
          <DialogDescription>Save it as a draft to check later, or post it now. Posting takes the stock out.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          {!row && <div className="flex justify-end"><RepeatPreviousButton available={!!repeatFrom} label={repeatFrom ? `${repeatFrom.itemName} · ${formatDateShort(repeatFrom.date)}` : null} onClick={repeat} /></div>}
          <FormSection title="What was used, and why" color="sky" columns={2} stackOnMobile>
            <FormField label="Date"><Input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
            <FormField label="Reason">
              <Select value={category} onValueChange={(v) => { setCategory(v as InternalUseCategory); if (STAFF_BASED.includes(v as InternalUseCategory)) setPerStaff(true) }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{INTERNAL_USE_CATEGORY_LABEL[c]}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
            <FormField label="Who received it" hint="Optional"><Input value={recipient} onChange={(e) => setRecipient(e.target.value)} /></FormField>
            <FormField label="Detail" hint={category === "Other" ? "Required for Other" : "Optional"}><Input value={detail} onChange={(e) => setDetail(e.target.value)} /></FormField>
          </FormSection>
          <FormSection title="How much" color="blue" columns={2} stackOnMobile>
            <FormField label="Product" full>
              <Select value={itemId ? String(itemId) : ""} onValueChange={(v) => setItemId(Number(v))}>
                <SelectTrigger><SelectValue placeholder="Eggs, milk, meat or other stock" /></SelectTrigger>
                <SelectContent>{items.map((i) => <SelectItem key={i.itemId} value={String(i.itemId)}>{i.name} · {Number((i as any).stock ?? 0).toLocaleString()} {i.unit} in stock</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
            <FormField label="How do you want to enter it?" full>
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" variant={perStaff ? "outline" : "default"} className={!perStaff ? "bg-amber-700 hover:bg-amber-800" : ""} onClick={() => setPerStaff(false)}>Total quantity</Button>
                <Button type="button" variant={perStaff ? "default" : "outline"} className={perStaff ? "bg-amber-700 hover:bg-amber-800" : ""} onClick={() => setPerStaff(true)}>Per staff member</Button>
              </div>
            </FormField>
            {perStaff ? (
              <>
                <FormField label="Number of staff"><Input type="number" min={1} step={1} value={staffCount} onChange={(e) => setStaffCount(e.target.value)} /></FormField>
                <FormField label={`Each gets (${item?.unit ?? "units"})`}><Input type="number" min={0} step="any" value={each} onChange={(e) => setEach(e.target.value)} /></FormField>
              </>
            ) : (
              <FormField label={`Quantity (${item?.unit ?? "units"})`}><Input type="number" min={0} step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></FormField>
            )}
          </FormSection>
          <FormSection title="Check before you save" color="slate" columns={1}>
            <div className="space-y-1 text-sm">
              <Row label="Coming out of stock" value={item ? `${qty.toLocaleString()} ${item.unit} of ${item.name}` : "—"} />
              <Row label="Cost recorded (at what it cost)" value={cost != null ? fmt(cost) : "—"} />
              {over && <p className="text-xs text-rose-700">Only {stock.toLocaleString()} {item!.unit} in stock — it can be saved as a draft but not posted.</p>}
            </div>
          </FormSection>
          <FormField label="Notes" hint="Optional"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={!!saving}>
          <Button variant="outline" disabled={!ok || !!saving} onClick={() => save(false)}>
            {saving === "draft" && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save draft
          </Button>
          <Button disabled={!ok || over || !!saving} className="bg-amber-700 text-white hover:bg-amber-800" onClick={() => save(true)}>
            {saving === "post" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}Save and post
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
