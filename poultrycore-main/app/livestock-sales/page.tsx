"use client"

// Livestock Sales -- poultry's Sales page: the shared ModuleSalesView shell
// (header, search, filter bar / phone filter sheet, PDF + Email, scorecards,
// phone cards with "View table format", sortable table, pagination, Invoice),
// tinted amber, with poultry's row actions: Pay, View, Invoice, Payments, Reverse.

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { Eye, History, Undo2, Wallet } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { listSales, type Sale } from "@/lib/api/livestock"
import type { OpenDocumentRow, PartyBalanceRow } from "@/lib/api/balances"
import { RecordPaymentDialog, type CashAccountOption } from "@/components/balances/record-payment-dialog"
import { PaymentHistoryDialog } from "@/components/balances/payment-history-dialog"
import { livestockBalanceAccounts } from "@/lib/livestock/balance-accounts"
import { saleLineText } from "@/components/livestock/labels"
import { LivestockSaleDetailsDialog } from "@/components/livestock/sale-details-dialog"
import { LivestockReverseSaleDialog } from "@/components/livestock/reverse-sale-dialog"
import { LivestockNewSaleDialog, type SaleFormStart } from "@/components/livestock/new-sale-form"
import { getSaleApproval, listPendingSales, type PendingSale, type SaleApprovalInfo } from "@/lib/api/sale"
import { PendingSaleActions, PendingStatusBadge, SaleApprovalSwitch } from "@/components/sales/pending-sales-panel"
import { getUserContext } from "@/lib/utils/user-context"
import { formatDateShort } from "@/lib/utils"
import {
  ModuleSalesView, saleStatusOf, type ModuleSaleRow, type SaleStatus, type SalesExtraFilter,
} from "@/components/sales/module-sales-view"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const AMBER = { iconBg: "bg-amber-100", iconText: "text-amber-700", button: "bg-amber-700 hover:bg-amber-800", spinner: "text-amber-700" }

function asParty(s: Sale): PartyBalanceRow {
  return {
    partyId: s.customerId ?? 0, partyName: s.customerName ?? "", paymentTermsDays: 0, totalBalance: s.owed,
    openDocumentCount: 1, overdueAmount: s.overdue ? s.owed : 0, totalInvoiced: s.total, totalPaid: s.paid,
  }
}
function asDocument(s: Sale): OpenDocumentRow {
  return {
    documentType: "Sale", documentId: s.saleId, reference: s.reference, documentDate: s.date,
    label: s.reference ?? `Sale #${s.saleId}`, totalAmount: s.total, amountPaid: s.paid, balance: s.owed,
    dueDate: s.dueDate, ageDays: 0, status: s.paid > 0 ? "Partial" : "Unpaid", isOverdue: s.overdue,
  }
}

const KIND: Record<string, string> = { Animals: "Animals from a group", Tagged: "Tagged animals", Product: "Eggs, milk, stock" }

const toRow = (s: Sale): ModuleSaleRow => ({
  key: String(s.saleId),
  reference: s.reference ?? `#${s.saleId}`,
  date: s.date,
  customer: s.customerName ?? "Walk-in",
  product: s.lines.map(saleLineText).join(", ") || "—",
  quantity: Number(s.quantity ?? 0),
  total: Number(s.total),
  paid: s.status === "Reversed" ? 0 : Number(s.paid),
  balance: Number(s.owed),
  method: s.paymentMethod ?? null,
  status: (s.status === "Reversed" ? "Reversed" : saleStatusOf(s.total, s.paid)) as SaleStatus,
  details: [
    { label: "What", value: [...new Set(s.lines.map((l) => KIND[l.lineType]))].join(", ") },
    ...(s.dueDate && s.owed > 0 ? [{ label: "Due", value: s.overdue ? <span className="text-rose-700">{s.dueDate} (overdue)</span> : s.dueDate }] : []),
    ...(s.status === "Reversed" ? [{ label: "Reversed", value: s.reverseReason ?? "" }] : []),
  ],
})

const statusOf = (s: Sale) => (s.status === "Reversed" ? "Reversed" : saleStatusOf(s.total, s.paid))

