"use client"

// Generic Tax Management (migration 628-631).
// Full operational tax visibility with 8 tabs.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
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
  FileText, History, CreditCard, ArrowUpCircle, ArrowDownCircle,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import {
  type CompanyTaxSettings, type TaxSummary, type TaxPaymentInput, type TaxReturnInput,
  getCompanyTaxSettings, getTaxSummary,
  getSalesTaxRegister, getPurchaseTaxRegister, getTaxLiabilities, getTaxCredits,
  getTaxPaymentsList, getTaxHistory, recordTaxPayment,
  getTaxAuthorities, getTaxRegistrations, type TaxAuthority, type TaxRegistration,
  getTaxReturns, upsertTaxReturn, fileTaxReturn, updateTaxReturnStatus,
  getTaxByProject, getPendingPayments,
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
        <p className={`text-2xl font-bold ${colors[variant]}`}>{value}</p>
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
    if (!farmId || !settings?.taxEnabled) return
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
        else if (tab === "credits") getTaxCredits(farmId).then(setCreditRecords).catch(() => setCreditRecords([]))
        else if (tab === "payments") setPayments(await getTaxPaymentsList(farmId))
        else if (tab === "returns") setReturns(await getTaxReturns(farmId))
        else if (tab === "history") setHistory(await getTaxHistory(farmId))
      } catch {}
    }
    f()
  }, [tab, farmId, settings?.taxEnabled])

  const openPayDialog = (type: "Payment" | "Refund", prefillAmount?: number) => {
    setPayType(type)
    const amount = prefillAmount ?? (type === "Payment" ? (summary?.outstandingPayable ?? 0) : 0)
    setPayForm({ paymentType: type, paymentAmount: amount > 0 ? amount : 0, paymentDate: new Date().toISOString().slice(0, 10), paymentMethod: "Bank" })
    if (authorities.length === 0 && farmId) {
      Promise.all([getTaxAuthorities(farmId), getTaxRegistrations(farmId), getCashAccounts()]).then(([a, r, ca]) => {
        setAuthorities(a); setRegistrations(r); setCashAccounts(ca)
        // Pre-select first active cash account
        const first = ca.find((c) => c.isActive)
        if (first) setPayForm((f) => ({ ...f, genericCashAccountId: first.genericCashAccountId }))
      }).catch(() => {})
    } else {
      const first = cashAccounts.find((c) => c.isActive)
      if (first) setPayForm((f) => ({ ...f, genericCashAccountId: first.genericCashAccountId }))
    }
    setPayDialog(true)
  }

  const handleRecordPayment = async () => {
    if (!payForm.paymentAmount || payForm.paymentAmount <= 0) return
    setSaving(true)
    try {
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
              <h1>VAT INVOICE</h1>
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
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <Calculator className="h-6 w-6 text-emerald-600" /> Tax Management
              </h1>
              <p className="text-sm text-slate-500 mt-1">Track taxes charged, paid on purchases, recoverable credits, outstanding liabilities, government payments and tax returns.</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => openPayDialog("Payment")}><Banknote className="h-4 w-4 mr-1" /> Record Tax Payment</Button>
              <Button variant="outline" size="sm" onClick={() => openPayDialog("Refund")}><ArrowDownCircle className="h-4 w-4 mr-1" /> Record Tax Refund</Button>
              <Button variant="outline" size="sm" asChild><Link href="/generic-tax-settings"><Settings className="h-4 w-4 mr-1" /> Tax Settings</Link></Button>
            </div>
          </div>

          {!taxEnabled ? (
            <Card className="max-w-2xl">
              <CardContent className="p-8 text-center">
                <Calculator className="h-12 w-12 text-slate-300 mx-auto mb-4" />
                <h2 className="text-lg font-medium text-slate-700 mb-2">Tax Management Not Enabled</h2>
                <p className="text-sm text-slate-500 mb-4">Enable automated tax calculations in Tax Settings to start tracking.</p>
                <Button asChild><Link href="/generic-tax-settings">Go to Tax Settings</Link></Button>
              </CardContent>
            </Card>
          ) : (
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="flex flex-wrap">
                <TabsTrigger value="overview">Overview</TabsTrigger>
                <TabsTrigger value="sales-taxes">Sales Taxes</TabsTrigger>
                <TabsTrigger value="purchase-taxes">Purchase & Expense Taxes</TabsTrigger>
                <TabsTrigger value="liabilities">Tax Liabilities</TabsTrigger>
                <TabsTrigger value="pending">Pending Payments</TabsTrigger>
                <TabsTrigger value="credits">Tax Credits & Refunds</TabsTrigger>
                <TabsTrigger value="payments">Tax Payments</TabsTrigger>
                <TabsTrigger value="returns">Tax Returns</TabsTrigger>
                <TabsTrigger value="history">History</TabsTrigger>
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
                  <CardHeader><CardTitle>Sales Tax Register</CardTitle></CardHeader>
                  <CardContent className="p-0">
                    {salesRegister.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">No taxable sales recorded yet.</p>
                    ) : (
                      <Table>
                        <TableHeader><TableRow>
                          <TableHead>Date</TableHead><TableHead>Receipt</TableHead><TableHead>Customer</TableHead>
                          <TableHead>Product/Service</TableHead><TableHead>Tax Method</TableHead><TableHead className="text-right">Rate</TableHead>
                          <TableHead className="text-right">Taxable</TableHead><TableHead className="text-right">Tax</TableHead>
                          <TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {salesRegister.map((r, i) => (
                            <TableRow key={i}>
                              <TableCell className="text-sm">{r.sale_date}</TableCell>
                              <TableCell className="text-sm"><Link href={`/generic-sales/${r.sale_id}`} className="text-blue-600 underline">{r.receipt_number || `#${r.sale_id}`}</Link></TableCell>
                              <TableCell className="text-sm">{r.customer_name}</TableCell>
                              <TableCell className="text-sm">{r.product_or_service}</TableCell>
                              <TableCell><Badge variant={r.tax_calc_method === "Inclusive" ? "outline" : "secondary"}>{r.tax_calc_method || (r.tax_inclusive ? "Inclusive" : "Exclusive")}</Badge></TableCell>
                              <TableCell className="text-sm text-right">{r.tax_rate}%</TableCell>
                              <TableCell className="text-sm text-right">{fmt(r.taxable_amount)}</TableCell>
                              <TableCell className="text-sm text-right font-medium">{fmt(r.tax_amount)}</TableCell>
                              <TableCell className="text-sm text-right">{fmt(r.total_amount)}</TableCell>
                              <TableCell><Badge variant={r.payment_status === "Paid" ? "default" : "secondary"}>{r.payment_status}</Badge></TableCell>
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
                  <CardHeader><CardTitle>Purchase & Expense Tax Register</CardTitle></CardHeader>
                  <CardContent className="p-0">
                    {purchaseRegister.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">No taxable purchases or expenses recorded yet.</p>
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
                          {purchaseRegister.map((r, i) => (
                            <TableRow key={i}>
                              <TableCell className="text-sm">{r.transaction_date}</TableCell>
                              <TableCell><Badge variant="outline">{r.source_type}</Badge></TableCell>
                              <TableCell className="text-sm">{r.reference || `#${r.source_id}`}</TableCell>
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
                <div className="space-y-4">
                  {/* Net liability summary */}
                  {(() => {
                    const outputTax = liabilities.filter((r) => r.entry_type === "OutputTax" || r.entry_type === "OpeningLiability").reduce((s, r) => s + (r.net_amount || 0), 0)
                    const inputCredits = liabilities.filter((r) => r.entry_type === "InputTaxCredit" || r.entry_type === "OpeningCredit").reduce((s, r) => s + (r.net_amount || 0), 0)
                    const paymentsNet = liabilities.filter((r) => r.entry_type === "TaxPayment").reduce((s, r) => s + (r.net_amount || 0), 0)
                    const netPayable = Math.max(outputTax - Math.abs(inputCredits) + paymentsNet, 0)
                    return liabilities.length > 0 ? (
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        <StatCard title="Output Tax (owed)" value={fmt(outputTax)} icon={ArrowUpCircle} variant="danger" description="Tax collected from sales" />
                        <StatCard title="Input Tax Credits" value={fmt(Math.abs(inputCredits))} icon={ArrowDownCircle} variant="success" description="Eligible credits from purchases" />
                        <StatCard title="Payments Made" value={fmt(Math.abs(paymentsNet))} icon={Receipt} description="Already paid to government" />
                        <StatCard title="Net Tax Payable" value={fmt(netPayable)} icon={Calculator} variant={netPayable > 0 ? "warning" : "success"} description="OutputTax − Credits − Payments" />
                      </div>
                    ) : null
                  })()}
                  <Card>
                    <CardHeader className="flex flex-row items-center justify-between">
                      <CardTitle>Tax Liabilities by Type</CardTitle>
                      {(summary?.outstandingPayable ?? 0) > 0 && (
                        <Button size="sm" onClick={() => openPayDialog("Payment")} className="bg-emerald-600 hover:bg-emerald-700">
                          <Banknote className="h-4 w-4 mr-1" /> Pay Tax ({fmt(summary?.outstandingPayable ?? 0)})
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="p-0">
                      {liabilities.length === 0 ? (
                        <p className="text-sm text-slate-500 text-center py-8">No tax liabilities recorded yet.</p>
                      ) : (
                        <Table>
                          <TableHeader><TableRow>
                            <TableHead>Entry Type</TableHead><TableHead className="text-right">Debit</TableHead>
                            <TableHead className="text-right">Credit</TableHead><TableHead className="text-right">Net</TableHead>
                            <TableHead className="text-right">Records</TableHead>
                          </TableRow></TableHeader>
                          <TableBody>
                            {liabilities.map((r, i) => (
                              <TableRow key={i}>
                                <TableCell className="font-medium">{r.entry_type}</TableCell>
                                <TableCell className="text-right">{fmt(r.total_debit)}</TableCell>
                                <TableCell className="text-right">{fmt(r.total_credit)}</TableCell>
                                <TableCell className="text-right font-bold">{fmt(r.net_amount)}</TableCell>
                                <TableCell className="text-right">{r.record_count}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                      <div className="px-4 py-3 border-t bg-slate-50 text-xs text-slate-500">
                        <strong>Note:</strong> InputTax is tax paid to suppliers on purchases — it is not a government liability.
                        Only OutputTax (less eligible credits and payments made) is owed to the government.
                      </div>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              {/* ============ PENDING PAYMENTS (676) ============ */}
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
                    <CardHeader className="flex flex-row items-center justify-between">
                      <CardTitle>Individual Outstanding Tax Obligations</CardTitle>
                      {(pendingSummary?.netOutstanding ?? 0) > 0 && (
                        <Button size="sm" onClick={() => openPayDialog("Payment", pendingSummary?.netOutstanding)} className="bg-emerald-600 hover:bg-emerald-700">
                          <Banknote className="h-4 w-4 mr-1" /> Record Tax Payment ({fmt(pendingSummary?.netOutstanding ?? 0)})
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="p-0">
                      {pendingItems.length === 0 ? (
                        <p className="text-sm text-slate-500 text-center py-8">No outstanding tax obligations. All recognised taxes have been settled.</p>
                      ) : (
                        <Table>
                          <TableHeader><TableRow>
                            <TableHead>Date</TableHead>
                            <TableHead>Reference</TableHead>
                            <TableHead>Source</TableHead>
                            <TableHead>Tax Type</TableHead>
                            <TableHead>Authority</TableHead>
                            <TableHead className="text-right">Tax Amount</TableHead>
                            <TableHead>Description</TableHead>
                            <TableHead className="text-right">Action</TableHead>
                          </TableRow></TableHeader>
                          <TableBody>
                            {pendingItems.map((r, i) => (
                              <TableRow key={r.ledgerId ?? i}>
                                <TableCell className="text-sm">{r.transactionDate?.slice(0, 10)}</TableCell>
                                <TableCell className="text-sm font-medium">{r.reference}</TableCell>
                                <TableCell className="text-sm">{r.sourceType}</TableCell>
                                <TableCell className="text-sm"><Badge variant="outline">{r.taxType}</Badge></TableCell>
                                <TableCell className="text-sm">{r.authorityName ?? "—"}</TableCell>
                                <TableCell className="text-sm text-right font-semibold">{fmt(r.originalTax)}</TableCell>
                                <TableCell className="text-sm text-slate-500">{r.description}</TableCell>
                                <TableCell className="text-right">
                                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => {
                                    openPayDialog("Payment", r.originalTax)
                                    // Pre-fill authority from this obligation
                                    if (r.taxAuthorityId) {
                                      setPayForm((f) => ({ ...f, taxAuthorityId: r.taxAuthorityId, notes: `Payment for ${r.reference} — ${r.description || r.taxType}` }))
                                    }
                                  }}>
                                    <Banknote className="h-3 w-3 mr-1" /> Pay
                                  </Button>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              {/* ============ TAX CREDITS & REFUNDS ============ */}
              <TabsContent value="credits">
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-4">
                    <StatCard title="Recoverable Tax" value={fmt(summary?.recoverableTax ?? 0)} icon={CreditCard} variant="success" />
                    <StatCard title="Tax Payments Made" value={fmt(summary?.taxPaymentsMade ?? 0)} icon={Receipt} />
                    <StatCard title="Available Credits" value={fmt(summary?.availableCredits ?? 0)} icon={CreditCard} variant="success" />
                  </div>
                  <Card>
                    <CardHeader>
                      <div className="flex items-center justify-between">
                        <CardTitle>Individual Tax Credit Records</CardTitle>
                        <Button size="sm" variant="outline" onClick={() => openPayDialog("Refund")}>
                          <ArrowDownCircle className="h-4 w-4 mr-1" /> Record Tax Refund
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="p-0">
                      {creditRecords.length === 0 ? (
                        <p className="text-sm text-slate-500 text-center py-8">No recoverable tax credits recorded yet. Credits are created from approved purchases with recoverable tax.</p>
                      ) : (
                        <Table>
                          <TableHeader><TableRow>
                            <TableHead>Date</TableHead>
                            <TableHead>Reference</TableHead>
                            <TableHead>Source</TableHead>
                            <TableHead>Credit Type</TableHead>
                            <TableHead>Authority</TableHead>
                            <TableHead className="text-right">Original Credit</TableHead>
                            <TableHead className="text-right">Available</TableHead>
                            <TableHead>Description</TableHead>
                          </TableRow></TableHeader>
                          <TableBody>
                            {creditRecords.map((r: any, i: number) => (
                              <TableRow key={r.ledger_id ?? i}>
                                <TableCell className="text-sm">{r.transaction_date?.toString().slice(0, 10)}</TableCell>
                                <TableCell className="text-sm font-medium">{r.reference}</TableCell>
                                <TableCell className="text-sm">{r.source_type}</TableCell>
                                <TableCell className="text-sm"><Badge variant="outline">{r.credit_type}</Badge></TableCell>
                                <TableCell className="text-sm">{r.authority_name ?? "—"}</TableCell>
                                <TableCell className="text-sm text-right">{fmt(r.original_credit)}</TableCell>
                                <TableCell className="text-sm text-right font-semibold text-emerald-600">{fmt(r.available)}</TableCell>
                                <TableCell className="text-sm text-slate-500">{r.description}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              {/* ============ TAX PAYMENTS ============ */}
              <TabsContent value="payments">
                <Card>
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <CardTitle>Tax Payments & Refunds</CardTitle>
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => openPayDialog("Payment")}><Banknote className="h-4 w-4 mr-1" /> Record Payment</Button>
                        <Button size="sm" variant="outline" onClick={() => openPayDialog("Refund")}><ArrowDownCircle className="h-4 w-4 mr-1" /> Record Refund</Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {payments.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">No tax payments or refunds recorded yet.</p>
                    ) : (
                      <Table>
                        <TableHeader><TableRow>
                          <TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Amount</TableHead>
                          <TableHead>Method</TableHead><TableHead>Authority</TableHead><TableHead>Reference</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {payments.map((r, i) => (
                            <TableRow key={i}>
                              <TableCell className="text-sm">{r.payment_date}</TableCell>
                              <TableCell><Badge variant={r.payment_type === "Refund" ? "default" : "secondary"}>{r.payment_type}</Badge></TableCell>
                              <TableCell className="text-sm text-right font-medium">{fmt(r.payment_amount)}</TableCell>
                              <TableCell className="text-sm">{r.payment_method || "—"}</TableCell>
                              <TableCell className="text-sm">{r.authority_name || "—"}</TableCell>
                              <TableCell className="text-sm">{r.government_reference || "—"}</TableCell>
                              <TableCell><Badge variant="outline">{r.status}</Badge></TableCell>
                            </TableRow>
                          ))}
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
                  <CardHeader><CardTitle>Tax History</CardTitle></CardHeader>
                  <CardContent className="p-0">
                    {history.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">No tax history yet.</p>
                    ) : (
                      <Table>
                        <TableHeader><TableRow>
                          <TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Source</TableHead>
                          <TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead>
                          <TableHead>Description</TableHead><TableHead>By</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {history.map((r, i) => (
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
          )}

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

          {/* ============ RECORD TAX PAYMENT / REFUND DIALOG ============ */}
          <Dialog open={payDialog} onOpenChange={setPayDialog}>
            <DialogContent className="max-w-lg">
              <DialogHeader><DialogTitle>Record Tax {payType}</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>{payType} Amount *</Label>
                    <Input type="number" step="0.01" min="0" value={payForm.paymentAmount ?? ""} onChange={e => setPayForm(f => ({ ...f, paymentAmount: Number(e.target.value) }))} />
                    {payType === "Payment" && (summary?.outstandingPayable ?? 0) > 0 && (payForm.paymentAmount ?? 0) !== (summary?.outstandingPayable ?? 0) && (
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
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Reporting Period Start</Label><Input type="date" value={payForm.reportingPeriodStart ?? ""} onChange={e => setPayForm(f => ({ ...f, reportingPeriodStart: e.target.value }))} /></div>
                  <div><Label>Reporting Period End</Label><Input type="date" value={payForm.reportingPeriodEnd ?? ""} onChange={e => setPayForm(f => ({ ...f, reportingPeriodEnd: e.target.value }))} /></div>
                </div>
                <div><Label>Government Reference</Label><Input value={payForm.governmentReference ?? ""} onChange={e => setPayForm(f => ({ ...f, governmentReference: e.target.value }))} placeholder="Payment reference number" /></div>
                <div><Label>Notes</Label><Textarea value={payForm.notes ?? ""} onChange={e => setPayForm(f => ({ ...f, notes: e.target.value }))} rows={2} /></div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={generateVatInvoice} onChange={e => setGenerateVatInvoice(e.target.checked)} className="accent-emerald-600 h-4 w-4" />
                  <span className="text-sm font-medium">Generate VAT Invoice for this {payType.toLowerCase()}</span>
                </label>

                {payForm.paymentAmount && payForm.paymentAmount > 0 && (
                  <Card className="bg-slate-50">
                    <CardContent className="p-3 text-sm space-y-1">
                      <div className="flex justify-between"><span>This {payType.toLowerCase()}:</span><span className="font-bold">{fmt(payForm.paymentAmount)}</span></div>
                      <div className="flex justify-between"><span>{payType === "Refund" ? "Money In:" : "Money Out:"}</span><span className="font-medium">{fmt(payForm.paymentAmount)}</span></div>
                      {payType === "Payment" && (summary?.outstandingPayable ?? 0) > 0 && (
                        <div className="flex justify-between"><span>Outstanding before:</span><span>{fmt(summary?.outstandingPayable ?? 0)}</span></div>
                      )}
                      {payType === "Payment" && (summary?.outstandingPayable ?? 0) > 0 && (
                        <div className="flex justify-between font-medium"><span>Remaining after:</span><span>{fmt(Math.max(0, (summary?.outstandingPayable ?? 0) - (payForm.paymentAmount ?? 0)))}</span></div>
                      )}
                      <div className="flex justify-between text-slate-500"><span>P&L effect:</span><span>None (settlement of existing {payType === "Refund" ? "credit" : "liability"})</span></div>
                    </CardContent>
                  </Card>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setPayDialog(false)}>Cancel</Button>
                <Button onClick={handleRecordPayment} disabled={saving || !payForm.paymentAmount || payForm.paymentAmount <= 0}>{saving ? "Recording..." : `Record ${payType}`}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}
