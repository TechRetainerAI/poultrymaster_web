"use client"

// Generic Tax Management (migration 628-631).
// Full operational tax visibility with 8 tabs.

import { logoAndNameHtml } from "@/lib/company/logo"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { FitAmount } from "@/components/ui/fit-amount"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import {
  Calculator, Settings, TrendingUp, TrendingDown, Banknote, Receipt,
  FileText, History, CreditCard, ArrowUpCircle, ArrowDownCircle, Search, X, ChevronRight,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import {
  type CompanyTaxSettings, type TaxSummary, type TaxPaymentInput, type TaxReturnInput,
  type TaxCreditUtilizationInput, type TaxPaymentAllocationItem,
  getCompanyTaxSettings, getTaxSummary,
  getSalesTaxRegister, getPurchaseTaxRegister, getTaxLiabilities, getTaxCredits,
  getTaxPaymentsList, getTaxHistory, recordTaxPayment,
  getTaxAuthorities, getTaxRegistrations, type TaxAuthority, type TaxRegistration,
  getTaxReturns, upsertTaxReturn, fileTaxReturn, updateTaxReturnStatus,
  getTaxByProject, getPendingPayments,
  utilizeCredit, reverseUtilization, getCompatibleObligations,
  reversePayment, getPaymentDetails,
} from "@/lib/api/generic-tax"
import { listProjects, type GenericProject } from "@/lib/api/generic-projects"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import { fmtMoney as formatCompanyMoney } from "@/lib/currency"

function StatCard({ title, value, icon: Icon, description, variant = "default" }: {
  title: string; value: string; icon: any; description?: string
  variant?: "default" | "success" | "warning" | "danger"
}) {
  const colors = { default: "text-slate-600", success: "text-emerald-600", warning: "text-amber-600", danger: "text-red-600" }
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">{title}</span>
          <Icon className={`h-4 w-4 ${colors[variant]}`} />
        </div>
        <FitAmount max="1.5rem" className={`font-bold ${colors[variant]}`}>{value}</FitAmount>
        {description && <p className="text-xs text-slate-500 mt-1">{description}</p>}
      </CardContent>
    </Card>
  )
}