function LivestockSalesContent() {
  const fmt = useFmt()
  const router = useRouter()
  const params = useSearchParams()
  const { toast } = useToast()
  const logout = useLogout()
  const { can } = usePermissions()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)

  const [rows, setRows] = useState<Sale[]>([])
  const [loading, setLoading] = useState(true)
  const [range, setRange] = useState<{ from: string; to: string } | null>(null)
  const [showReversed, setShowReversed] = useState(false)
  const [cashAccounts, setCashAccounts] = useState<CashAccountOption[]>([])
  const [paySale, setPaySale] = useState<Sale | null>(null)
  const [historySale, setHistorySale] = useState<Sale | null>(null)
  const [viewId, setViewId] = useState<number | null>(Number(params.get("saleId") ?? 0) || null)
  const [reverseSale, setReverseSale] = useState<Sale | null>(null)
  const [reverseMode, setReverseMode] = useState<"reverse" | "correct">("reverse")
  // Poultry's Add Sale dialog: a new sale, a corrected (copied) one, or a waiting one.
  const [newSale, setNewSale] = useState<SaleFormStart | null>(null)

  // 593: poultry's approval step.
  const [approval, setApproval] = useState<SaleApprovalInfo | null>(null)
  const [pending, setPending] = useState<PendingSale[]>([])
  const loadPending = useCallback(async () => {
    const farmId = getUserContext().farmId
    try {
      const [info, rows] = await Promise.all([getSaleApproval(farmId, "livestock"), listPendingSales(farmId, null, "livestock")])
      setApproval(info)
      setPending(rows.filter((r) => r.kind === "livestock" && (r.status === "Waiting" || r.status === "Approving" || r.status === "Rejected")))
    } catch { setApproval(null); setPending([]) }
  }, [])

  const canPay = can("livestock.payments.create") || can("livestock.sales.create")
  const canReverse = can("livestock.sales.reverse") || can("livestock.sales.approve")

  const load = useCallback(async () => {
    if (!range) return
    setLoading(true)
    try {
      setRows(await listSales({ from: range.from || undefined, to: range.to || undefined }))
    } catch (e: any) {
      toast({ title: "Error", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }, [range, toast])

  useEffect(() => {
    if (!activeFarmType) return
    if (activeFarmType !== "Livestock") { router.replace("/dashboard"); return }
    load()
  }, [activeFarmType, load, router])

  useEffect(() => {
    if (activeFarmType !== "Livestock") return
    livestockBalanceAccounts().then(setCashAccounts).catch(() => setCashAccounts([]))
    loadPending()
  }, [activeFarmType, loadPending])

  const onRangeChange = useCallback((from: string, to: string) => setRange({ from, to }), [])
  const visible = useMemo(() => rows.filter((s) => showReversed || s.status !== "Reversed"), [rows, showReversed])

  const extraFilters = useMemo<SalesExtraFilter<Sale>[]>(() => {
    const customers = [...new Map(rows.filter((s) => s.customerId != null).map((s) => [String(s.customerId), s.customerName ?? "Customer"])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
    return [
      { key: "status", label: "Status", allLabel: "All statuses",
        options: [{ value: "Paid", label: "Paid" }, { value: "Partial", label: "Partial" }, { value: "Pending", label: "Pending" }, { value: "Overdue", label: "Overdue" }],
        test: (s, v) => (v === "Overdue" ? s.overdue : statusOf(s) === v) },
      { key: "customer", label: "Customer", allLabel: "All customers",
        options: [{ value: "walkin", label: "Walk-in" }, ...customers.map(([value, label]) => ({ value, label }))],
        test: (s, v) => (v === "walkin" ? s.customerId == null : String(s.customerId) === v) },
      { key: "kind", label: "What was sold", allLabel: "Everything",
        options: Object.entries(KIND).map(([value, label]) => ({ value, label })),
        test: (s, v) => s.lines.some((l) => l.lineType === v) },
    ]
  }, [rows])

  const canPaySale = (s: Sale) => s.status !== "Reversed" && s.owed > 0 && s.customerId != null && canPay

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 sm:p-6 pb-16 lg:pb-4 min-w-0">
          <ModuleSalesView
            subtitle="Animals, eggs, milk and stock sold, what was paid and what is still owed"
            accent={AMBER}
            addAction={can("livestock.sales.create") ? { label: "Add Sale", onClick: () => setNewSale({}) } : null}
            headerExtra={
              <>
              <SaleApprovalSwitch info={approval} onInfoChanged={setApproval} module="livestock" />
              <div className="flex items-center gap-2 h-10 px-1">
                <Switch id="ls-rev" checked={showReversed} onCheckedChange={setShowReversed} />
                <Label htmlFor="ls-rev" className="text-sm text-slate-600 whitespace-nowrap">Show reversed</Label>
              </div>
              </>
            }
            banner={pending.length > 0 ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 space-y-2">
                <p className="text-sm font-semibold text-amber-900">Waiting for approval ({pending.length})</p>
                <div className="divide-y divide-amber-200 rounded-md border border-amber-200 bg-white">
                  {pending.map((p) => (
                    <div key={p.pendingSaleId} className="flex flex-wrap items-center justify-between gap-3 p-2.5 text-sm">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900">W{p.pendingSaleId} · {p.customerName || "Walk-in"} · {fmt(p.totalAmount)}</div>
                        <div className="text-xs text-slate-500">{p.saleDate ? formatDateShort(p.saleDate) : ""} · {p.summary}</div>
                        <PendingStatusBadge row={p} />
                      </div>
                      <PendingSaleActions row={p} info={approval} module="livestock"
                        onEdit={(row) => setNewSale({ pending: row.pendingSaleId })}
                        onChanged={(posted) => { loadPending(); if (posted) load() }} />
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            items={visible}
            loading={loading}
            toRow={toRow}
            quantityLabel="Quantity"
            quantityHint="head and units sold"
            searchPlaceholder="Search customer, sale number or what was sold"
            extraFilters={extraFilters}
            onRangeChange={onRangeChange}
            loadInvoiceLines={async (s) => s.lines.map((l) => ({
              description: saleLineText(l), quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), total: Number(l.lineTotal),
            }))}
            pdf={{ title: "Livestock Sales", filename: "livestock-sales", headFillColor: [180, 83, 9] }}
            emptyTitle="No sales found"
            emptyText="Sales of animals, eggs, milk and stock appear here."
            renderCardActions={(s) => (
              <>
                {canPaySale(s) && (
                  <Button variant="outline" size="sm" className="h-10 w-full text-emerald-700 border-emerald-200 hover:bg-emerald-50" onClick={() => setPaySale(s)}>
                    <Wallet className="h-4 w-4 mr-2" /> Pay
                  </Button>
                )}
                <Button variant="outline" size="sm" className="h-10 w-full" onClick={() => setViewId(s.saleId)}>
                  <Eye className="h-4 w-4 mr-2" /> View
                </Button>
              </>
            )}
            renderCardActionsEnd={(s) => (
              <>
                {s.customerId != null && (
                  <Button variant="outline" size="sm" className="h-10 w-full" onClick={() => setHistorySale(s)}>
                    <History className="h-4 w-4 mr-2" /> Payments
                  </Button>
                )}
                <ViewImpactButton type="sale" id={s.saleId} label className="h-10 w-full border" />
                {s.status !== "Reversed" && canReverse && (
                  <Button variant="outline" size="sm" className="h-10 w-full text-red-600 border-red-200 hover:bg-red-50" onClick={() => { setReverseMode("reverse"); setReverseSale(s) }}>
                    <Undo2 className="h-4 w-4 mr-2" /> Reverse
                  </Button>
                )}
              </>
            )}
            renderTableActions={(s) => (
              <>
                {canPaySale(s) && (
                  <Button variant="ghost" size="sm" className="text-emerald-700 hover:bg-emerald-50"
                    onClick={() => setPaySale(s)} aria-label="Record payment" title={`Record payment · ${fmt(s.owed)} owed`}>
                    <Wallet className="h-4 w-4" />
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => setViewId(s.saleId)} aria-label="View" title="View sale">
                  <Eye className="h-4 w-4" />
                </Button>
                <ViewImpactButton type="sale" id={s.saleId} />
              </>
            )}
            renderTableActionsEnd={(s) => (
              <>
                {s.customerId != null && (
                  <Button variant="ghost" size="sm" onClick={() => setHistorySale(s)} aria-label="Payment history" title="Payment history">
                    <History className="h-4 w-4" />
                  </Button>
                )}
                {s.status !== "Reversed" && canReverse && (
                  <Button variant="ghost" size="sm" className="text-red-600 hover:bg-red-50" onClick={() => { setReverseMode("reverse"); setReverseSale(s) }} aria-label="Reverse" title="Reverse sale">
                    <Undo2 className="h-4 w-4" />
                  </Button>
                )}
              </>
            )}
          />
          <p className="mt-3 text-xs text-slate-500">
            Customers and who owes what: <Link href="/livestock-customer-balances" className="text-amber-700 hover:underline">Customer Balances</Link>.
          </p>
        </main>
      </div>

      <RecordPaymentDialog
        open={!!paySale}
        onOpenChange={(o) => { if (!o) setPaySale(null) }}
        module="livestock"
        side="customer"
        party={paySale ? asParty(paySale) : null}
        singleDocument={paySale ? asDocument(paySale) : null}
        cashAccounts={cashAccounts}
        sourceType="SaleEntry"
        onPosted={() => { setPaySale(null); load() }}
      />

      <PaymentHistoryDialog
        open={!!historySale}
        onOpenChange={(o) => { if (!o) setHistorySale(null) }}
        module="livestock"
        side="customer"
        partyName={historySale?.customerName ?? null}
        documentType="Sale"
        documentId={historySale?.saleId ?? null}
        canReverse={can("livestock.payments.reverse")}
        onReversed={() => { load() }}
      />

      <LivestockSaleDetailsDialog
        saleId={viewId}
        onOpenChange={(o) => { if (!o) setViewId(null) }}
        canReverse={canReverse}
        onReverse={(s) => { setViewId(null); setReverseMode("reverse"); setReverseSale(s) }}
        onCorrect={(s) => { setViewId(null); setReverseMode("correct"); setReverseSale(s) }}
        onChanged={load}
        onRepost={(id) => setNewSale({ copy: id })}
      />

      <LivestockReverseSaleDialog
        sale={reverseSale}
        mode={reverseMode}
        onOpenChange={(o) => { if (!o) setReverseSale(null) }}
        onReversed={() => { setReverseSale(null); load() }}
        onEnterAgain={(id) => setNewSale({ copy: id })}
      />

      <LivestockNewSaleDialog
        open={!!newSale}
        onOpenChange={(o) => { if (!o) setNewSale(null) }}
        start={newSale ?? {}}
        onDone={() => { load(); loadPending() }}
      />
    </div>
  )
}

export default function LivestockSalesPage() {
  return (
    <Suspense fallback={null}>
      <LivestockSalesContent />
    </Suspense>
  )
}
