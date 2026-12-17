"use client"

// One purchase, read-only, with its Project / Contract box (483). Purchases had
// no detail page before; projects need one so a purchase's lines can be
// assigned or split after it was saved (e.g. 60 chairs to Contract A, 40 to B).

import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Check, ImageIcon, Layers, Loader2, Package, Pencil, Trash2 } from "lucide-react"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { getUserContext } from "@/lib/api/config"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { ProjectPage } from "@/components/generic/projects/project-page"
import { ProjectAssignmentCard } from "@/components/generic/projects/project-assignment-card"
import { PurchaseProjectChange } from "@/components/generic/projects/purchase-project-change"
import { useFmt } from "@/lib/currency"
import { approvePurchase, cancelPurchase, getPurchase, getProducts, type GenericPurchaseDetail, type GenericProduct } from "@/lib/api/generic"
import { TransactionEffectsDialog } from "@/components/generic/inventory-costing"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import { fmtBusinessDate } from "@/lib/regional/business-time"

function statusBadgeClass(s: string) {
  switch (s) {
    case "Approved":  return "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
    case "Cancelled": return "bg-rose-100 text-rose-800 hover:bg-rose-100"
    default:          return "bg-slate-100 text-slate-800 hover:bg-slate-100"
  }
}

export default function GenericPurchaseDetailPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const fmt = useFmt()
  const { toast } = useToast()
  const [p, setP] = useState<GenericPurchaseDetail | null>(null)
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [error, setError] = useState<string | null>(null)
  const [effectsOpen, setEffectsOpen] = useState(false)
  const [acting, setActing] = useState(false)
  const permissions = usePermissions()
  const canViewCosting = permissions.isAdmin || permissions.can("generic.inventory-costing.view")

  const load = () => {
    getPurchase(Number(id)).then(setP).catch((e) => setError(e?.message ?? String(e)))
    getProducts().then(setProducts).catch(() => {})
  }
  useEffect(() => { load() }, [id])

  const onApprove = async () => {
    setActing(true)
    try {
      await approvePurchase(Number(id))
      toast({ title: `Purchase #${id} approved`, description: "Stock and cash are updated." })
      load()
    } catch (e: any) {
      toast({ title: "Approve failed", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setActing(false) }
  }

  const onCancel = async () => {
    setActing(true)
    try {
      await cancelPurchase(Number(id))
      toast({ title: `Purchase #${id} cancelled.` })
      load()
    } catch (e: any) {
      toast({ title: "Cancel failed", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setActing(false) }
  }

  const name = (pid: number) => products.find((x) => x.genericProductId === pid)?.productName ?? `Product #${pid}`

  return (
    <ProjectPage title={p ? (p.invoiceNumber || `Purchase #${p.genericPurchaseId}`) : "Purchase"} icon={<Package className="h-5 w-5 text-orange-600" />}
      back="/generic-purchases" projectsBanner={false} subtitle={p ? `${p.supplierName ?? "No supplier"} · ${fmtBusinessDate(p.purchaseDate)}` : undefined}
      actions={p ? <>
        {p.status === "Draft" && (
          <>
            <Button variant="outline" disabled={acting} asChild>
              <Link href={`/generic-purchases/new?edit=${p.genericPurchaseId}`}><Pencil className="mr-1 h-4 w-4" />Edit</Link>
            </Button>
            <Button onClick={onApprove} disabled={acting} className="bg-emerald-600 hover:bg-emerald-700">
              {acting ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Check className="h-4 w-4 mr-1" />}Approve
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" disabled={acting}><Trash2 className="h-4 w-4 mr-1" />Cancel</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Cancel this draft purchase?</AlertDialogTitle>
                  <AlertDialogDescription>This marks the purchase as Cancelled. It has no inventory or cash impact (the purchase was never approved).</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep it</AlertDialogCancel>
                  <AlertDialogAction onClick={onCancel}>Yes, cancel</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
        {p.status !== "Draft" && canViewCosting && (
          <Button variant="outline" onClick={() => setEffectsOpen(true)}><Layers className="mr-1 h-4 w-4" />Transaction effects</Button>
        )}
        <ViewImpactButton type="purchase" id={p.genericPurchaseId} label className="border" />
      </> : undefined}>
      <TransactionEffectsDialog type="Purchase" id={p?.genericPurchaseId ?? null} open={effectsOpen} onOpenChange={setEffectsOpen}
        title={p ? (p.invoiceNumber || `Purchase #${p.genericPurchaseId}`) : undefined} />
      {error ? <p className="text-sm text-rose-600">{error}</p> : !p ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : (
        <div className="grid gap-4 lg:grid-cols-7">
          <Card className="lg:col-span-4">
            <CardHeader className="pb-1"><CardTitle className="text-xs uppercase tracking-wide text-slate-500">Items</CardTitle></CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  <TableHead className="text-right">Discount</TableHead>
                  <TableHead className="text-right">Line total</TableHead>
                </TableRow></TableHeader>
                <TableBody>{p.items.map((it, i) => (
                  <TableRow key={it.genericPurchaseItemId ?? i}>
                    <TableCell>{it.description || name(it.genericProductId)}</TableCell>
                    <TableCell className="text-right">{it.quantity} {it.purchaseUnit ?? ""}</TableCell>
                    <TableCell className="text-right">{fmt(it.unitCost)}</TableCell>
                    <TableCell className="text-right">{fmt(it.discountAmount ?? 0)}</TableCell>
                    <TableCell className="text-right font-semibold">{fmt(it.lineTotal ?? it.quantity * it.unitCost - (it.discountAmount ?? 0))}</TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="lg:col-span-3 space-y-4">
            <Card>
              <CardHeader className="pb-1"><CardTitle className="text-xs uppercase tracking-wide text-slate-500">Totals</CardTitle></CardHeader>
              <CardContent>
                <dl className="space-y-1 text-sm">
                  <TotalRow label="Subtotal" value={fmt(p.subtotalAmount ?? p.totalAmount)} />
                  <TotalRow label="Discount" value={fmt(p.discountAmount ?? 0)} />
                  <TotalRow label="Tax" value={fmt(p.taxAmount ?? 0)} />
                  <TotalRow label="Total" value={fmt(p.totalAmount)} bold />
                  <TotalRow label={`Paid (${p.paymentMethod ?? "—"})`} value={fmt(p.amountPaid)} valueClass="text-emerald-700" />
                  <TotalRow label="Balance" value={fmt(p.balance)} valueClass={p.balance > 0 ? "text-rose-700 font-bold" : ""} />
                </dl>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1"><CardTitle className="text-xs uppercase tracking-wide text-slate-500">Details</CardTitle></CardHeader>
              <CardContent className="text-sm space-y-1">
                <div className="flex items-center gap-2">
                  Status: <Badge className={statusBadgeClass(p.status)}>{p.status}</Badge>
                </div>
                <div>Supplier: <strong>{p.supplierName ?? "—"}</strong></div>
                <div>Invoice: {p.invoiceNumber ?? "—"}</div>
                <div>Date: {fmtBusinessDate(p.purchaseDate)}</div>
                <div>Payment: {p.paymentMethod ?? "—"}</div>
                {toReceiptViewUrl(p.receiptUrl, getUserContext().farmId) && (
                  <a href={toReceiptViewUrl(p.receiptUrl, getUserContext().farmId)!} target="_blank" rel="noopener noreferrer"
                     className="inline-flex items-center gap-1.5 text-blue-600 hover:text-blue-800">
                    <ImageIcon className="h-4 w-4" /> View receipt
                  </a>
                )}
                {p.notes && <><hr className="my-2" /><div>{p.notes}</div></>}
              </CardContent>
            </Card>

            {/* 613: an approved purchase changes project through the panel that also moves its stock */}
            {p.status === "Approved" && !p.purchaseReversalId ? (
              <Card><CardContent className="space-y-2 p-4">
                <div className="text-base font-semibold">Project / Contract</div>
                <PurchaseProjectChange purchaseId={p.genericPurchaseId} />
              </CardContent></Card>
            ) : <ProjectAssignmentCard documentType="Purchase" documentId={p.genericPurchaseId}
              note="Inventory is assigned to the project selected on each line. Supplier payments follow these lines."
              lines={p.items.filter((it) => it.genericPurchaseItemId).map((it) => ({
                lineId: it.genericPurchaseItemId!, description: it.description || name(it.genericProductId),
                quantity: it.quantity, amount: it.lineTotal ?? it.quantity * it.unitCost, unit: it.purchaseUnit,
              }))} />}
          </div>
        </div>
      )}
    </ProjectPage>
  )
}

function TotalRow({ label, value, bold = false, valueClass = "" }: { label: string; value: string; bold?: boolean; valueClass?: string }) {
  return (
    <div className="flex justify-between">
      <dt className={bold ? "font-semibold" : "text-slate-600"}>{label}</dt>
      <dd className={`${bold ? "font-semibold" : ""} ${valueClass}`}>{value}</dd>
    </div>
  )
}