export default function GenericTaxManagementPage() {
  const router = useRouter()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const perms = usePermissions()
  const { toast } = useToast()
  const [tab, setTab] = useState("overview")
  const [settings, setSettings] = useState<CompanyTaxSettings | null>(null)
  const [summary, setSummary] = useState<TaxSummary | null>(null)
  const [loading, setLoading] = useState(true)

  // Tab data
  const [salesRegister, setSalesRegister] = useState<any[]>([])
  const [purchaseRegister, setPurchaseRegister] = useState<any[]>([])
  const [liabilities, setLiabilities] = useState<any[]>([])
  const [payments, setPayments] = useState<any[]>([])
  const [history, setHistory] = useState<any[]>([])
  const [returns, setReturns] = useState<any[]>([])
  const [taxByProject, setTaxByProject] = useState<any[]>([])
  const [pendingItems, setPendingItems] = useState<any[]>([])
  const [pendingSummary, setPendingSummary] = useState<{ totalObligations: number; totalSettled: number; totalCredits: number; netOutstanding: number; pendingCount: number } | null>(null)
  const [creditRecords, setCreditRecords] = useState<any[]>([])
  const [projects, setProjects] = useState<GenericProject[]>([])
  const { enabled: projectsEnabled } = useProjectsEnabled()

  // --- Filters ---
  const [filterSearch, setFilterSearch] = useState("")
  const [filterRecoverability, setFilterRecoverability] = useState("all")
  const [filterSource, setFilterSource] = useState("all")
  const [filterStatus, setFilterStatus] = useState("all")
  const [filterEntryType, setFilterEntryType] = useState("all")
  const [filterPaymentType, setFilterPaymentType] = useState("all")
  const [filterDateFrom, setFilterDateFrom] = useState("")
  const [filterDateTo, setFilterDateTo] = useState("")

  const clearFilters = () => {
    setFilterSearch(""); setFilterRecoverability("all"); setFilterSource("all")
    setFilterStatus("all"); setFilterEntryType("all"); setFilterPaymentType("all")
    setFilterDateFrom(""); setFilterDateTo("")
  }

  const hasFilters = filterSearch || filterRecoverability !== "all" || filterSource !== "all" || filterStatus !== "all" || filterEntryType !== "all" || filterPaymentType !== "all" || filterDateFrom || filterDateTo

  const matchDate = (dateStr: string | undefined) => {
    if (!dateStr) return true
    const d = dateStr.slice(0, 10)
    if (filterDateFrom && d < filterDateFrom) return false
    if (filterDateTo && d > filterDateTo) return false
    return true
  }

  // Filtered data
  const filteredSalesRegister = useMemo(() => salesRegister.filter(r => {
    if (!matchDate(r.sale_date)) return false
    if (filterSearch && !(r.receipt_number ?? "").toLowerCase().includes(filterSearch.toLowerCase()) && !(r.customer_name ?? "").toLowerCase().includes(filterSearch.toLowerCase()) && !(r.product_or_service ?? "").toLowerCase().includes(filterSearch.toLowerCase())) return false
    if (filterStatus !== "all" && r.payment_status !== filterStatus) return false
    return true
  }), [salesRegister, filterSearch, filterStatus, filterDateFrom, filterDateTo])

  const filteredPurchaseRegister = useMemo(() => purchaseRegister.filter(r => {
    if (!matchDate(r.transaction_date)) return false
    if (filterSearch && !(r.reference ?? "").toLowerCase().includes(filterSearch.toLowerCase()) && !(r.supplier_name ?? "").toLowerCase().includes(filterSearch.toLowerCase()) && !(r.product_or_expense ?? "").toLowerCase().includes(filterSearch.toLowerCase())) return false
    if (filterRecoverability !== "all" && r.recoverability !== filterRecoverability) return false
    if (filterSource !== "all" && r.source_type !== filterSource) return false
    return true
  }), [purchaseRegister, filterSearch, filterRecoverability, filterSource, filterDateFrom, filterDateTo])

  const filteredPayments = useMemo(() => payments.filter(r => {
    if (!matchDate(r.payment_date)) return false
    if (filterSearch && !(r.government_reference ?? "").toLowerCase().includes(filterSearch.toLowerCase()) && !(r.authority_name ?? "").toLowerCase().includes(filterSearch.toLowerCase())) return false
    if (filterPaymentType !== "all" && r.payment_type !== filterPaymentType) return false
    if (filterStatus !== "all" && r.status !== filterStatus) return false
    return true
  }), [payments, filterSearch, filterPaymentType, filterStatus, filterDateFrom, filterDateTo])

  const filteredHistory = useMemo(() => history.filter(r => {
    if (!matchDate(r.transaction_date)) return false
    if (filterSearch && !(r.description ?? "").toLowerCase().includes(filterSearch.toLowerCase())) return false
    if (filterEntryType !== "all" && r.entry_type !== filterEntryType) return false
    if (filterSource !== "all" && r.source_type !== filterSource) return false
    return true
  }), [history, filterSearch, filterEntryType, filterSource, filterDateFrom, filterDateTo])

  const filteredCredits = useMemo(() => creditRecords.filter(r => {
    if (!matchDate(r.transaction_date?.toString())) return false
    if (filterSearch && !(r.reference ?? "").toLowerCase().includes(filterSearch.toLowerCase())) return false
    if (filterSource !== "all" && r.source_type !== filterSource) return false
    const remaining = r.remaining ?? r.available ?? (r.original_credit - (r.utilized ?? 0) - (r.refunded ?? 0))
    const st = r.recovery_status ?? (remaining <= 0.005 ? "Fully Recovered" : (r.utilized ?? 0) > 0 ? "Partially Utilized" : "Available")
    if (filterStatus !== "all" && st !== filterStatus) return false
    return true
  }), [creditRecords, filterSearch, filterSource, filterStatus, filterDateFrom, filterDateTo])

  const filteredPending = useMemo(() => pendingItems.filter(r => {
    if (!matchDate(r.transactionDate)) return false
    if (filterSearch && !(r.reference ?? "").toLowerCase().includes(filterSearch.toLowerCase())) return false
    if (filterSource !== "all" && r.sourceType !== filterSource) return false
    return true
  }), [pendingItems, filterSearch, filterSource, filterDateFrom, filterDateTo])

  // 692: Bulk selection for pending payments
  const [selectedObligations, setSelectedObligations] = useState<Set<number>>(new Set())
  // Bulk selection for credits
  const [selectedCredits, setSelectedCredits] = useState<Set<number>>(new Set())
  // 692: Credit recovery dialog
  const [creditDialog, setCreditDialog] = useState(false)
  const [creditRecoverySource, setCreditRecoverySource] = useState<any>(null)
  const [creditRecoveryAmount, setCreditRecoveryAmount] = useState(0)
  const [compatibleObligations, setCompatibleObligations] = useState<any[]>([])
  const [selectedCreditTarget, setSelectedCreditTarget] = useState<any>(null)
  // 692: Payment detail dialog
  const [paymentDetailDialog, setPaymentDetailDialog] = useState(false)
  const [paymentDetail, setPaymentDetail] = useState<any>(null)
  // Expanded payments (for inline allocation view)
  const [expandedPayments, setExpandedPayments] = useState<Set<number>>(new Set())
  // Reversal dialog (replaces prompt())
  const [reversalDialog, setReversalDialog] = useState(false)
  const [reversalTarget, setReversalTarget] = useState<any>(null)
  const [reversalReason, setReversalReason] = useState("")

  // Return dialog
  const [returnDialog, setReturnDialog] = useState(false)
  const [returnForm, setReturnForm] = useState<Partial<TaxReturnInput>>({ adjustments: 0, openingCredits: 0 })

  // Record payment dialog
  const [payDialog, setPayDialog] = useState(false)
  const [payType, setPayType] = useState<"Payment" | "Refund">("Payment")
  const [payForm, setPayForm] = useState<Partial<TaxPaymentInput>>({ paymentType: "Payment", paymentAmount: 0, paymentDate: new Date().toISOString().slice(0, 10) })
  const [generateVatInvoice, setGenerateVatInvoice] = useState(true)
  const [authorities, setAuthorities] = useState<TaxAuthority[]>([])
  const [registrations, setRegistrations] = useState<TaxRegistration[]>([])
  const [cashAccounts, setCashAccounts] = useState<GenericCashAccount[]>([])
  const [saving, setSaving] = useState(false)

  const fmt = (n: number) => formatCompanyMoney(n)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard")
  }, [activeFarmType, router])

  const load = useCallback(async () => {
    if (!farmId) return
    setLoading(true)
    try {
      const [s, sum] = await Promise.all([
        getCompanyTaxSettings(farmId),
        getTaxSummary(farmId).catch(() => null),
      ])
      setSettings(s)
      setSummary(sum)
    } catch {}
    setLoading(false)
  }, [farmId])

  useEffect(() => { load() }, [load])

  // Load tab data on tab change
  useEffect(() => {
    if (!farmId) return
    const f = async () => {
      try {
        if (tab === "overview" && projectsEnabled) {
          getTaxByProject(farmId).then(setTaxByProject).catch(() => {})
          listProjects({}).then(r => setProjects((r as any)?.items ?? r ?? [])).catch(() => {})
        }
        if (tab === "sales-taxes") setSalesRegister(await getSalesTaxRegister(farmId))
        else if (tab === "purchase-taxes") setPurchaseRegister(await getPurchaseTaxRegister(farmId))
        else if (tab === "liabilities") setLiabilities(await getTaxLiabilities(farmId))
        else if (tab === "pending") getPendingPayments(farmId).then((r) => { setPendingItems(r.items ?? []); setPendingSummary(r.summary ?? null) }).catch(() => {})
        else if (tab === "credits") getTaxCredits(farmId).then((r) => setCreditRecords(r ?? [])).catch(() => setCreditRecords([]))
        else if (tab === "payments") setPayments(await getTaxPaymentsList(farmId))
        else if (tab === "returns") setReturns(await getTaxReturns(farmId))
        else if (tab === "history") setHistory(await getTaxHistory(farmId))
      } catch {}
    }
    f()
  }, [tab, farmId])

  // 692: Track which obligations are being paid in this payment
  const [payAllocations, setPayAllocations] = useState<{ ledgerId: number; reference: string; originalTax: number; remaining: number; amount: number }[]>([])

  const openPayDialog = (type: "Payment" | "Refund", prefillAmount?: number, obligations?: any[]) => {
    setPayType(type)
    // Build allocations from obligations (if paying specific ones)
    const allocs = (obligations ?? []).filter((o: any) => (o.remainingOutstanding ?? o.originalTax) > 0).map((o: any) => ({
      ledgerId: o.ledgerId,
      reference: o.reference,
      originalTax: o.originalTax,
      remaining: o.remainingOutstanding ?? o.originalTax,
      amount: o.remainingOutstanding ?? o.originalTax,
    }))
    setPayAllocations(allocs)
    const totalFromAllocs = allocs.reduce((s: number, a: any) => s + a.amount, 0)
    const amount = allocs.length > 0 ? totalFromAllocs : (prefillAmount ?? (type === "Payment" ? (summary?.outstandingPayable ?? 0) : 0))
    setPayForm({ paymentType: type, paymentAmount: amount > 0 ? amount : 0, paymentDate: new Date().toISOString().slice(0, 10), paymentMethod: "Bank" })
    if (authorities.length === 0 && farmId) {
      Promise.all([getTaxAuthorities(farmId), getTaxRegistrations(farmId), getCashAccounts()]).then(([a, r, ca]) => {
        setAuthorities(a); setRegistrations(r); setCashAccounts(ca)
        const first = ca.find((c) => c.isActive)
        if (first) setPayForm((f) => ({ ...f, genericCashAccountId: first.genericCashAccountId }))
      }).catch(() => {})
    } else {
      const first = cashAccounts.find((c) => c.isActive)
      if (first) setPayForm((f) => ({ ...f, genericCashAccountId: first.genericCashAccountId }))
    }
    // Pre-fill authority if all obligations are for the same authority
    if (allocs.length > 0 && obligations) {
      const authorityId = obligations[0]?.taxAuthorityId
      if (authorityId && obligations.every((o: any) => o.taxAuthorityId === authorityId)) {
        setPayForm((f) => ({ ...f, taxAuthorityId: authorityId }))
      }
      const notes = allocs.map((a: any) => a.reference).join(", ")
      setPayForm((f) => ({ ...f, notes: `Payment for: ${notes}` }))
    }
    setPayDialog(true)
  }

  const handleRecordPayment = async () => {
    if (!payForm.paymentAmount || payForm.paymentAmount <= 0) return
    setSaving(true)
    try {
      // 692: Build allocation items if we have specific obligations
      const allocations: TaxPaymentAllocationItem[] | undefined = payAllocations.length > 0
        ? payAllocations.filter(a => a.amount > 0).map(a => ({ ledgerId: a.ledgerId, amount: a.amount }))
        : undefined

      await recordTaxPayment(farmId, {
        paymentType: payType,
        taxAuthorityId: payForm.taxAuthorityId ? Number(payForm.taxAuthorityId) : null,
        taxRegistrationId: payForm.taxRegistrationId ? Number(payForm.taxRegistrationId) : null,
        reportingPeriodStart: payForm.reportingPeriodStart || null,
        reportingPeriodEnd: payForm.reportingPeriodEnd || null,
        paymentAmount: payForm.paymentAmount!,
        paymentDate: payForm.paymentDate!,
        paymentMethod: payForm.paymentMethod || null,
        genericCashAccountId: payForm.genericCashAccountId ? Number(payForm.genericCashAccountId) : null,
        governmentReference: payForm.governmentReference || null,
        notes: payForm.notes || null,
        allocations,
      })
      toast({ title: payType === "Refund" ? "Tax refund recorded" : "Tax payment recorded" })

      // Generate VAT invoice in a print window
      if (generateVatInvoice && payForm.paymentAmount > 0) {
        const auth = authorities.find(a => a.genericTaxAuthorityId === Number(payForm.taxAuthorityId))
        const reg = registrations.find(r => r.genericTaxRegistrationId === Number(payForm.taxRegistrationId))
        const cashAcc = cashAccounts.find(a => a.genericCashAccountId === Number(payForm.genericCashAccountId))
        const invoiceNo = `VAT-${payForm.paymentDate?.replace(/-/g, "")}-${String(Date.now()).slice(-6)}`
        const w = window.open("", "_blank", "width=800,height=600")
        if (w) {
          w.document.write(`<!DOCTYPE html><html><head><title>VAT Invoice ${invoiceNo}</title><style>
            body{font-family:Arial,sans-serif;padding:40px;color:#333}
            .header{text-align:center;border-bottom:2px solid #333;padding-bottom:16px;margin-bottom:24px}
            .header h1{margin:0;font-size:24px} .header h2{margin:4px 0;font-size:14px;color:#666}
            .details{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:24px}
            .detail-box{border:1px solid #ddd;border-radius:4px;padding:12px}
            .detail-box h3{margin:0 0 8px;font-size:12px;text-transform:uppercase;color:#666}
            .detail-box p{margin:2px 0;font-size:13px}
            table{width:100%;border-collapse:collapse;margin:20px 0}
            th,td{border:1px solid #ddd;padding:8px 12px;text-align:left}
            th{background:#f5f5f5;font-size:12px;text-transform:uppercase}
            .total-row td{font-weight:bold;font-size:15px;border-top:2px solid #333}
            .footer{margin-top:32px;text-align:center;font-size:11px;color:#999}
            @media print{body{padding:20px} .no-print{display:none}}
          </style></head><body>
            <div class="header">
              ${logoAndNameHtml()}<h1>VAT INVOICE</h1>
              <h2>Tax ${payType} Documentation</h2>
            </div>
            <div class="details">
              <div class="detail-box">
                <h3>Invoice Details</h3>
                <p><strong>Invoice No:</strong> ${invoiceNo}</p>
                <p><strong>Date:</strong> ${payForm.paymentDate}</p>
                <p><strong>Type:</strong> Tax ${payType}</p>
                <p><strong>Method:</strong> ${payForm.paymentMethod || "—"}</p>
                ${payForm.governmentReference ? `<p><strong>Govt Reference:</strong> ${payForm.governmentReference}</p>` : ""}
              </div>
              <div class="detail-box">
                <h3>Tax Authority</h3>
                <p><strong>Authority:</strong> ${auth?.authorityName || "—"}</p>
                <p><strong>Registration:</strong> ${reg?.registrationNumber || "—"}</p>
                ${payForm.reportingPeriodStart ? `<p><strong>Period:</strong> ${payForm.reportingPeriodStart} to ${payForm.reportingPeriodEnd || "—"}</p>` : ""}
                <p><strong>Cash Account:</strong> ${cashAcc?.accountName || "—"}</p>
              </div>
            </div>
            <table>
              <thead><tr><th>Description</th><th style="text-align:right">Amount</th></tr></thead>
              <tbody>
                <tr><td>Tax ${payType} to ${auth?.authorityName || "Tax Authority"}</td><td style="text-align:right">${fmt(payForm.paymentAmount)}</td></tr>
                ${payForm.notes ? `<tr><td colspan="2" style="font-size:12px;color:#666">Notes: ${payForm.notes}</td></tr>` : ""}
                <tr class="total-row"><td>Total ${payType}</td><td style="text-align:right">${fmt(payForm.paymentAmount)}</td></tr>
              </tbody>
            </table>
            <div class="footer">
              <p>This is a computer-generated VAT invoice. Generated on ${new Date().toLocaleString()}</p>
            </div>
            <div class="no-print" style="text-align:center;margin-top:20px">
              <button onclick="window.print()" style="padding:8px 24px;background:#059669;color:white;border:none;border-radius:4px;cursor:pointer;font-size:14px">Print Invoice</button>
            </div>
          </body></html>`)
          w.document.close()
        }
      }

      setPayDialog(false)
      load()
      setPayments(await getTaxPaymentsList(farmId).catch(() => []))
      // Refresh pending items if on pending tab
      if (tab === "pending") {
        getPendingPayments(farmId).then((r) => { setPendingItems(r.items ?? []); setPendingSummary(r.summary ?? null) }).catch(() => {})
      }
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" })
    }
    setSaving(false)
  }

  if (perms.isLoading || loading) return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-6"><p className="text-slate-500">Loading...</p></main>
      </div>
    </div>
  )

  const taxEnabled = settings?.taxEnabled ?? false

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <Calculator className="h-6 w-6 text-emerald-600" /> Tax Management
              </h1>
              <p className="text-sm text-slate-500 mt-1">Track taxes charged, paid on purchases, recoverable credits, outstanding liabilities, government payments and tax returns.</p>
            </div>
            <div className="flex gap-2 shrink-0">
              <Button variant="outline" size="sm" onClick={() => openPayDialog("Payment")}><Banknote className="h-4 w-4 mr-1" /> Record Tax Payment</Button>
              <Button variant="outline" size="sm" onClick={() => openPayDialog("Refund")}><ArrowDownCircle className="h-4 w-4 mr-1" /> Record Tax Refund</Button>
              <Button variant="outline" size="sm" asChild><Link href="/generic-tax-settings"><Settings className="h-4 w-4 mr-1" /> Tax Settings</Link></Button>
            </div>
          </div>

          {!taxEnabled && (
            <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-center justify-between">
              <p className="text-sm text-amber-800">Automated tax calculations are disabled. You can still manage taxes manually. <Link href="/generic-tax-settings" className="underline font-medium">Enable in Tax Settings</Link></p>
            </div>
          )}
            <Tabs value={tab} onValueChange={v => { setTab(v); clearFilters() }}>
              <TabsList className="flex gap-0.5 bg-white border border-slate-200 p-1 rounded-lg shadow-sm h-auto overflow-x-auto w-full">
                <TabsTrigger value="overview" className="data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-md px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap">Overview</TabsTrigger>
                <TabsTrigger value="sales-taxes" className="data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-md px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap">Sales Taxes</TabsTrigger>
                <TabsTrigger value="purchase-taxes" className="data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-md px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap">Purchase & Expense Taxes</TabsTrigger>
                <TabsTrigger value="liabilities" className="data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-md px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap">Tax Liabilities</TabsTrigger>
                <TabsTrigger value="pending" className="data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-md px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap">Pending Payments</TabsTrigger>
                <TabsTrigger value="credits" className="data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-md px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap">Credits & Refunds</TabsTrigger>
                <TabsTrigger value="payments" className="data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-md px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap">Tax Payments</TabsTrigger>
                <TabsTrigger value="returns" className="data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-md px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap">Tax Returns</TabsTrigger>
                <TabsTrigger value="history" className="data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-md px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap">History</TabsTrigger>
              </TabsList>

              {/* ============ OVERVIEW ============ */}
              <TabsContent value="overview">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                  <StatCard title="Tax Charged on Sales" value={fmt(summary?.outputTaxCharged ?? 0)} icon={ArrowUpCircle} description="Output tax from approved sales" />
                  <StatCard title="Tax Actually Collected" value={fmt(summary?.outputTaxCollected ?? 0)} icon={Banknote} variant="success" description="Tax received from customers" />
                  <StatCard title="Purchase Tax Incurred" value={fmt(summary?.purchaseTaxIncurred ?? 0)} icon={ArrowDownCircle} description="Input tax on purchases & expenses" />
                  <StatCard title="Recoverable Tax" value={fmt(summary?.recoverableTax ?? 0)} icon={CreditCard} variant="success" description="Eligible for recovery" />
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                  <StatCard title="Non-Recoverable Tax" value={fmt(summary?.nonRecoverableTax ?? 0)} icon={TrendingDown} variant="warning" description="Included in costs" />
                  <StatCard title="Tax Payments Made" value={fmt(summary?.taxPaymentsMade ?? 0)} icon={Receipt} description="Paid to government" />
                  <StatCard title="Outstanding Payable" value={fmt(summary?.outstandingPayable ?? 0)} icon={TrendingUp} variant="danger" description="Net owed to government" />
                  <StatCard title="Available Credits" value={fmt(summary?.availableCredits ?? 0)} icon={CreditCard} variant="success" description="For offset or refund" />
                </div>

                {projectsEnabled && taxByProject.length > 0 && (
                  <Card>
                    <CardHeader><CardTitle>Tax Contribution by Project</CardTitle></CardHeader>
                    <CardContent className="p-0">
                      <Table>
                        <TableHeader><TableRow>
                          <TableHead>Project</TableHead>
                          <TableHead className="text-right">Output Tax</TableHead>
                          <TableHead className="text-right">Eligible Input Tax</TableHead>
                          <TableHead className="text-right">Net Tax Contribution</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {taxByProject.map((r: any, i: number) => (
                            <TableRow key={i}>
                              <TableCell className="font-medium">{r.project_name || "General"}</TableCell>
                              <TableCell className="text-right">{fmt(r.output_tax)}</TableCell>
                              <TableCell className="text-right">{fmt(r.eligible_input_tax)}</TableCell>
                              <TableCell className={`text-right font-bold ${r.net_tax_contribution < 0 ? "text-emerald-600" : ""}`}>{fmt(r.net_tax_contribution)}</TableCell>
                            </TableRow>
                          ))}
                          <TableRow className="bg-slate-50 font-bold">
                            <TableCell>Entire Company</TableCell>
                            <TableCell className="text-right">{fmt(taxByProject.reduce((s: number, r: any) => s + (r.output_tax || 0), 0))}</TableCell>
                            <TableCell className="text-right">{fmt(taxByProject.reduce((s: number, r: any) => s + (r.eligible_input_tax || 0), 0))}</TableCell>
                            <TableCell className="text-right">{fmt(taxByProject.reduce((s: number, r: any) => s + (r.net_tax_contribution || 0), 0))}</TableCell>
                          </TableRow>
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                )}
              </TabsContent>

              {/* ============ SALES TAXES ============ */}
              <TabsContent value="sales-taxes">
                <Card>
                  <CardHeader>
                    <div className="flex flex-col gap-3">
                      <CardTitle>Sales Tax Register</CardTitle>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[180px] max-w-xs">
                          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-slate-400" />
                          <Input placeholder="Search receipt, customer, product..." value={filterSearch} onChange={e => setFilterSearch(e.target.value)} className="pl-8 h-9 text-sm" />
                        </div>
                        <Input type="date" value={filterDateFrom} onChange={e => setFilterDateFrom(e.target.value)} className="h-9 w-[140px] text-sm" placeholder="From" />
                        <Input type="date" value={filterDateTo} onChange={e => setFilterDateTo(e.target.value)} className="h-9 w-[140px] text-sm" placeholder="To" />
                        <Select value={filterStatus} onValueChange={setFilterStatus}>
                          <SelectTrigger className="h-9 w-[130px] text-sm"><SelectValue placeholder="Status" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Statuses</SelectItem>
                            <SelectItem value="Paid">Paid</SelectItem>
                            <SelectItem value="Partial">Partial</SelectItem>
                            <SelectItem value="Unpaid">Unpaid</SelectItem>
                          </SelectContent>
                        </Select>
                        {hasFilters && <Button variant="ghost" size="sm" onClick={clearFilters} className="h-9 text-xs"><X className="h-3.5 w-3.5 mr-1" />Clear</Button>}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {filteredSalesRegister.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">{salesRegister.length === 0 ? "No taxable sales recorded yet." : "No sales match the current filters."}</p>
                    ) : (
                      <Table>
                        <TableHeader><TableRow>
                          <TableHead>Date</TableHead><TableHead>Receipt</TableHead><TableHead>Customer</TableHead>
                          <TableHead>Product/Service</TableHead><TableHead>Tax Method</TableHead><TableHead className="text-right">Rate</TableHead>
                          <TableHead className="text-right">Taxable</TableHead><TableHead className="text-right">Tax</TableHead>
                          <TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {filteredSalesRegister.map((r, i) => (
                            <TableRow key={i}>
                              <TableCell className="text-sm">{r.sale_date}</TableCell>
                              <TableCell className="text-sm"><Link href={`/generic-sales/${r.sale_id}`} className="text-blue-600 hover:underline font-medium">{r.receipt_number || `#${r.sale_id}`}</Link></TableCell>
                              <TableCell className="text-sm">{r.customer_name}</TableCell>
                              <TableCell className="text-sm">{r.product_or_service}</TableCell>
                              <TableCell><Badge variant={r.tax_calc_method === "Inclusive" ? "outline" : "secondary"}>{r.tax_calc_method || (r.tax_inclusive ? "Inclusive" : "Exclusive")}</Badge></TableCell>
                              <TableCell className="text-sm text-right">{r.tax_rate}%</TableCell>
                              <TableCell className="text-sm text-right">{fmt(r.taxable_amount)}</TableCell>
                              <TableCell className="text-sm text-right font-medium">{fmt(r.tax_amount)}</TableCell>
                              <TableCell className="text-sm text-right">{fmt(r.total_amount)}</TableCell>
                              <TableCell><Badge variant={r.status === "Returned" ? "outline" : r.payment_status === "Paid" ? "default" : "secondary"}>{r.status === "Returned" ? "Returned" : r.payment_status}</Badge></TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>

              {/* ============ PURCHASE & EXPENSE TAXES ============ */}
              <TabsContent value="purchase-taxes">
                <Card>
                  <CardHeader>
                    <div className="flex flex-col gap-3">
                      <CardTitle>Purchase & Expense Tax Register</CardTitle>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[180px] max-w-xs">
                          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-slate-400" />
                          <Input placeholder="Search reference, supplier, product..." value={filterSearch} onChange={e => setFilterSearch(e.target.value)} className="pl-8 h-9 text-sm" />
                        </div>
                        <Input type="date" value={filterDateFrom} onChange={e => setFilterDateFrom(e.target.value)} className="h-9 w-[140px] text-sm" />
                        <Input type="date" value={filterDateTo} onChange={e => setFilterDateTo(e.target.value)} className="h-9 w-[140px] text-sm" />
                        <Select value={filterSource} onValueChange={setFilterSource}>
                          <SelectTrigger className="h-9 w-[130px] text-sm"><SelectValue placeholder="Source" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Sources</SelectItem>
                            <SelectItem value="Purchase">Purchase</SelectItem>
                            <SelectItem value="Expense">Expense</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select value={filterRecoverability} onValueChange={setFilterRecoverability}>
                          <SelectTrigger className="h-9 w-[170px] text-sm"><SelectValue placeholder="Recovery" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Recovery</SelectItem>
                            <SelectItem value="FullyRecoverable">Fully Recoverable</SelectItem>
                            <SelectItem value="NonRecoverable">Non-Recoverable</SelectItem>
                            <SelectItem value="PartiallyRecoverable">Partially Recoverable</SelectItem>
                          </SelectContent>
                        </Select>
                        {hasFilters && <Button variant="ghost" size="sm" onClick={clearFilters} className="h-9 text-xs"><X className="h-3.5 w-3.5 mr-1" />Clear</Button>}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {filteredPurchaseRegister.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">{purchaseRegister.length === 0 ? "No taxable purchases or expenses recorded yet." : "No records match the current filters."}</p>
                    ) : (
                      <Table>
                        <TableHeader><TableRow>
                          <TableHead>Date</TableHead><TableHead>Source</TableHead><TableHead>Reference</TableHead>
                          <TableHead>Supplier</TableHead><TableHead>Product/Expense</TableHead>
                          <TableHead>Tax Method</TableHead><TableHead className="text-right">Rate</TableHead>
                          <TableHead className="text-right">Taxable</TableHead><TableHead className="text-right">Tax</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                          <TableHead className="text-right">Recoverable</TableHead><TableHead className="text-right">Non-Recoverable</TableHead>
                          <TableHead>Recovery</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {filteredPurchaseRegister.map((r, i) => (
                            <TableRow key={i}>
                              <TableCell className="text-sm">{r.transaction_date}</TableCell>
                              <TableCell><Badge variant="outline">{r.source_type}</Badge></TableCell>
                              <TableCell className="text-sm">
                                {r.source_type === "Purchase" ? (
                                  <Link href={`/generic-purchases/${r.source_id}`} className="text-blue-600 hover:underline font-medium">{r.reference || `#${r.source_id}`}</Link>
                                ) : r.source_type === "Expense" ? (
                                  <Link href={`/generic-expenses`} className="text-blue-600 hover:underline font-medium">{r.reference || `#${r.source_id}`}</Link>
                                ) : (
                                  <span>{r.reference || `#${r.source_id}`}</span>
                                )}
                              </TableCell>
                              <TableCell className="text-sm">{r.supplier_name}</TableCell>
                              <TableCell className="text-sm">{r.product_or_expense}</TableCell>
                              <TableCell><Badge variant={r.tax_calc_method === "Inclusive" ? "outline" : "secondary"}>{r.tax_calc_method || (r.tax_inclusive ? "Inclusive" : "Exclusive")}</Badge></TableCell>
                              <TableCell className="text-sm text-right">{r.tax_rate}%</TableCell>
                              <TableCell className="text-sm text-right">{fmt(r.taxable_amount)}</TableCell>
                              <TableCell className="text-sm text-right font-medium">{fmt(r.tax_amount)}</TableCell>
                              <TableCell className="text-sm text-right">{fmt(r.total_amount)}</TableCell>
                              <TableCell className="text-sm text-right text-emerald-600">{fmt(r.recoverable_amount)}</TableCell>
                              <TableCell className="text-sm text-right text-amber-600">{fmt(r.nonrecoverable_amount)}</TableCell>
                              <TableCell><Badge variant={r.recoverability === "FullyRecoverable" ? "default" : r.recoverability === "NonRecoverable" ? "secondary" : "outline"}>{r.recoverability}</Badge></TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>

              {/* ============ TAX LIABILITIES ============ */}
              <TabsContent value="liabilities">
                <div className="space-y-6">
                  {/* 6 Summary Cards with tooltips */}
                  {(() => {
                    const outputTax = liabilities.filter((r) => r.entry_type === "OutputTax" || r.entry_type === "OutputTaxReversal" || r.entry_type === "OpeningLiability").reduce((s, r) => s + (r.net_amount || 0), 0)
                    const inputCredits = liabilities.filter((r) => r.entry_type === "InputTaxCredit" || r.entry_type === "OpeningCredit").reduce((s, r) => s + (r.net_amount || 0), 0)
                    const inputTaxTotal = liabilities.filter((r) => r.entry_type === "InputTax").reduce((s, r) => s + (r.net_amount || 0), 0)
                    const grossPayments = liabilities.filter((r) => r.entry_type === "TaxPayment").reduce((s, r) => s + Math.abs(r.net_amount || 0), 0)
                    const reversals = liabilities.filter((r) => r.entry_type === "TaxPaymentReversal").reduce((s, r) => s + (r.net_amount || 0), 0)
                    const netPayments = Math.max(grossPayments - Math.abs(reversals), 0)
                    const creditUtilizations = liabilities.filter((r) => r.entry_type === "CreditUtilization").reduce((s, r) => s + Math.abs(r.net_amount || 0), 0)
                    const availableCredits = Math.max(Math.abs(inputCredits) - creditUtilizations, 0)
                    const outstandingLiability = Math.max(outputTax - Math.abs(inputCredits) - grossPayments + Math.abs(reversals), 0)
                    const netPayable = Math.max(outstandingLiability - availableCredits, 0)
                    const refunds = liabilities.filter((r) => r.entry_type === "TaxRefund").reduce((s, r) => s + Math.abs(r.net_amount || 0), 0)
                    return liabilities.length > 0 ? (
                      <>
                        {/* Summary Cards */}
                        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                          <div className="group relative">
                            <Card className="border-l-4 border-l-red-500">
                              <CardContent className="p-4">
                                <span className="text-xs font-medium text-slate-500 uppercase tracking-wide flex items-center gap-1">Output Tax Charged <ArrowUpCircle className="h-3.5 w-3.5 text-red-500" /></span>
                                <FitAmount max="1.25rem" className="font-bold text-red-600 mt-1">{fmt(outputTax)}</FitAmount>
                                <p className="text-xs text-slate-400 mt-1">Tax collected from sales</p>
                              </CardContent>
                            </Card>
                            <div className="absolute z-10 invisible group-hover:visible bg-slate-900 text-white text-xs rounded-lg p-3 w-64 top-full mt-1 left-0 shadow-xl">
                              Tax generated from approved sales transactions. This is the total amount owed to the government from sales activities.
                            </div>
                          </div>
                          <div className="group relative">
                            <Card className="border-l-4 border-l-blue-500">
                              <CardContent className="p-4">
                                <span className="text-xs font-medium text-slate-500 uppercase tracking-wide flex items-center gap-1">Total Input Tax <ArrowDownCircle className="h-3.5 w-3.5 text-blue-500" /></span>
                                <FitAmount max="1.25rem" className="font-bold text-blue-600 mt-1">{fmt(Math.abs(inputTaxTotal) || Math.abs(inputCredits))}</FitAmount>
                                <p className="text-xs text-slate-400 mt-1">Tax paid on purchases</p>
                              </CardContent>
                            </Card>
                            <div className="absolute z-10 invisible group-hover:visible bg-slate-900 text-white text-xs rounded-lg p-3 w-64 top-full mt-1 left-0 shadow-xl">
                              Tax incurred on purchases and expenses. Ordinary supplier-charged taxes are not additional direct government tax liabilities.
                            </div>
                          </div>
                          <div className="group relative">
                            <Card className="border-l-4 border-l-emerald-500">
                              <CardContent className="p-4">
                                <span className="text-xs font-medium text-slate-500 uppercase tracking-wide flex items-center gap-1">Available Tax Credits <CreditCard className="h-3.5 w-3.5 text-emerald-500" /></span>
                                <FitAmount max="1.25rem" className="font-bold text-emerald-600 mt-1">{fmt(availableCredits)}</FitAmount>
                                <p className="text-xs text-slate-400 mt-1">Eligible for offset or refund</p>
                              </CardContent>
                            </Card>
                            <div className="absolute z-10 invisible group-hover:visible bg-slate-900 text-white text-xs rounded-lg p-3 w-64 top-full mt-1 left-0 shadow-xl">
                              Recoverable input tax that has not already been applied, refunded, reserved, or otherwise made unavailable.
                            </div>
                          </div>
                          <div className="group relative">
                            <Card className="border-l-4 border-l-slate-400">
                              <CardContent className="p-4">
                                <span className="text-xs font-medium text-slate-500 uppercase tracking-wide flex items-center gap-1">Gross Tax Payments <Receipt className="h-3.5 w-3.5 text-slate-500" /></span>
                                <FitAmount max="1.25rem" className="font-bold text-slate-700 mt-1">{fmt(grossPayments)}</FitAmount>
                                <p className="text-xs text-slate-400 mt-1">Total recorded payments</p>
                              </CardContent>
                            </Card>
                            <div className="absolute z-10 invisible group-hover:visible bg-slate-900 text-white text-xs rounded-lg p-3 w-64 top-full mt-1 left-0 shadow-xl">
                              Total tax payments recorded to the government, before accounting for any payment reversals.
                            </div>
                          </div>
                          <div className="group relative">
                            <Card className="border-l-4 border-l-teal-500">
                              <CardContent className="p-4">
                                <span className="text-xs font-medium text-slate-500 uppercase tracking-wide flex items-center gap-1">Net Tax Payments <Banknote className="h-3.5 w-3.5 text-teal-500" /></span>
                                <FitAmount max="1.25rem" className="font-bold text-teal-600 mt-1">{fmt(netPayments)}</FitAmount>
                                <p className="text-xs text-slate-400 mt-1">Payments after reversals</p>
                              </CardContent>
                            </Card>
                            <div className="absolute z-10 invisible group-hover:visible bg-slate-900 text-white text-xs rounded-lg p-3 w-64 top-full mt-1 left-0 shadow-xl">
                              Effective government payments after accounting for applicable payment reversals. Gross payments minus reversed payments.
                            </div>
                          </div>
                          <div className="group relative">
                            <Card className={`border-l-4 ${netPayable > 0 ? "border-l-amber-500" : "border-l-emerald-500"}`}>
                              <CardContent className="p-4">
                                <span className="text-xs font-medium text-slate-500 uppercase tracking-wide flex items-center gap-1">Estimated Net Payable <Calculator className={`h-3.5 w-3.5 ${netPayable > 0 ? "text-amber-500" : "text-emerald-500"}`} /></span>
                                <FitAmount max="1.25rem" className={`font-bold mt-1 ${netPayable > 0 ? "text-amber-600" : "text-emerald-600"}`}>{fmt(netPayable)}</FitAmount>
                                <p className="text-xs text-slate-400 mt-1">Outstanding after credits</p>
                              </CardContent>
                            </Card>
                            <div className="absolute z-10 invisible group-hover:visible bg-slate-900 text-white text-xs rounded-lg p-3 w-64 top-full mt-1 right-0 shadow-xl">
                              The estimated cash payment still required after considering eligible available tax credits. Outstanding liability minus available credits.
                            </div>
                          </div>
                        </div>

                        {/* Tax Settlement Breakdown */}
                        <Card>
                          <CardHeader className="pb-3">
                            <CardTitle className="text-base font-semibold text-slate-800">Tax Settlement Breakdown</CardTitle>
                            <p className="text-xs text-slate-500">Transparent calculation of your current tax position</p>
                          </CardHeader>
                          <CardContent>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                              <div className="space-y-3">
                                <h4 className="text-xs font-semibold text-slate-600 uppercase tracking-wider">Tax Obligations</h4>
                                <div className="space-y-2 text-sm">
                                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                                    <span className="text-slate-600">Original tax obligations (Output Tax)</span>
                                    <span className="font-medium">{fmt(outputTax)}</span>
                                  </div>
                                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                                    <span className="text-slate-600">Tax obligation reversals</span>
                                    <span className="font-medium text-amber-600">−{fmt(0)}</span>
                                  </div>
                                  <div className="flex justify-between py-1.5 bg-slate-50 px-2 rounded font-semibold">
                                    <span className="text-slate-800">Effective tax obligations</span>
                                    <span>{fmt(outputTax)}</span>
                                  </div>
                                </div>
                              </div>
                              <div className="space-y-3">
                                <h4 className="text-xs font-semibold text-slate-600 uppercase tracking-wider">Settlements & Offsets</h4>
                                <div className="space-y-2 text-sm">
                                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                                    <span className="text-slate-600">Gross tax payments</span>
                                    <span className="font-medium text-emerald-600">−{fmt(grossPayments)}</span>
                                  </div>
                                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                                    <span className="text-slate-600">Tax payment reversals</span>
                                    <span className="font-medium text-amber-600">+{fmt(Math.abs(reversals))}</span>
                                  </div>
                                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                                    <span className="text-slate-600">Net allocated tax payments</span>
                                    <span className="font-medium">−{fmt(netPayments)}</span>
                                  </div>
                                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                                    <span className="text-slate-600">Tax credits applied</span>
                                    <span className="font-medium text-emerald-600">−{fmt(creditUtilizations)}</span>
                                  </div>
                                  {refunds > 0 && (
                                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                                      <span className="text-slate-600">Tax refunds received</span>
                                      <span className="font-medium text-emerald-600">{fmt(refunds)}</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                            <div className="mt-4 pt-4 border-t-2 border-slate-200 space-y-2">
                              <div className="flex justify-between text-sm py-1">
                                <span className="font-semibold text-slate-700">Outstanding tax liability</span>
                                <span className={`font-bold ${outstandingLiability > 0 ? "text-red-600" : "text-emerald-600"}`}>{fmt(outstandingLiability)}</span>
                              </div>
                              <div className="flex justify-between text-sm py-1">
                                <span className="text-slate-600">Additional eligible credits available</span>
                                <span className="font-medium text-emerald-600">−{fmt(availableCredits)}</span>
                              </div>
                              <div className="flex justify-between py-2 bg-slate-50 px-3 rounded-lg text-base">
                                <span className="font-bold text-slate-900">Estimated Net Tax Payable</span>
                                <span className={`font-bold text-lg ${netPayable > 0 ? "text-amber-600" : "text-emerald-600"}`}>{fmt(netPayable)}</span>
                              </div>
                              {availableCredits > netPayable && netPayable === 0 && (
                                <div className="flex justify-between text-sm py-1">
                                  <span className="text-slate-600">Remaining excess tax credits</span>
                                  <span className="font-medium text-blue-600">{fmt(availableCredits - outstandingLiability)}</span>
                                </div>
                              )}
                            </div>
                          </CardContent>
                        </Card>
                      </>
                    ) : null
                  })()}

                  {/* Tax Activity Summary Table */}
                  <Card>
                    <CardHeader className="flex flex-row items-center justify-between">
                      <div>
                        <CardTitle className="text-base font-semibold">Tax Activity Summary</CardTitle>
                        <p className="text-xs text-slate-500 mt-1">Breakdown of all tax activities by type</p>
                      </div>
                      {(summary?.outstandingPayable ?? 0) > 0 && (
                        <Button size="sm" onClick={() => openPayDialog("Payment")} className="bg-emerald-600 hover:bg-emerald-700">
                          <Banknote className="h-4 w-4 mr-1" /> Pay Tax ({fmt(summary?.outstandingPayable ?? 0)})
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="p-0">
                      {liabilities.length === 0 ? (
                        <p className="text-sm text-slate-500 text-center py-8">No tax activities recorded yet.</p>
                      ) : (
                        <Table>
                          <TableHeader><TableRow className="bg-slate-50">
                            <TableHead className="font-semibold">Tax Activity Type</TableHead>
                            <TableHead className="text-right font-semibold">Amount</TableHead>
                            <TableHead className="text-right font-semibold">Financial Impact</TableHead>
                            <TableHead className="text-right font-semibold">Records</TableHead>
                          </TableRow></TableHeader>
                          <TableBody>
                            {liabilities.map((r, i) => {
                              const label: Record<string, string> = {
                                InputTax: "Purchase & Expense Taxes",
                                InputTaxCredit: "Recoverable Input Tax",
                                OutputTax: "Sales Taxes (Output Tax)",
                                OutputTaxReversal: "Tax on Returned Sales",
                                TaxPayment: "Government Tax Payments",
                                TaxPaymentReversal: "Reversed Tax Payments",
                                TaxRefund: "Tax Refunds Received",
                                CreditUtilization: "Tax Credit Applications",
                                OpeningLiability: "Opening Tax Liability",
                                OpeningCredit: "Opening Tax Credit",
                                RecoverableTax: "Recoverable Tax",
                              }
                              const colorMap: Record<string, string> = {
                                OutputTax: "text-red-600",
                                OutputTaxReversal: "text-emerald-600",
                                InputTaxCredit: "text-emerald-600",
                                TaxPayment: "text-emerald-600",
                                TaxPaymentReversal: "text-amber-600",
                                TaxRefund: "text-emerald-600",
                                CreditUtilization: "text-blue-600",
                                InputTax: "text-slate-600",
                                OpeningLiability: "text-red-600",
                                OpeningCredit: "text-emerald-600",
                              }
                              const impactLabel = r.net_amount > 0 ? "Increases liability" : r.net_amount < 0 ? "Reduces liability" : "Neutral"
                              const impactColor = r.net_amount > 0 ? "text-red-500" : r.net_amount < 0 ? "text-emerald-500" : "text-slate-400"
                              return (
                                <TableRow key={i} className="hover:bg-slate-50 cursor-pointer transition-colors">
                                  <TableCell className="font-medium">{label[r.entry_type] ?? r.entry_type}</TableCell>
                                  <TableCell className={`text-right font-semibold ${colorMap[r.entry_type] ?? ""}`}>{fmt(Math.abs(r.net_amount))}</TableCell>
                                  <TableCell className={`text-right text-xs ${impactColor}`}>{impactLabel}</TableCell>
                                  <TableCell className="text-right text-slate-500">{r.record_count}</TableCell>
                                </TableRow>
                              )
                            })}
                          </TableBody>
                        </Table>
                      )}
                      <div className="px-4 py-3 border-t bg-blue-50 text-xs text-blue-700 rounded-b-lg">
                        <strong>Note:</strong> Purchase & Expense Taxes (Input Tax) are paid to suppliers — they are not additional government liabilities.
                        Only Sales Taxes (Output Tax), less eligible credits and payments, determine what is owed to the government.
                      </div>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              {/* ============ PENDING PAYMENTS (676 + 692) ============ */}
              <TabsContent value="pending">
                <div className="space-y-4">
                  {pendingSummary && (
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                      <StatCard title="Total Obligations" value={fmt(pendingSummary.totalObligations)} icon={Banknote} />
                      <StatCard title="Settled" value={fmt(pendingSummary.totalSettled)} icon={Receipt} variant="success" />
                      <StatCard title="Tax Credits" value={fmt(pendingSummary.totalCredits)} icon={CreditCard} variant="success" />
                      <StatCard title="Net Outstanding" value={fmt(pendingSummary.netOutstanding)} icon={Calculator} variant="warning" />
                      <StatCard title="Pending Items" value={String(pendingSummary.pendingCount)} icon={FileText} />
                    </div>
                  )}
                  <Card>
                    <CardHeader>
                      <div className="flex flex-wrap items-center gap-2 mb-2">
                        <div className="relative flex-1 min-w-[180px] max-w-xs">
                          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-slate-400" />
                          <Input placeholder="Search reference..." value={filterSearch} onChange={e => setFilterSearch(e.target.value)} className="pl-8 h-9 text-sm" />
                        </div>
                        <Input type="date" value={filterDateFrom} onChange={e => setFilterDateFrom(e.target.value)} className="h-9 w-[140px] text-sm" />
                        <Input type="date" value={filterDateTo} onChange={e => setFilterDateTo(e.target.value)} className="h-9 w-[140px] text-sm" />
                        <Select value={filterSource} onValueChange={setFilterSource}>
                          <SelectTrigger className="h-9 w-[130px] text-sm"><SelectValue placeholder="Source" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Sources</SelectItem>
                            <SelectItem value="Sale">Sale</SelectItem>
                            <SelectItem value="Purchase">Purchase</SelectItem>
                          </SelectContent>
                        </Select>
                        {hasFilters && <Button variant="ghost" size="sm" onClick={clearFilters} className="h-9 text-xs"><X className="h-3.5 w-3.5 mr-1" />Clear</Button>}
                      </div>
                      <div className="flex flex-row items-center justify-between">
                      <div>
                        <CardTitle>Individual Outstanding Tax Obligations</CardTitle>
                        {selectedObligations.size > 0 && (
                          <p className="text-sm text-emerald-700 mt-1">
                            {selectedObligations.size} selected — Total: {fmt(pendingItems.filter(r => selectedObligations.has(r.ledgerId)).reduce((s, r) => s + (r.remainingOutstanding ?? r.originalTax), 0))}
                          </p>
                        )}
                      </div>
                      <div className="flex gap-2">
                        {selectedObligations.size > 0 && (
                          <Button size="sm" onClick={() => {
                            const selected = filteredPending.filter(r => selectedObligations.has(r.ledgerId))
                            openPayDialog("Payment", undefined, selected)
                          }} className="bg-emerald-600 hover:bg-emerald-700">
                            <Banknote className="h-4 w-4 mr-1" /> Pay Selected ({selectedObligations.size})
                          </Button>
                        )}
                        {filteredPending.length > 0 && selectedObligations.size === 0 && (
                          <Button size="sm" onClick={() => openPayDialog("Payment", pendingSummary?.netOutstanding, pendingItems)} className="bg-emerald-600 hover:bg-emerald-700">
                            <Banknote className="h-4 w-4 mr-1" /> Pay All Outstanding ({fmt(pendingSummary?.netOutstanding ?? 0)})
                          </Button>
                        )}
                      </div>
                      </div>
                    </CardHeader>
                    <CardContent className="p-0">
                      {filteredPending.length === 0 ? (
                        <p className="text-sm text-slate-500 text-center py-8">{pendingItems.length === 0 ? "No outstanding tax obligations. All recognised taxes have been settled." : "No items match the current filters."}</p>
                      ) : (
                        <Table>
                          <TableHeader><TableRow>
                            <TableHead className="w-10">
                              <input type="checkbox"
                                checked={filteredPending.length > 0 && selectedObligations.size === filteredPending.length}
                                onChange={e => {
                                  if (e.target.checked) setSelectedObligations(new Set(filteredPending.map(r => r.ledgerId)))
                                  else setSelectedObligations(new Set())
                                }}
                                className="accent-emerald-600 h-4 w-4"
                              />
                            </TableHead>
                            <TableHead>Date</TableHead>
                            <TableHead>Reference</TableHead>
                            <TableHead>Source</TableHead>
                            <TableHead>Tax Type</TableHead>
                            <TableHead>Authority</TableHead>
                            <TableHead className="text-right">Original</TableHead>
                            <TableHead className="text-right">Paid</TableHead>
                            <TableHead className="text-right">Outstanding</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead className="text-right">Action</TableHead>
                          </TableRow></TableHeader>
                          <TableBody>
                            {filteredPending.map((r, i) => {
                              const remaining = r.remainingOutstanding ?? r.originalTax
                              const cashPaid = r.cashPaid ?? 0
                              const creditApplied = r.creditApplied ?? 0
                              const totalPaid = cashPaid + creditApplied
                              const status = r.settlementStatus ?? (totalPaid > 0 ? "Partially Paid" : "Unpaid")
                              return (
                                <TableRow key={r.ledgerId ?? i} className={selectedObligations.has(r.ledgerId) ? "bg-emerald-50" : ""}>
                                  <TableCell>
                                    <input type="checkbox"
                                      checked={selectedObligations.has(r.ledgerId)}
                                      onChange={e => {
                                        const next = new Set(selectedObligations)
                                        if (e.target.checked) next.add(r.ledgerId); else next.delete(r.ledgerId)
                                        setSelectedObligations(next)
                                      }}
                                      className="accent-emerald-600 h-4 w-4"
                                    />
                                  </TableCell>
                                  <TableCell className="text-sm">{r.transactionDate?.slice(0, 10)}</TableCell>
                                  <TableCell className="text-sm font-medium">{r.reference}</TableCell>
                                  <TableCell className="text-sm">{r.sourceType}</TableCell>
                                  <TableCell className="text-sm"><Badge variant="outline">{r.taxType}</Badge></TableCell>
                                  <TableCell className="text-sm">{r.authorityName ?? "—"}</TableCell>
                                  <TableCell className="text-sm text-right">{fmt(r.originalTax)}</TableCell>
                                  <TableCell className="text-sm text-right text-emerald-600">{totalPaid > 0 ? fmt(totalPaid) : "—"}</TableCell>
                                  <TableCell className="text-sm text-right font-semibold text-amber-700">{fmt(remaining)}</TableCell>
                                  <TableCell>
                                    <Badge variant={status === "Fully Paid" ? "default" : status === "Partially Paid" ? "outline" : "secondary"}>
                                      {status}
                                    </Badge>
                                  </TableCell>
                                  <TableCell className="text-right">
                                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => {
                                      openPayDialog("Payment", undefined, [r])
                                    }}>
                                      <Banknote className="h-3 w-3 mr-1" /> Pay {fmt(remaining)}
                                    </Button>
                                  </TableCell>
                                </TableRow>
                              )
                            })}
                          </TableBody>
                        </Table>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              {/* ============ TAX CREDITS & REFUNDS (enhanced) ============ */}
              <TabsContent value="credits">
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                    <StatCard title="Total Recoverable" value={fmt(summary?.recoverableTax ?? 0)} icon={CreditCard} variant="success" />
                    <StatCard title="Credits Utilized" value={fmt(creditRecords.reduce((s: number, r: any) => s + (r.utilized ?? 0), 0))} icon={Receipt} />
                    <StatCard title="Refunded" value={fmt(creditRecords.reduce((s: number, r: any) => s + (r.refunded ?? 0), 0))} icon={Banknote} />
                    <StatCard title="Available Credits" value={fmt(summary?.availableCredits ?? 0)} icon={CreditCard} variant="success" />
                    <StatCard title="Tax Payments Made" value={fmt(summary?.taxPaymentsMade ?? 0)} icon={Receipt} />
                  </div>
                  <Card>
                    <CardHeader>
                      <div className="flex flex-col gap-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <CardTitle>Individual Tax Credit Records</CardTitle>
                            {selectedCredits.size > 0 && (
                              <p className="text-sm text-emerald-700 mt-1">
                                {selectedCredits.size} selected — Available: {fmt(filteredCredits.filter((r: any) => selectedCredits.has(r.ledger_id)).reduce((s: number, r: any) => s + ((r.remaining ?? r.available ?? (r.original_credit - (r.utilized ?? 0) - (r.refunded ?? 0)))), 0))}
                              </p>
                            )}
                          </div>
                          <div className="flex gap-2">
                            {selectedCredits.size > 0 && (
                              <Button size="sm" variant="outline" className="text-emerald-700 border-emerald-300" onClick={async () => {
                                const selected = filteredCredits.filter((r: any) => selectedCredits.has(r.ledger_id) && (r.remaining ?? r.available ?? (r.original_credit - (r.utilized ?? 0) - (r.refunded ?? 0))) > 0.005)
                                if (selected.length === 0) return
                                setCreditRecoverySource(selected[0])
                                setCreditRecoveryAmount(selected.reduce((s: number, r: any) => s + (r.remaining ?? r.available ?? (r.original_credit - (r.utilized ?? 0) - (r.refunded ?? 0))), 0))
                                try {
                                  const obs = await getCompatibleObligations(farmId, selected[0].tax_authority_id ?? undefined)
                                  setCompatibleObligations(obs ?? [])
                                } catch { setCompatibleObligations([]) }
                                setSelectedCreditTarget(null)
                                setCreditDialog(true)
                              }}>
                                <CreditCard className="h-4 w-4 mr-1" /> Apply Selected Credits
                              </Button>
                            )}
                            <Button size="sm" variant="outline" onClick={() => openPayDialog("Refund")}>
                              <ArrowDownCircle className="h-4 w-4 mr-1" /> Record Tax Refund
                            </Button>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="relative flex-1 min-w-[180px] max-w-xs">
                            <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-slate-400" />
                            <Input placeholder="Search reference..." value={filterSearch} onChange={e => setFilterSearch(e.target.value)} className="pl-8 h-9 text-sm" />
                          </div>
                          <Input type="date" value={filterDateFrom} onChange={e => setFilterDateFrom(e.target.value)} className="h-9 w-[140px] text-sm" />
                          <Input type="date" value={filterDateTo} onChange={e => setFilterDateTo(e.target.value)} className="h-9 w-[140px] text-sm" />
                          <Select value={filterSource} onValueChange={setFilterSource}>
                            <SelectTrigger className="h-9 w-[130px] text-sm"><SelectValue placeholder="Source" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">All Sources</SelectItem>
                              <SelectItem value="Purchase">Purchase</SelectItem>
                              <SelectItem value="Expense">Expense</SelectItem>
                            </SelectContent>
                          </Select>
                          <Select value={filterStatus} onValueChange={setFilterStatus}>
                            <SelectTrigger className="h-9 w-[180px] text-sm"><SelectValue placeholder="Status" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">All Statuses</SelectItem>
                              <SelectItem value="Available">Available</SelectItem>
                              <SelectItem value="Partially Utilized">Partially Utilized</SelectItem>
                              <SelectItem value="Fully Recovered">Fully Recovered</SelectItem>
                              <SelectItem value="Partially Refunded">Partially Refunded</SelectItem>
                              <SelectItem value="Fully Refunded">Fully Refunded</SelectItem>
                              <SelectItem value="Requires Review">Requires Review</SelectItem>
                            </SelectContent>
                          </Select>
                          {hasFilters && <Button variant="ghost" size="sm" onClick={clearFilters} className="h-9 text-xs"><X className="h-3.5 w-3.5 mr-1" />Clear</Button>}
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="p-0">
                      {filteredCredits.length === 0 ? (
                        <p className="text-sm text-slate-500 text-center py-8">{creditRecords.length === 0 ? "No recoverable tax credits recorded yet. Credits are created from approved purchases with recoverable tax." : "No credits match the current filters."}</p>
                      ) : (
                        <Table>
                          <TableHeader><TableRow className="bg-slate-50">
                            <TableHead className="w-10">
                              <input type="checkbox"
                                checked={filteredCredits.length > 0 && selectedCredits.size === filteredCredits.filter((r: any) => (r.remaining ?? r.available ?? (r.original_credit - (r.utilized ?? 0) - (r.refunded ?? 0))) > 0.005).length}
                                onChange={e => {
                                  if (e.target.checked) setSelectedCredits(new Set(filteredCredits.filter((r: any) => (r.remaining ?? r.available ?? (r.original_credit - (r.utilized ?? 0) - (r.refunded ?? 0))) > 0.005).map((r: any) => r.ledger_id)))
                                  else setSelectedCredits(new Set())
                                }}
                                className="accent-emerald-600 h-4 w-4"
                              />
                            </TableHead>
                            <TableHead>Date</TableHead>
                            <TableHead>Reference</TableHead>
                            <TableHead>Source</TableHead>
                            <TableHead>Credit Type</TableHead>
                            <TableHead>Authority</TableHead>
                            <TableHead className="text-right">Original</TableHead>
                            <TableHead className="text-right">Utilized</TableHead>
                            <TableHead className="text-right">Refunded</TableHead>
                            <TableHead className="text-right">Available</TableHead>
                            <TableHead>Recovery Status</TableHead>
                            <TableHead className="text-right">Actions</TableHead>
                          </TableRow></TableHeader>
                          <TableBody>
                            {filteredCredits.map((r: any, i: number) => {
                              const remaining = r.remaining ?? r.available ?? (r.original_credit - (r.utilized ?? 0) - (r.refunded ?? 0))
                              const recoveryStatus = r.recovery_status ?? (remaining <= 0.005 ? "Fully Recovered" : (r.refunded ?? 0) > 0 && remaining > 0 ? "Partially Refunded" : (r.utilized ?? 0) > 0 ? "Partially Utilized" : "Available")
                              const statusColor = recoveryStatus === "Available" ? "text-emerald-700 bg-emerald-50 border-emerald-200" : recoveryStatus === "Fully Recovered" || recoveryStatus === "Fully Refunded" ? "text-slate-500 bg-slate-50" : "text-amber-700 bg-amber-50 border-amber-200"
                              return (
                                <TableRow key={r.ledger_id ?? i} className={selectedCredits.has(r.ledger_id) ? "bg-emerald-50" : ""}>
                                  <TableCell>
                                    {remaining > 0.005 && (
                                      <input type="checkbox"
                                        checked={selectedCredits.has(r.ledger_id)}
                                        onChange={e => {
                                          const next = new Set(selectedCredits)
                                          if (e.target.checked) next.add(r.ledger_id); else next.delete(r.ledger_id)
                                          setSelectedCredits(next)
                                        }}
                                        className="accent-emerald-600 h-4 w-4"
                                      />
                                    )}
                                  </TableCell>
                                  <TableCell className="text-sm">{r.transaction_date?.toString().slice(0, 10)}</TableCell>
                                  <TableCell className="text-sm font-medium">{r.reference}</TableCell>
                                  <TableCell><Badge variant="outline" className="text-xs">{r.source_type}</Badge></TableCell>
                                  <TableCell className="text-sm">{r.credit_type}</TableCell>
                                  <TableCell className="text-sm">{r.authority_name ?? "—"}</TableCell>
                                  <TableCell className="text-sm text-right">{fmt(r.original_credit)}</TableCell>
                                  <TableCell className="text-sm text-right">{(r.utilized ?? 0) > 0 ? <span className="text-blue-600">{fmt(r.utilized)}</span> : "—"}</TableCell>
                                  <TableCell className="text-sm text-right">{(r.refunded ?? 0) > 0 ? <span className="text-emerald-600">{fmt(r.refunded)}</span> : "—"}</TableCell>
                                  <TableCell className="text-sm text-right font-semibold text-emerald-600">{remaining > 0.005 ? fmt(remaining) : <span className="text-slate-400">0.00</span>}</TableCell>
                                  <TableCell>
                                    <Badge className={`text-xs ${statusColor}`}>{recoveryStatus}</Badge>
                                  </TableCell>
                                  <TableCell className="text-right">
                                    {remaining > 0.005 ? (
                                      <div className="flex gap-1 justify-end">
                                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={async () => {
                                          setCreditRecoverySource(r)
                                          setCreditRecoveryAmount(remaining)
                                          try {
                                            const obs = await getCompatibleObligations(farmId, r.tax_authority_id ?? undefined)
                                            setCompatibleObligations(obs ?? [])
                                          } catch { setCompatibleObligations([]) }
                                          setSelectedCreditTarget(null)
                                          setCreditDialog(true)
                                        }}>
                                          Apply
                                        </Button>
                                        <Button size="sm" variant="outline" className="h-7 text-xs text-emerald-700" onClick={() => openPayDialog("Refund", remaining)}>
                                          Refund
                                        </Button>
                                      </div>
                                    ) : (
                                      <span className="text-xs text-slate-400">Fully recovered</span>
                                    )}
                                  </TableCell>
                                </TableRow>
                              )
                            })}
                          </TableBody>
                        </Table>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              {/* ============ TAX PAYMENTS (enhanced with expandable allocations & voucher) ============ */}
              <TabsContent value="payments">
                <Card>
                  <CardHeader>
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <CardTitle>Tax Payments & Refunds</CardTitle>
                          <p className="text-xs text-slate-500 mt-1">{filteredPayments.length} record{filteredPayments.length !== 1 ? "s" : ""} — Total: {fmt(filteredPayments.filter(r => r.status !== "Reversed").reduce((s, r) => s + (r.payment_type === "Payment" ? r.payment_amount : 0), 0))} paid, {fmt(filteredPayments.filter(r => r.status !== "Reversed").reduce((s, r) => s + (r.payment_type === "Refund" ? r.payment_amount : 0), 0))} refunded</p>
                        </div>
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => openPayDialog("Payment")} className="bg-emerald-600 hover:bg-emerald-700"><Banknote className="h-4 w-4 mr-1" /> Record Payment</Button>
                          <Button size="sm" variant="outline" onClick={() => openPayDialog("Refund")}><ArrowDownCircle className="h-4 w-4 mr-1" /> Record Refund</Button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[180px] max-w-xs">
                          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-slate-400" />
                          <Input placeholder="Search reference, authority..." value={filterSearch} onChange={e => setFilterSearch(e.target.value)} className="pl-8 h-9 text-sm" />
                        </div>
                        <Input type="date" value={filterDateFrom} onChange={e => setFilterDateFrom(e.target.value)} className="h-9 w-[140px] text-sm" />
                        <Input type="date" value={filterDateTo} onChange={e => setFilterDateTo(e.target.value)} className="h-9 w-[140px] text-sm" />
                        <Select value={filterPaymentType} onValueChange={setFilterPaymentType}>
                          <SelectTrigger className="h-9 w-[130px] text-sm"><SelectValue placeholder="Type" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Types</SelectItem>
                            <SelectItem value="Payment">Payment</SelectItem>
                            <SelectItem value="Refund">Refund</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select value={filterStatus} onValueChange={setFilterStatus}>
                          <SelectTrigger className="h-9 w-[130px] text-sm"><SelectValue placeholder="Status" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Statuses</SelectItem>
                            <SelectItem value="Active">Active</SelectItem>
                            <SelectItem value="Reversed">Reversed</SelectItem>
                          </SelectContent>
                        </Select>
                        {hasFilters && <Button variant="ghost" size="sm" onClick={clearFilters} className="h-9 text-xs"><X className="h-3.5 w-3.5 mr-1" />Clear</Button>}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {filteredPayments.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">{payments.length === 0 ? "No tax payments or refunds recorded yet." : "No payments match the current filters."}</p>
                    ) : (
                      <Table>
                        <TableHeader><TableRow className="bg-slate-50">
                          <TableHead className="w-8"></TableHead>
                          <TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Amount</TableHead>
                          <TableHead>Method</TableHead><TableHead>Cash Account</TableHead><TableHead>Authority</TableHead><TableHead>Gov Reference</TableHead>
                          <TableHead>Period</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {filteredPayments.map((r, i) => {
                            const pid = r.payment_id ?? r.generictaxpaymentid
                            const isExpanded = expandedPayments.has(pid)
                            return (
                              <>
                                <TableRow key={pid ?? i} className={`${r.status === "Reversed" ? "opacity-50 bg-red-50/30" : ""} ${isExpanded ? "border-b-0" : ""}`}>
                                  <TableCell>
                                    <button onClick={() => {
                                      const next = new Set(expandedPayments)
                                      if (isExpanded) next.delete(pid); else {
                                        next.add(pid)
                                        if (!paymentDetail || (paymentDetail.payment?.generictaxpaymentid !== pid)) {
                                          getPaymentDetails(farmId, pid).then(setPaymentDetail).catch(() => {})
                                        }
                                      }
                                      setExpandedPayments(next)
                                    }} className="text-slate-400 hover:text-slate-700">
                                      <ChevronRight className={`h-4 w-4 transition-transform ${isExpanded ? "rotate-90" : ""}`} />
                                    </button>
                                  </TableCell>
                                  <TableCell className="text-sm">{r.payment_date}</TableCell>
                                  <TableCell><Badge variant={r.payment_type === "Refund" ? "default" : "secondary"} className="text-xs">{r.payment_type}</Badge></TableCell>
                                  <TableCell className="text-sm text-right font-semibold">{fmt(r.payment_amount)}</TableCell>
                                  <TableCell className="text-sm">{r.payment_method || "—"}</TableCell>
                                  <TableCell className="text-sm">{r.cash_account_name || "—"}</TableCell>
                                  <TableCell className="text-sm">{r.authority_name || "—"}</TableCell>
                                  <TableCell className="text-sm font-mono text-xs">{r.government_reference || "—"}</TableCell>
                                  <TableCell className="text-xs">{r.reporting_period_start ? `${r.reporting_period_start} — ${r.reporting_period_end || ""}` : "—"}</TableCell>
                                  <TableCell><Badge variant={r.status === "Reversed" ? "destructive" : "outline"} className="text-xs">{r.status}</Badge></TableCell>
                                  <TableCell className="text-right">
                                    <div className="flex gap-1 justify-end">
                                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={async () => {
                                        try {
                                          const details = await getPaymentDetails(farmId, pid)
                                          setPaymentDetail(details)
                                          setPaymentDetailDialog(true)
                                        } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
                                      }}>
                                        <FileText className="h-3 w-3 mr-1" /> Details
                                      </Button>
                                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => {
                                        // Generate/print voucher
                                        const auth = r.authority_name || "Tax Authority"
                                        const voucherNo = `TPV-${r.payment_date?.replace(/-/g, "")}-${String(pid).padStart(4, "0")}`
                                        const w = window.open("", "_blank", "width=800,height=700")
                                        if (w) {
                                          w.document.write(`<!DOCTYPE html><html><head><title>Tax Payment Voucher ${voucherNo}</title><style>
                                            body{font-family:Arial,sans-serif;padding:40px;color:#333;max-width:700px;margin:0 auto}
                                            .header{text-align:center;border-bottom:3px solid #059669;padding-bottom:16px;margin-bottom:24px}
                                            .header h1{margin:0;font-size:22px;color:#059669} .header h2{margin:4px 0;font-size:13px;color:#666}
                                            .voucher-no{font-size:14px;font-weight:bold;color:#059669;margin-top:8px}
                                            .details{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:24px}
                                            .detail-box{border:1px solid #e2e8f0;border-radius:6px;padding:14px}
                                            .detail-box h3{margin:0 0 10px;font-size:11px;text-transform:uppercase;color:#64748b;letter-spacing:0.5px}
                                            .detail-box p{margin:3px 0;font-size:12px}
                                            .detail-box p strong{color:#334155}
                                            .amount-box{background:#f0fdf4;border:2px solid #059669;border-radius:8px;padding:20px;text-align:center;margin:20px 0}
                                            .amount-box .label{font-size:12px;color:#059669;text-transform:uppercase;letter-spacing:1px}
                                            .amount-box .value{font-size:28px;font-weight:bold;color:#059669;margin-top:4px}
                                            .footer{margin-top:40px;text-align:center;font-size:10px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:16px}
                                            .stamp{display:inline-block;border:2px solid #059669;color:#059669;padding:4px 16px;border-radius:4px;font-size:11px;font-weight:bold;text-transform:uppercase;margin-top:12px}
                                            @media print{body{padding:20px} .no-print{display:none}}
                                          </style></head><body>
                                            <div class="header">
                                              ${logoAndNameHtml()}<h1>TAX PAYMENT VOUCHER</h1>
                                              <h2>Internal Settlement Record</h2>
                                              <div class="voucher-no">Voucher No: ${voucherNo}</div>
                                            </div>
                                            <div class="details">
                                              <div class="detail-box">
                                                <h3>Payment Details</h3>
                                                <p><strong>Date:</strong> ${r.payment_date}</p>
                                                <p><strong>Type:</strong> Tax ${r.payment_type}</p>
                                                <p><strong>Method:</strong> ${r.payment_method || "—"}</p>
                                                ${r.government_reference ? `<p><strong>Gov Reference:</strong> ${r.government_reference}</p>` : ""}
                                                ${r.cash_account_name ? `<p><strong>Cash Account:</strong> ${r.cash_account_name}</p>` : ""}
                                              </div>
                                              <div class="detail-box">
                                                <h3>Tax Authority</h3>
                                                <p><strong>Authority:</strong> ${auth}</p>
                                                ${r.reporting_period_start ? `<p><strong>Period:</strong> ${r.reporting_period_start} to ${r.reporting_period_end || "—"}</p>` : ""}
                                                <p><strong>Status:</strong> ${r.status}</p>
                                              </div>
                                            </div>
                                            <div class="amount-box">
                                              <div class="label">Total ${r.payment_type} Amount</div>
                                              <div class="value">${fmt(r.payment_amount)}</div>
                                            </div>
                                            ${r.notes ? `<p style="font-size:12px;color:#64748b"><strong>Notes:</strong> ${r.notes}</p>` : ""}
                                            <div class="footer">
                                              <p>This is an internal tax payment voucher generated by VisibilityCore. It is NOT an official government receipt.</p>
                                              <p>Generated on ${new Date().toLocaleString()}</p>
                                              <div class="stamp">VisibilityCore Tax Record</div>
                                            </div>
                                            <div class="no-print" style="text-align:center;margin-top:20px;display:flex;gap:8px;justify-content:center">
                                              <button onclick="window.print()" style="padding:8px 24px;background:#059669;color:white;border:none;border-radius:6px;cursor:pointer;font-size:13px">Print Voucher</button>
                                            </div>
                                          </body></html>`)
                                          w.document.close()
                                        }
                                      }}>
                                        <Receipt className="h-3 w-3 mr-1" /> Voucher
                                      </Button>
                                      {r.status !== "Reversed" && (
                                        <Button size="sm" variant="ghost" className="h-7 text-xs text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => {
                                          setReversalTarget(r)
                                          setReversalReason("")
                                          setReversalDialog(true)
                                        }}>
                                          Reverse
                                        </Button>
                                      )}
                                    </div>
                                  </TableCell>
                                </TableRow>
                                {/* Expandable allocation details */}
                                {isExpanded && (
                                  <TableRow key={`${pid}-detail`} className="bg-slate-50/80">
                                    <TableCell colSpan={11} className="p-0">
                                      <div className="px-6 py-3 border-t border-slate-200">
                                        {paymentDetail?.allocations && paymentDetail.allocations.length > 0 ? (
                                          <div>
                                            <p className="text-xs font-semibold text-slate-600 mb-2">Settlement Allocations</p>
                                            <div className="grid grid-cols-3 gap-2 text-xs font-medium text-slate-500 mb-1 px-2">
                                              <span>Obligation</span><span className="text-right">Allocated</span><span className="text-right">Status</span>
                                            </div>
                                            {paymentDetail.allocations.map((a: any) => (
                                              <div key={a.allocationId} className="grid grid-cols-3 gap-2 text-sm bg-white rounded px-2 py-1.5 mb-1 border border-slate-100">
                                                <span className="font-medium">{a.reference}</span>
                                                <span className="text-right">{fmt(a.allocatedAmount)}</span>
                                                <span className="text-right"><Badge variant={a.status === "Reversed" ? "destructive" : "outline"} className="text-xs">{a.status}</Badge></span>
                                              </div>
                                            ))}
                                          </div>
                                        ) : (
                                          <p className="text-xs text-slate-500">This payment was recorded without individual obligation allocations (legacy payment).</p>
                                        )}
                                        {r.notes && <p className="text-xs text-slate-500 mt-2"><strong>Notes:</strong> {r.notes}</p>}
                                      </div>
                                    </TableCell>
                                  </TableRow>
                                )}
                              </>
                            )
                          })}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>

              {/* ============ TAX RETURNS ============ */}
              <TabsContent value="returns">
                <Card>
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <CardTitle>Tax Returns</CardTitle>
                      <Button size="sm" onClick={() => {
                        const now = new Date()
                        const y = now.getFullYear(), m = now.getMonth()
                        const ps = new Date(y, m - 1, 1).toISOString().slice(0, 10)
                        const pe = new Date(y, m, 0).toISOString().slice(0, 10)
                        setReturnForm({ periodStart: ps, periodEnd: pe, adjustments: 0, openingCredits: 0 })
                        if (authorities.length === 0 && farmId) {
                          Promise.all([getTaxAuthorities(farmId), getTaxRegistrations(farmId)]).then(([a, r]) => { setAuthorities(a); setRegistrations(r) }).catch(() => {})
                        }
                        setReturnDialog(true)
                      }}><FileText className="h-4 w-4 mr-1" /> Prepare Tax Return</Button>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {returns.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">No tax returns prepared yet.</p>
                    ) : (
                      <Table>
                        <TableHeader><TableRow>
                          <TableHead>Period</TableHead><TableHead>Authority</TableHead><TableHead>Registration</TableHead>
                          <TableHead className="text-right">Output Tax</TableHead><TableHead className="text-right">Input Tax</TableHead>
                          <TableHead className="text-right">Net Declared</TableHead>
                          <TableHead>Filing</TableHead><TableHead>Payment</TableHead>
                          <TableHead>Deadline</TableHead><TableHead></TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {returns.map((r: any, i: number) => (
                            <TableRow key={r.generictaxreturnid ?? i}>
                              <TableCell className="text-sm font-medium">{r.periodstart ?? r.PeriodStart} to {r.periodend ?? r.PeriodEnd}</TableCell>
                              <TableCell className="text-sm">{r.authorityname ?? r.AuthorityName ?? "—"}</TableCell>
                              <TableCell className="text-sm">{r.registrationnumber ?? r.RegistrationNumber ?? "—"}</TableCell>
                              <TableCell className="text-sm text-right">{fmt(r.reportableoutputtax ?? r.ReportableOutputTax ?? 0)}</TableCell>
                              <TableCell className="text-sm text-right">{fmt(r.eligibleinputtax ?? r.EligibleInputTax ?? 0)}</TableCell>
                              <TableCell className="text-sm text-right font-bold">{fmt(r.netdeclaredamount ?? r.NetDeclaredAmount ?? 0)}</TableCell>
                              <TableCell><Badge variant={(r.filingstatus ?? r.FilingStatus) === "Filed" ? "default" : (r.filingstatus ?? r.FilingStatus) === "ReadyForFiling" ? "outline" : "secondary"}>{r.filingstatus ?? r.FilingStatus}</Badge></TableCell>
                              <TableCell><Badge variant={(r.paymentstatus ?? r.PaymentStatus) === "Paid" ? "default" : (r.paymentstatus ?? r.PaymentStatus) === "Overdue" ? "destructive" : "secondary"}>{r.paymentstatus ?? r.PaymentStatus}</Badge></TableCell>
                              <TableCell className="text-sm text-slate-500">{r.filingdeadline ?? r.FilingDeadline ?? "—"}</TableCell>
                              <TableCell>
                                {(r.filingstatus ?? r.FilingStatus) !== "Filed" && (
                                  <div className="flex gap-1">
                                    <Button size="sm" variant="outline" onClick={async () => {
                                      try {
                                        await updateTaxReturnStatus(farmId, r.generictaxreturnid ?? r.GenericTaxReturnId, "ReadyForFiling")
                                        toast({ title: "Marked ready for filing" })
                                        setReturns(await getTaxReturns(farmId))
                                      } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
                                    }}>Ready</Button>
                                    <Button size="sm" onClick={async () => {
                                      const ref = prompt("Filing reference number (optional):")
                                      try {
                                        await fileTaxReturn(farmId, r.generictaxreturnid ?? r.GenericTaxReturnId, ref || undefined)
                                        toast({ title: "Tax return filed" })
                                        setReturns(await getTaxReturns(farmId))
                                      } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
                                    }}>File</Button>
                                  </div>
                                )}
                                {(r.filingstatus ?? r.FilingStatus) === "Filed" && <span className="text-xs text-slate-500">{r.filingreference ?? r.FilingReference ?? "Filed"}</span>}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>

              {/* ============ HISTORY ============ */}
              <TabsContent value="history">
                <Card>
                  <CardHeader>
                    <div className="flex flex-col gap-3">
                      <CardTitle>Tax History</CardTitle>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[180px] max-w-xs">
                          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-slate-400" />
                          <Input placeholder="Search description..." value={filterSearch} onChange={e => setFilterSearch(e.target.value)} className="pl-8 h-9 text-sm" />
                        </div>
                        <Input type="date" value={filterDateFrom} onChange={e => setFilterDateFrom(e.target.value)} className="h-9 w-[140px] text-sm" />
                        <Input type="date" value={filterDateTo} onChange={e => setFilterDateTo(e.target.value)} className="h-9 w-[140px] text-sm" />
                        <Select value={filterEntryType} onValueChange={setFilterEntryType}>
                          <SelectTrigger className="h-9 w-[160px] text-sm"><SelectValue placeholder="Entry Type" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Types</SelectItem>
                            <SelectItem value="OutputTax">Output Tax</SelectItem>
                            <SelectItem value="OutputTaxReversal">Tax on Returned Sales</SelectItem>
                            <SelectItem value="InputTax">Input Tax</SelectItem>
                            <SelectItem value="InputTaxCredit">Input Tax Credit</SelectItem>
                            <SelectItem value="TaxPayment">Tax Payment</SelectItem>
                            <SelectItem value="TaxRefund">Tax Refund</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select value={filterSource} onValueChange={setFilterSource}>
                          <SelectTrigger className="h-9 w-[130px] text-sm"><SelectValue placeholder="Source" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Sources</SelectItem>
                            <SelectItem value="Sale">Sale</SelectItem>
                            <SelectItem value="Purchase">Purchase</SelectItem>
                            <SelectItem value="Expense">Expense</SelectItem>
                            <SelectItem value="Payment">Payment</SelectItem>
                          </SelectContent>
                        </Select>
                        {hasFilters && <Button variant="ghost" size="sm" onClick={clearFilters} className="h-9 text-xs"><X className="h-3.5 w-3.5 mr-1" />Clear</Button>}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {filteredHistory.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">{history.length === 0 ? "No tax history yet." : "No history records match the current filters."}</p>
                    ) : (
                      <Table>
                        <TableHeader><TableRow>
                          <TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Source</TableHead>
                          <TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead>
                          <TableHead>Description</TableHead><TableHead>By</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {filteredHistory.map((r, i) => (
                            <TableRow key={i}>
                              <TableCell className="text-sm">{r.transaction_date}</TableCell>
                              <TableCell><Badge variant="outline">{r.entry_type}</Badge></TableCell>
                              <TableCell className="text-sm">{r.source_type} #{r.source_id}</TableCell>
                              <TableCell className="text-sm text-right">{r.debit_amount > 0 ? fmt(r.debit_amount) : "—"}</TableCell>
                              <TableCell className="text-sm text-right">{r.credit_amount > 0 ? fmt(r.credit_amount) : "—"}</TableCell>
                              <TableCell className="text-sm text-slate-600">{r.description}</TableCell>
                              <TableCell className="text-sm">{r.created_by || "—"}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>

          {/* ============ PREPARE TAX RETURN DIALOG ============ */}
          <Dialog open={returnDialog} onOpenChange={setReturnDialog}>
            <DialogContent className="max-w-lg">
              <DialogHeader><DialogTitle>Prepare Tax Return</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Period Start *</Label><Input type="date" value={returnForm.periodStart ?? ""} onChange={e => setReturnForm(f => ({ ...f, periodStart: e.target.value }))} /></div>
                  <div><Label>Period End *</Label><Input type="date" value={returnForm.periodEnd ?? ""} onChange={e => setReturnForm(f => ({ ...f, periodEnd: e.target.value }))} /></div>
                </div>
                {authorities.length > 0 && (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label>Tax Authority</Label>
                      <Select value={returnForm.taxAuthorityId ? String(returnForm.taxAuthorityId) : "__none__"} onValueChange={v => setReturnForm(f => ({ ...f, taxAuthorityId: v === "__none__" ? undefined : Number(v) }))}>
                        <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                        <SelectContent><SelectItem value="__none__">None</SelectItem>{authorities.map(a => <SelectItem key={a.genericTaxAuthorityId} value={String(a.genericTaxAuthorityId)}>{a.authorityName}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label>Registration</Label>
                      <Select value={returnForm.taxRegistrationId ? String(returnForm.taxRegistrationId) : "__none__"} onValueChange={v => setReturnForm(f => ({ ...f, taxRegistrationId: v === "__none__" ? undefined : Number(v) }))}>
                        <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                        <SelectContent><SelectItem value="__none__">None</SelectItem>{registrations.map(r => <SelectItem key={r.genericTaxRegistrationId} value={String(r.genericTaxRegistrationId)}>{r.registrationNumber}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Filing Deadline</Label><Input type="date" value={returnForm.filingDeadline ?? ""} onChange={e => setReturnForm(f => ({ ...f, filingDeadline: e.target.value }))} /></div>
                  <div><Label>Payment Deadline</Label><Input type="date" value={returnForm.paymentDeadline ?? ""} onChange={e => setReturnForm(f => ({ ...f, paymentDeadline: e.target.value }))} /></div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Opening Credits</Label><Input type="number" step="0.01" value={returnForm.openingCredits ?? 0} onChange={e => setReturnForm(f => ({ ...f, openingCredits: Number(e.target.value) }))} /></div>
                  <div><Label>Adjustments</Label><Input type="number" step="0.01" value={returnForm.adjustments ?? 0} onChange={e => setReturnForm(f => ({ ...f, adjustments: Number(e.target.value) }))} /></div>
                </div>
                <div><Label>Notes</Label><Textarea value={returnForm.notes ?? ""} onChange={e => setReturnForm(f => ({ ...f, notes: e.target.value }))} rows={2} /></div>
                <p className="text-xs text-slate-500">Output tax and eligible input tax are auto-computed from approved transactions in the selected period.</p>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setReturnDialog(false)}>Cancel</Button>
                <Button disabled={saving || !returnForm.periodStart || !returnForm.periodEnd} onClick={async () => {
                  setSaving(true)
                  try {
                    await upsertTaxReturn(farmId, {
                      periodStart: returnForm.periodStart!, periodEnd: returnForm.periodEnd!,
                      taxAuthorityId: returnForm.taxAuthorityId ? Number(returnForm.taxAuthorityId) : null,
                      taxRegistrationId: returnForm.taxRegistrationId ? Number(returnForm.taxRegistrationId) : null,
                      filingDeadline: returnForm.filingDeadline || null, paymentDeadline: returnForm.paymentDeadline || null,
                      adjustments: returnForm.adjustments ?? 0, openingCredits: returnForm.openingCredits ?? 0,
                      notes: returnForm.notes || null,
                    })
                    toast({ title: "Tax return prepared" })
                    setReturnDialog(false)
                    setReturns(await getTaxReturns(farmId))
                  } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
                  setSaving(false)
                }}>{saving ? "Saving..." : "Prepare Return"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ============ RECORD TAX PAYMENT / REFUND DIALOG (enhanced 6-section layout) ============ */}
          <Dialog open={payDialog} onOpenChange={setPayDialog}>
            <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle className="text-lg">Record Tax {payType}</DialogTitle>
                <p className="text-xs text-slate-500">Complete the sections below to record your tax {payType.toLowerCase()}</p>
              </DialogHeader>
              <div className="space-y-5">

                {/* SECTION 1: Selected Tax Obligations */}
                {payAllocations.length > 0 && (
                  <div className="border border-emerald-200 rounded-lg overflow-hidden">
                    <div className="bg-emerald-50 px-4 py-2 border-b border-emerald-200">
                      <h3 className="text-sm font-semibold text-emerald-800">1. Selected Tax Obligations</h3>
                      <p className="text-xs text-emerald-600">{payAllocations.length} obligation{payAllocations.length > 1 ? "s" : ""} selected for settlement</p>
                    </div>
                    <div className="p-3 space-y-1.5">
                      {payAllocations.map((a, i) => (
                        <div key={a.ledgerId} className="flex items-center gap-2 text-sm bg-white rounded px-2 py-1.5 border border-slate-100">
                          <span className="flex-1 text-slate-700 font-medium">{a.reference}</span>
                          <span className="text-xs text-slate-500">Original: {fmt(a.originalTax)}</span>
                          <span className="text-xs text-slate-500">Remaining: {fmt(a.remaining)}</span>
                          <Input type="number" step="0.01" min="0" max={a.remaining}
                            className="w-28 h-7 text-sm text-right"
                            value={a.amount}
                            onChange={e => {
                              const val = Math.min(Number(e.target.value), a.remaining)
                              setPayAllocations(prev => {
                                const next = [...prev]; next[i] = { ...next[i], amount: val }; return next
                              })
                              const total = payAllocations.reduce((s, x, j) => s + (j === i ? val : x.amount), 0)
                              setPayForm(f => ({ ...f, paymentAmount: total }))
                            }}
                          />
                        </div>
                      ))}
                      <div className="flex justify-between pt-2 border-t border-emerald-200 font-semibold text-sm px-2">
                        <span>Total allocation:</span>
                        <span className="text-emerald-700">{fmt(payAllocations.reduce((s, a) => s + a.amount, 0))}</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* SECTION 2: Tax Credit Application (placeholder for future) */}
                {payType === "Payment" && (summary?.availableCredits ?? 0) > 0 && (
                  <div className="border border-blue-200 rounded-lg overflow-hidden">
                    <div className="bg-blue-50 px-4 py-2 border-b border-blue-200">
                      <h3 className="text-sm font-semibold text-blue-800">2. Tax Credit Application</h3>
                      <p className="text-xs text-blue-600">Available credits: {fmt(summary?.availableCredits ?? 0)}</p>
                    </div>
                    <div className="p-3 text-sm text-blue-700">
                      <p className="text-xs">Tax credits can be applied against obligations from the Tax Credits & Refunds tab using the &quot;Recover&quot; action. Apply credits first, then pay the remaining balance here.</p>
                    </div>
                  </div>
                )}

                {/* SECTION 3: Payment Information */}
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="bg-slate-50 px-4 py-2 border-b border-slate-200">
                    <h3 className="text-sm font-semibold text-slate-800">{payAllocations.length > 0 ? "3" : "1"}. Payment Information</h3>
                  </div>
                  <div className="p-3 space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label>{payType} Amount *</Label>
                        <Input type="number" step="0.01" min="0" value={payForm.paymentAmount ?? ""} onChange={e => setPayForm(f => ({ ...f, paymentAmount: Number(e.target.value) }))} />
                        {payType === "Payment" && (summary?.outstandingPayable ?? 0) > 0 && payAllocations.length === 0 && (
                          <button type="button" className="text-[11px] text-emerald-700 underline mt-0.5" onClick={() => setPayForm(f => ({ ...f, paymentAmount: summary?.outstandingPayable ?? 0 }))}>
                            Pay full outstanding ({fmt(summary?.outstandingPayable ?? 0)})
                          </button>
                        )}
                      </div>
                      <div>
                        <Label>{payType} Date *</Label>
                        <Input type="date" value={payForm.paymentDate ?? ""} onChange={e => setPayForm(f => ({ ...f, paymentDate: e.target.value }))} />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label>Payment Method</Label>
                        <Select value={payForm.paymentMethod ?? ""} onValueChange={v => setPayForm(f => ({ ...f, paymentMethod: v }))}>
                          <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Cash">Cash</SelectItem>
                            <SelectItem value="Bank">Bank Transfer</SelectItem>
                            <SelectItem value="MoMo">Mobile Money</SelectItem>
                            <SelectItem value="Card">Card</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label>Cash Account</Label>
                        <Select value={payForm.genericCashAccountId ? String(payForm.genericCashAccountId) : "__none__"} onValueChange={v => setPayForm(f => ({ ...f, genericCashAccountId: v === "__none__" ? undefined : Number(v) }))}>
                          <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none__">None</SelectItem>
                            {cashAccounts.filter(a => a.isActive).map(a => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    {authorities.length > 0 && (
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <Label>Tax Authority</Label>
                          <Select value={payForm.taxAuthorityId ? String(payForm.taxAuthorityId) : "__none__"} onValueChange={v => setPayForm(f => ({ ...f, taxAuthorityId: v === "__none__" ? undefined : Number(v) }))}>
                            <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none__">None</SelectItem>
                              {authorities.map(a => <SelectItem key={a.genericTaxAuthorityId} value={String(a.genericTaxAuthorityId)}>{a.authorityName}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label>Registration</Label>
                          <Select value={payForm.taxRegistrationId ? String(payForm.taxRegistrationId) : "__none__"} onValueChange={v => setPayForm(f => ({ ...f, taxRegistrationId: v === "__none__" ? undefined : Number(v) }))}>
                            <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none__">None</SelectItem>
                              {registrations.map(r => <SelectItem key={r.genericTaxRegistrationId} value={String(r.genericTaxRegistrationId)}>{r.registrationNumber}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-4">
                      <div><Label>Reporting Period Start</Label><Input type="date" value={payForm.reportingPeriodStart ?? ""} onChange={e => setPayForm(f => ({ ...f, reportingPeriodStart: e.target.value }))} /></div>
                      <div><Label>Reporting Period End</Label><Input type="date" value={payForm.reportingPeriodEnd ?? ""} onChange={e => setPayForm(f => ({ ...f, reportingPeriodEnd: e.target.value }))} /></div>
                    </div>
                    <div><Label>Government Reference</Label><Input value={payForm.governmentReference ?? ""} onChange={e => setPayForm(f => ({ ...f, governmentReference: e.target.value }))} placeholder="Payment reference number" /></div>
                  </div>
                </div>

                {/* SECTION 4: Proof of Tax Payment */}
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="bg-slate-50 px-4 py-2 border-b border-slate-200">
                    <h3 className="text-sm font-semibold text-slate-800">{payAllocations.length > 0 ? "4" : "2"}. Proof of Tax Payment <span className="text-xs font-normal text-slate-500">(optional)</span></h3>
                  </div>
                  <div className="p-3">
                    <div className="border-2 border-dashed border-slate-300 rounded-lg p-4 text-center hover:border-emerald-400 transition-colors">
                      <Receipt className="h-6 w-6 text-slate-400 mx-auto mb-1" />
                      <p className="text-xs text-slate-500">Upload proof of payment after recording. You can attach receipts from the Tax Payments tab.</p>
                      <p className="text-[10px] text-slate-400 mt-1">Supported: PDF, JPG, PNG (max 10MB)</p>
                    </div>
                  </div>
                </div>

                {/* SECTION 5: Notes */}
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="bg-slate-50 px-4 py-2 border-b border-slate-200">
                    <h3 className="text-sm font-semibold text-slate-800">{payAllocations.length > 0 ? "5" : "3"}. Notes</h3>
                  </div>
                  <div className="p-3">
                    <Textarea value={payForm.notes ?? ""} onChange={e => setPayForm(f => ({ ...f, notes: e.target.value }))} rows={2} placeholder="Additional notes about this payment..." />
                  </div>
                </div>

                {/* Generate voucher checkbox */}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={generateVatInvoice} onChange={e => setGenerateVatInvoice(e.target.checked)} className="accent-emerald-600 h-4 w-4" />
                  <span className="text-sm font-medium">Generate Tax Payment Voucher</span>
                </label>

                {/* SECTION 6: Financial Impact Preview */}
                {payForm.paymentAmount && payForm.paymentAmount > 0 && (
                  <div className="border border-amber-200 rounded-lg overflow-hidden">
                    <div className="bg-amber-50 px-4 py-2 border-b border-amber-200">
                      <h3 className="text-sm font-semibold text-amber-800">{payAllocations.length > 0 ? "6" : "4"}. Financial Impact Preview</h3>
                    </div>
                    <div className="p-3 text-sm space-y-1.5">
                      {payType === "Payment" && (
                        <div className="flex justify-between py-1 border-b border-amber-100">
                          <span className="text-slate-600">Outstanding before settlement</span>
                          <span>{fmt(pendingSummary?.netOutstanding ?? summary?.outstandingPayable ?? 0)}</span>
                        </div>
                      )}
                      {payAllocations.length > 0 && (
                        <div className="flex justify-between py-1 border-b border-amber-100">
                          <span className="text-slate-600">Obligations being settled</span>
                          <span className="font-medium">{payAllocations.filter(a => a.amount > 0).length} obligation{payAllocations.filter(a => a.amount > 0).length > 1 ? "s" : ""}</span>
                        </div>
                      )}
                      <div className="flex justify-between py-1 border-b border-amber-100">
                        <span className="text-slate-600">Actual cash {payType.toLowerCase()}</span>
                        <span className="font-bold">{fmt(payForm.paymentAmount)}</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-amber-100">
                        <span className="text-slate-600">{payType === "Refund" ? "Money In" : "Money Out"}</span>
                        <span className={`font-semibold ${payType === "Refund" ? "text-emerald-600" : "text-red-600"}`}>{fmt(payForm.paymentAmount)}</span>
                      </div>
                      {payType === "Payment" && (
                        <div className="flex justify-between py-1.5 bg-amber-50 px-2 rounded font-semibold">
                          <span>Remaining after settlement</span>
                          <span className={Math.max(0, (pendingSummary?.netOutstanding ?? summary?.outstandingPayable ?? 0) - (payForm.paymentAmount ?? 0)) > 0 ? "text-amber-700" : "text-emerald-600"}>
                            {fmt(Math.max(0, (pendingSummary?.netOutstanding ?? summary?.outstandingPayable ?? 0) - (payForm.paymentAmount ?? 0)))}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between py-1 text-xs text-slate-400">
                        <span>P&L effect</span>
                        <span>None (settlement of existing {payType === "Refund" ? "credit" : "liability"})</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setPayDialog(false)}>Cancel</Button>
                <Button onClick={handleRecordPayment} disabled={saving || !payForm.paymentAmount || payForm.paymentAmount <= 0} className="bg-emerald-600 hover:bg-emerald-700">
                  {saving ? "Recording..." : `Record ${payType}`}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ============ CREDIT RECOVERY DIALOG (692) ============ */}
          <Dialog open={creditDialog} onOpenChange={setCreditDialog}>
            <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
              <DialogHeader><DialogTitle>Recover Tax Credit</DialogTitle></DialogHeader>
              {creditRecoverySource && (
                <div className="space-y-4">
                  <Card className="bg-blue-50 border-blue-200">
                    <CardContent className="p-3 text-sm">
                      <p className="font-medium text-blue-800 mb-1">Credit Source</p>
                      <div className="flex justify-between"><span>Reference:</span><span className="font-medium">{creditRecoverySource.reference}</span></div>
                      <div className="flex justify-between"><span>Original credit:</span><span>{fmt(creditRecoverySource.original_credit)}</span></div>
                      <div className="flex justify-between"><span>Already utilized:</span><span>{fmt(creditRecoverySource.utilized ?? 0)}</span></div>
                      <div className="flex justify-between"><span>Already refunded:</span><span>{fmt(creditRecoverySource.refunded ?? 0)}</span></div>
                      <div className="flex justify-between font-medium text-emerald-700"><span>Available for recovery:</span><span>{fmt(creditRecoverySource.remaining ?? creditRecoverySource.available ?? 0)}</span></div>
                    </CardContent>
                  </Card>

                  <div>
                    <Label>Recovery Method</Label>
                    <div className="grid grid-cols-2 gap-2 mt-1">
                      <Button variant={selectedCreditTarget !== null ? "default" : "outline"} size="sm"
                        onClick={() => setSelectedCreditTarget(compatibleObligations.length > 0 ? compatibleObligations[0] : {})}>
                        Apply Against Tax Liability
                      </Button>
                      <Button variant={selectedCreditTarget === null ? "default" : "outline"} size="sm"
                        onClick={() => { setSelectedCreditTarget(null) }}>
                        Record as Refund
                      </Button>
                    </div>
                  </div>

                  {selectedCreditTarget !== null && (
                    <>
                      <div>
                        <Label>Select Obligation to Offset</Label>
                        {compatibleObligations.length === 0 ? (
                          <p className="text-sm text-slate-500 mt-1">No compatible outstanding obligations found.</p>
                        ) : (
                          <div className="space-y-1 mt-1 max-h-40 overflow-y-auto border rounded p-2">
                            {compatibleObligations.map((ob: any) => (
                              <label key={ob.ledgerId} className="flex items-center gap-2 cursor-pointer p-1 rounded hover:bg-slate-50">
                                <input type="radio" name="creditTarget" checked={selectedCreditTarget?.ledgerId === ob.ledgerId}
                                  onChange={() => setSelectedCreditTarget(ob)} className="accent-emerald-600" />
                                <span className="text-sm flex-1">{ob.reference} — Outstanding: {fmt(ob.remainingOutstanding)}</span>
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  <div>
                    <Label>Recovery Amount</Label>
                    <Input type="number" step="0.01" min="0"
                      max={creditRecoverySource.remaining ?? creditRecoverySource.available ?? 0}
                      value={creditRecoveryAmount}
                      onChange={e => setCreditRecoveryAmount(Number(e.target.value))} />
                    <button type="button" className="text-[11px] text-emerald-700 underline mt-0.5"
                      onClick={() => {
                        const max = Math.min(
                          creditRecoverySource.remaining ?? creditRecoverySource.available ?? 0,
                          selectedCreditTarget?.remainingOutstanding ?? Infinity
                        )
                        setCreditRecoveryAmount(max)
                      }}>
                      Apply maximum
                    </button>
                  </div>

                  {creditRecoveryAmount > 0 && (
                    <Card className="bg-slate-50">
                      <CardContent className="p-3 text-sm space-y-1">
                        <p className="text-xs font-medium text-slate-600 mb-1">Recovery Preview</p>
                        <div className="flex justify-between"><span>Credit being consumed:</span><span className="font-medium">{fmt(creditRecoveryAmount)}</span></div>
                        {selectedCreditTarget !== null && selectedCreditTarget?.ledgerId && (
                          <div className="flex justify-between"><span>Obligation offset:</span><span>{selectedCreditTarget.reference}</span></div>
                        )}
                        <div className="flex justify-between"><span>Cash movement:</span><span>{selectedCreditTarget !== null ? "None (non-cash)" : fmt(creditRecoveryAmount) + " (Money In)"}</span></div>
                        <div className="flex justify-between font-medium"><span>Remaining credit after:</span><span>{fmt(Math.max(0, (creditRecoverySource.remaining ?? creditRecoverySource.available ?? 0) - creditRecoveryAmount))}</span></div>
                      </CardContent>
                    </Card>
                  )}
                </div>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setCreditDialog(false)}>Cancel</Button>
                <Button disabled={saving || creditRecoveryAmount <= 0 || (selectedCreditTarget !== null && !selectedCreditTarget?.ledgerId)}
                  onClick={async () => {
                    setSaving(true)
                    try {
                      if (selectedCreditTarget !== null && selectedCreditTarget?.ledgerId) {
                        // Apply against liability
                        await utilizeCredit(farmId, {
                          sourceType: creditRecoverySource.source_type,
                          sourceId: creditRecoverySource.source_id,
                          targetType: selectedCreditTarget.sourceType,
                          targetId: selectedCreditTarget.sourceId,
                          amount: creditRecoveryAmount,
                        })
                        toast({ title: "Credit applied against tax liability" })
                      } else {
                        // Record as refund
                        await openPayDialog("Refund", creditRecoveryAmount)
                        setCreditDialog(false)
                        setSaving(false)
                        return
                      }
                      setCreditDialog(false)
                      // Refresh relevant data
                      getTaxCredits(farmId).then((r) => setCreditRecords(r ?? [])).catch(() => {})
                      if (tab === "pending") getPendingPayments(farmId).then((r) => { setPendingItems(r.items ?? []); setPendingSummary(r.summary ?? null) }).catch(() => {})
                      load()
                    } catch (e: any) {
                      toast({ title: "Error", description: e.message, variant: "destructive" })
                    }
                    setSaving(false)
                  }}>
                  {saving ? "Processing..." : selectedCreditTarget !== null ? "Apply Credit" : "Record Refund"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ============ PAYMENT DETAIL DIALOG (692) ============ */}
          <Dialog open={paymentDetailDialog} onOpenChange={setPaymentDetailDialog}>
            <DialogContent className="max-w-lg">
              <DialogHeader><DialogTitle>Payment Details</DialogTitle></DialogHeader>
              {paymentDetail && (
                <div className="space-y-3">
                  {paymentDetail.payment && (
                    <div className="text-sm space-y-1">
                      <div className="flex justify-between"><span className="text-slate-500">Payment ID:</span><span>#{paymentDetail.payment.generictaxpaymentid}</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">Type:</span><span>{paymentDetail.payment.paymenttype}</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">Amount:</span><span className="font-bold">{fmt(paymentDetail.payment.paymentamount)}</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">Date:</span><span>{paymentDetail.payment.paymentdate}</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">Method:</span><span>{paymentDetail.payment.paymentmethod || "—"}</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">Status:</span><span><Badge variant={paymentDetail.payment.status === "Reversed" ? "destructive" : "outline"}>{paymentDetail.payment.status}</Badge></span></div>
                      {paymentDetail.payment.governmentreference && (
                        <div className="flex justify-between"><span className="text-slate-500">Gov Reference:</span><span>{paymentDetail.payment.governmentreference}</span></div>
                      )}
                      {paymentDetail.authority?.name && (
                        <div className="flex justify-between"><span className="text-slate-500">Authority:</span><span>{paymentDetail.authority.name}</span></div>
                      )}
                    </div>
                  )}
                  {paymentDetail.allocations && paymentDetail.allocations.length > 0 && (
                    <div>
                      <p className="text-xs font-medium text-slate-600 mb-1">Settlement Allocations</p>
                      <Table>
                        <TableHeader><TableRow>
                          <TableHead>Obligation</TableHead>
                          <TableHead className="text-right">Allocated</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {paymentDetail.allocations.map((a: any) => (
                            <TableRow key={a.allocationId}>
                              <TableCell className="text-sm">{a.reference}</TableCell>
                              <TableCell className="text-sm text-right font-medium">{fmt(a.allocatedAmount)}</TableCell>
                              <TableCell><Badge variant={a.status === "Reversed" ? "destructive" : "outline"}>{a.status}</Badge></TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                  {(!paymentDetail.allocations || paymentDetail.allocations.length === 0) && (
                    <p className="text-sm text-slate-500">This payment was recorded without individual obligation allocations (legacy payment).</p>
                  )}
                </div>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setPaymentDetailDialog(false)}>Close</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ============ PAYMENT REVERSAL DIALOG ============ */}
          <Dialog open={reversalDialog} onOpenChange={setReversalDialog}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle className="text-red-700">Reverse Tax Payment</DialogTitle>
                <p className="text-xs text-slate-500">This will restore all affected obligation allocations back to outstanding status.</p>
              </DialogHeader>
              {reversalTarget && (
                <div className="space-y-4">
                  <Card className="bg-red-50/50 border-red-200">
                    <CardContent className="p-3 text-sm space-y-1">
                      <div className="flex justify-between"><span className="text-slate-600">Payment ID:</span><span>#{reversalTarget.payment_id ?? reversalTarget.generictaxpaymentid}</span></div>
                      <div className="flex justify-between"><span className="text-slate-600">Amount:</span><span className="font-bold">{fmt(reversalTarget.payment_amount)}</span></div>
                      <div className="flex justify-between"><span className="text-slate-600">Date:</span><span>{reversalTarget.payment_date}</span></div>
                      <div className="flex justify-between"><span className="text-slate-600">Authority:</span><span>{reversalTarget.authority_name || "—"}</span></div>
                    </CardContent>
                  </Card>
                  <div>
                    <Label>Reason for Reversal *</Label>
                    <Textarea value={reversalReason} onChange={e => setReversalReason(e.target.value)} rows={3} placeholder="Explain why this payment is being reversed..." />
                  </div>
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800">
                    <strong>Warning:</strong> Reversing this payment will restore {fmt(reversalTarget.payment_amount)} to outstanding obligations. The original payment record will be preserved with &quot;Reversed&quot; status.
                  </div>
                </div>
              )}
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setReversalDialog(false)}>Cancel</Button>
                <Button variant="destructive" disabled={saving || !reversalReason.trim()} onClick={async () => {
                  if (!reversalTarget || !reversalReason.trim()) return
                  setSaving(true)
                  try {
                    await reversePayment(farmId, reversalTarget.payment_id ?? reversalTarget.generictaxpaymentid, reversalReason)
                    toast({ title: "Payment reversed", description: `${fmt(reversalTarget.payment_amount)} restored to outstanding obligations.` })
                    setReversalDialog(false)
                    setPayments(await getTaxPaymentsList(farmId).catch(() => []))
                    load()
                    if (tab === "pending") getPendingPayments(farmId).then((res) => { setPendingItems(res.items ?? []); setPendingSummary(res.summary ?? null) }).catch(() => {})
                  } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
                  setSaving(false)
                }}>{saving ? "Reversing..." : "Confirm Reversal"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}
