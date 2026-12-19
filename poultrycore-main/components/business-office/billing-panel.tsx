"use client"

// Administration → Subscription & Billing (spec Part 22).
//
// Layout follows the shape of a professional SaaS billing centre: one hero
// card anchors the state (plan · market · trial) and the money (next bill +
// Pay — the CTA lives beside the number it pays), companies are a divided
// list rather than a card grid so six rows scan like a statement, totals are
// the list's footer, and invoices/payments share one tabbed card. Unpriced
// companies get a quiet "Pricing pending" pill, not an alarm-coloured card —
// they are informational, nothing is wrong.
//
// Payment truth: returning with ?billing=success only names a reference to
// VERIFY with the provider; the redirect itself never marks anything paid.

import { MARKET_CHANGE_REASONS } from "@/lib/reversal-reasons"
import { ReasonSelect } from "@/components/ui/reason-select"
import { useCallback, useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Inter } from "next/font/google"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { Loader2, CreditCard, Info, Building2, Bird, Droplets, ShoppingBag, BedDouble, UtensilsCrossed, ChevronDown } from "lucide-react"
import {
  getBillingSummary,
  getPlatformInvoices,
  getPlatformPayments,
  startPlatformCheckout,
  verifyPlatformPayment,
  explainCompanyPricing,
  previewMarket,
  requestMarketChange,
  cancelMarketChange,
  setBillingCycle,
  cancelSubscription,
  reactivateSubscription,
  setAutoRenew,
  type BillingSummary,
  type PlatformInvoice,
  type PlatformPayment,
  type PricingExplain,
  type CompanyBillingRow,
  type MarketChangePreview,
  getPublicPricing,
  getCurrencies,
  getPricingContexts,
  getCyclePreview,
  type PricingContext,
  type CyclePreview,
  type SavingsDetail,
} from "@/lib/api/platform-billing"
import { PUBLIC_PLANS, plansFromApi, type PublicPlan } from "@/lib/billing/public-pricing"
import { PlanCard } from "@/components/billing/plan-card"
import { setBillingLock } from "@/components/auth/subscription-guard"
import { getOrganizationProfile } from "@/lib/api/admin"
import { getFxRate, type FxRate } from "@/lib/api/fx"

const RETURN_PATH = "/business-office/billing"

// The statement card is set in Inter — the numbers-heavy part of the page
// reads best with Inter's tabular figures; the rest of the app stays Geist.
const inter = Inter({ subsets: ["latin"], display: "swap" })

function money(v: number | null | undefined, currency: string) {
  if (v === null || v === undefined) return "—"
  return `${currency} ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Readable currency option, e.g. "₦ NGN — Nigerian Naira" (symbol + code + name), derived
 *  from the browser's Intl data so nothing is hard-coded. Falls back to the bare code. */
function currencyLabel(code: string): string {
  try {
    const sym = new Intl.NumberFormat(undefined, { style: "currency", currency: code, currencyDisplay: "narrowSymbol" })
      .formatToParts(0).find((p) => p.type === "currency")?.value
    const name = new Intl.DisplayNames(undefined, { type: "currency" }).of(code)
    return [sym && sym !== code ? sym : "", code, name && name.toUpperCase() !== code ? `— ${name}` : ""]
      .filter(Boolean).join(" ")
  } catch {
    return code
  }
}

/**
 * Display-only "≈ local currency" estimate shown under a charged amount. The
 * charge itself stays in the billed currency (USD on the Stripe market); this
 * is a convenience so the owner sees roughly what it is in their own currency.
 * Renders nothing when there is no rate (same currency, or the rate provider is
 * unavailable) so the amount above it always stands on its own.
 */
function ConvertedEstimate({
  amount, fx, localCcy, className,
}: {
  amount: number | null | undefined
  fx: FxRate | null
  localCcy: string
  className?: string
}) {
  if (!fx || !localCcy || amount === null || amount === undefined) return null
  return (
    <span className={className ?? "mt-0.5 block text-xs font-medium tabular-nums text-slate-400"}>
      ≈ {money(amount * fx.rate, localCcy)}
    </span>
  )
}

/** Tier badges carry the plan ladder's visual weight: higher tier, warmer colour. */
function TierBadge({ name }: { name?: string | null }) {
  if (!name) return <span className="text-slate-400">—</span>
  const n = name.toLowerCase()
  const cls =
    n === "growth"
      ? "bg-indigo-50 text-indigo-700 ring-indigo-600/20"
      : n === "business"
        ? "bg-violet-50 text-violet-700 ring-violet-600/20"
        : n === "enterprise"
          ? "bg-amber-50 text-amber-800 ring-amber-600/20"
          : "bg-slate-50 text-slate-600 ring-slate-500/20"
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}`}>
      {name}
    </span>
  )
}

function StatusBadge({ status }: { status: string }) {
  const s = status.toLowerCase()
  const cls =
    s === "active" || s === "paid" || s === "succeeded"
      ? "bg-green-50 text-green-700 ring-green-600/20"
      : s === "trial" || s === "open" || s === "evaluation"
        ? "bg-amber-50 text-amber-800 ring-amber-600/20"
        : s === "pastdue" || s === "failed" || s === "suspended"
          ? "bg-red-50 text-red-700 ring-red-600/20"
          : "bg-slate-50 text-slate-600 ring-slate-500/20"
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}`}>
      {status}
    </span>
  )
}

/** Soft-tinted icon tile per business type — the row's visual anchor. */
function TypeTile({ type }: { type: string }) {
  const t = type.toLowerCase()
  const [Icon, cls] =
    t === "poultry"
      ? ([Bird, "bg-amber-50 text-amber-600 ring-amber-600/10"] as const)
      : t === "water"
        ? ([Droplets, "bg-sky-50 text-sky-600 ring-sky-600/10"] as const)
        : t === "hotel"
          ? ([BedDouble, "bg-rose-50 text-rose-600 ring-rose-600/10"] as const)
          : t === "restaurant"
            ? ([UtensilsCrossed, "bg-orange-50 text-orange-600 ring-orange-600/10"] as const)
            : t === "generic"
              ? ([ShoppingBag, "bg-violet-50 text-violet-600 ring-violet-600/10"] as const)
              : ([Building2, "bg-slate-100 text-slate-500 ring-slate-500/10"] as const)
  return (
    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset ${cls}`}>
      <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
    </div>
  )
}

/** Companies grouped per business type: the type row is a dropdown — click it
 *  and that type's companies unfold beneath; every type behaves the same. */
function CompanyTypeGroup({ family, rows, open, onToggle, onExplain, currencyCode }: {
  family: string
  rows: CompanyBillingRow[]
  open: boolean
  onToggle: () => void
  onExplain: (farmId: string) => void
  currencyCode: string
}) {
  const billed = rows.filter(
    (c) => c.pricingStatus === "Resolved" || c.pricingStatus === "CustomPrice" || c.pricingStatus === "Grandfathered"
  )
  const subtotal = billed.reduce((a, c) => a + (c.monthlyAmount ?? 0), 0)
  const needsAttention = rows.some(
    (c) => c.pricingStatus === "ScaleSetupRequired" || c.pricingStatus === "PricingNotConfigured"
  )
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 bg-slate-50/40 px-4 py-3 text-left transition-colors hover:bg-slate-50 sm:px-6"
      >
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <TypeTile type={family} />
          <div className="min-w-0">
            <p className="text-[15px] font-semibold leading-5 tracking-[-0.01em] text-slate-900">{family}</p>
            <p className="text-xs leading-4 text-slate-500">
              {rows.length} {rows.length === 1 ? "company" : "companies"} · {billed.length} billed
            </p>
          </div>
        </div>
        {needsAttention && !open && (
          <span className="hidden items-center gap-1.5 text-xs font-medium text-amber-700 sm:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
            Needs attention
          </span>
        )}
        <div className="w-36 text-right">
          {subtotal > 0 ? (
            <span className="tabular-nums text-[15px] font-semibold tracking-[-0.01em] text-slate-900">
              {money(subtotal, currencyCode)}
              <span className="ml-0.5 text-xs font-normal text-slate-400">/mo</span>
            </span>
          ) : (
            <span className="text-slate-300">—</span>
          )}
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}
          strokeWidth={1.75}
        />
      </button>
      {open && (
        <div className="divide-y divide-slate-100 border-t border-slate-100 bg-white pl-2 sm:pl-4">
          {rows.map((c) => (
            <CompanyRow key={c.farmId} c={c} onExplain={onExplain} />
          ))}
        </div>
      )}
    </div>
  )
}

/** One statement row per company. */
function metricLabel(metricType: string, n: number) {
  if (metricType === "ActiveBirdCount") return n === 1 ? "active bird" : "active birds"
  if (metricType === "ActiveAnimalCount") return n === 1 ? "active animal" : "active animals"
  if (metricType === "ActiveProductionLines") return n === 1 ? "active production line" : "active production lines"
  return n === 1 ? "unit" : "units"
}

function CompanyRow({ c, onExplain }: { c: CompanyBillingRow; onExplain: (farmId: string) => void }) {
  const unpriced = c.pricingStatus === "PricingNotConfigured"
  const setupRequired = c.pricingStatus === "ScaleSetupRequired"
  const evaluation = c.pricingStatus === "Evaluation"
  const inactive = c.participationStatus !== "Active" && c.participationStatus !== "EnterpriseContract"

  return (
    <div className="group flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3.5 transition-colors hover:bg-slate-50/60 sm:px-6">
      <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
        <TypeTile type={c.businessType} />
        <div className="min-w-0">
          <p className="truncate text-[15px] font-medium leading-5 tracking-[-0.01em] text-slate-900">{c.companyName}</p>
          <p className="text-xs leading-4 text-slate-500">{c.businessType}</p>
        </div>
      </div>

      <div className="hidden w-36 text-sm sm:block">
        {setupRequired ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
            Setup required
          </span>
        ) : c.metricType === "ManualScale" && c.metricValue === 0 ? (
          <span className="text-[13px] italic text-slate-400">No scale set</span>
        ) : (
          <span className="tabular-nums font-medium text-slate-700">
            {c.metricValue.toLocaleString()}
            <span className="font-normal text-slate-400"> {metricLabel(c.metricType, c.metricValue)}</span>
          </span>
        )}
      </div>

      <div className="w-24">
        {inactive ? <StatusBadge status={c.participationStatus} /> : <TierBadge name={c.tierName} />}
      </div>

      <div className="w-36 text-right">
        {setupRequired ? (
          // Spec 18: zero production lines is a SETUP state, never a Starter
          // bill and never "pricing pending" — pricing may be fully configured.
          <a href="/water-production-lines" className="text-xs font-medium text-indigo-600 hover:underline">
            Configure production lines
          </a>
        ) : unpriced ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
            Pricing pending
          </span>
        ) : evaluation ? (
          <span className="text-xs text-slate-500">
            Free until {c.evaluationUntilUtc ? new Date(c.evaluationUntilUtc).toLocaleDateString() : "review"}
          </span>
        ) : inactive ? (
          <span className="text-slate-300">—</span>
        ) : (
          <span className="tabular-nums text-[15px] font-semibold tracking-[-0.01em] text-slate-900">
            {money(c.monthlyAmount, c.currencyCode)}
            <span className="ml-0.5 text-xs font-normal text-slate-400">/mo</span>
          </span>
        )}
      </div>

      <Button
        variant="ghost"
        size="sm"
        className="h-8 w-8 p-0 text-slate-300 transition-colors hover:text-indigo-600 group-hover:text-slate-400"
        title="Why this price?"
        onClick={() => onExplain(c.farmId)}
      >
        <Info className="h-4 w-4" />
      </Button>
    </div>
  )
}

export function BillingPanel() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { toast } = useToast()

  const [summary, setSummary] = useState<BillingSummary | null>(null)
  const [invoices, setInvoices] = useState<PlatformInvoice[]>([])
  const [payments, setPayments] = useState<PlatformPayment[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [checkoutBusy, setCheckoutBusy] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [explain, setExplain] = useState<PricingExplain | null>(null)
  const [explainOpen, setExplainOpen] = useState(false)
  const [marketOpen, setMarketOpen] = useState(false)
  const [marketTarget, setMarketTarget] = useState("NG")
  const [marketReason, setMarketReason] = useState("")
  const [marketPreviewData, setMarketPreviewData] = useState<MarketChangePreview | null>(null)
  const [marketBusy, setMarketBusy] = useState(false)
  // Plan cards come from the backend presentation + price book (admin-app
  // spec 11-16) so admins edit copy/prices without deploys; the static ladder
  // is only the offline fallback. Vertical follows the org's first company.
  const [planCards, setPlanCards] = useState<PublicPlan[]>(PUBLIC_PLANS)
  // Currency the plan tiles are shown in ("" = the account's own currency). Loaded live.
  const [priceCurrency, setPriceCurrency] = useState("")
  const [currencies, setCurrencies] = useState<string[]>([])
  const [contexts, setContexts] = useState<PricingContext[]>([])
  const [context, setContext] = useState<PricingContext | null>(null)
  // The explorer toggle is DISPLAY ONLY (spec 5): it never touches the
  // subscription's real billing frequency.
  const [explorerCycle, setExplorerCycle] = useState<"monthly" | "annual">("monthly")
  const [cyclePrev, setCyclePrev] = useState<CyclePreview | null>(null)
  const [cycleOpen, setCycleOpen] = useState(false)
  const [cycleBusy, setCycleBusy] = useState(false)
  const [savingsOpen, setSavingsOpen] = useState(false)
  // Companies grouped by business type; each type row is a dropdown. All start
  // collapsed — click a type (Farm, Water, ...) and its companies unfold.
  const [openTypes, setOpenTypes] = useState<Set<string>>(new Set())
  // The owner's local currency (from their country at signup / Administration →
  // Default currency) and the live USD→local rate, for the display-only "≈ local"
  // estimate shown beside the charged amounts. Null rate = fall back to the
  // charged amount only (provider down, same currency, etc.).
  const [localCcy, setLocalCcy] = useState("")
  const [fx, setFx] = useState<FxRate | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    setLoadError("")
    try {
      const [s, inv, pay] = await Promise.all([
        getBillingSummary(),
        getPlatformInvoices(),
        getPlatformPayments(),
      ])
      setSummary(s)
      setBillingLock(!!s.mustSubscribe)
      setInvoices(inv)
      setPayments(pay)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load billing.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  useEffect(() => {
    getPricingContexts().then(setContexts).catch(() => {})
    getCurrencies().then(setCurrencies).catch(() => {})
    // The owner's local currency: the org Default currency (set from the country
    // chosen at signup). This is what the charged amount is converted TO for the
    // display-only estimate.
    getOrganizationProfile()
      .then((r) => { if (r.success && r.data?.businessOfficeCurrency) setLocalCcy(r.data.businessOfficeCurrency.toUpperCase()) })
      .catch(() => {})
  }, [])

  // Fetch the live USD→local (charged-currency → local-currency) rate once the
  // bill's currency and the owner's local currency are known AND differ. Rates
  // are cached server-side; a null result just hides the estimate.
  const billCurrency = summary?.preview?.currencyCode || summary?.account?.currencyCode || ""
  useEffect(() => {
    if (!billCurrency || !localCcy || billCurrency.toUpperCase() === localCcy) { setFx(null); return }
    let cancelled = false
    getFxRate(billCurrency, localCcy).then((r) => { if (!cancelled) setFx(r) }).catch(() => { if (!cancelled) setFx(null) })
    return () => { cancelled = true }
  }, [billCurrency, localCcy])

  // Default the plan-tile currency to the organization's own currency (set from
  // its country at signup), so pricing shows in the org's local currency unless
  // the viewer explicitly picks another. Only sets the initial default.
  useEffect(() => {
    if (summary?.account.currencyCode && !priceCurrency) setPriceCurrency(summary.account.currencyCode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary?.account?.currencyCode])

  // Default pricing context = a business type already in the organization
  // (spec 4); remembered for the page session only.
  useEffect(() => {
    if (!summary || context || contexts.length === 0) return
    // Default to a BILLED business type (resolved price), not just the first
    // company — otherwise owner and staff can land on different, sometimes
    // unpriced, types (e.g. a "needs attention" Water company).
    const billed = ["resolved", "customprice", "grandfathered"]
    const first =
      summary.companies.find((c) => billed.includes((c.pricingStatus || "").toLowerCase())) ??
      summary.companies[0]
    const match = first
      ? contexts.find((x) =>
          first.companyFamily.toLowerCase() === "generic"
            ? x.businessTemplateCode === first.businessType
            : x.billingProfileCode === first.billingProfileCode && !x.businessTemplateCode)
      : null
    setContext(match ?? contexts.find((x) => !x.businessTemplateCode) ?? contexts[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary, contexts])

  useEffect(() => {
    if (!context) return
    getPublicPricing(summary?.account.marketCode || "GH", context.billingProfileCode, context.businessTemplateCode ?? undefined, priceCurrency || undefined)
      .then((api) => {
        const mapped = plansFromApi(api)
        if (mapped.length > 0) setPlanCards(mapped)
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context, summary?.account?.marketCode, priceCurrency])

  const openCycleDialog = async () => {
    const target = summary?.account.billingCycle === "annual" ? "monthly" : "annual"
    setCycleOpen(true)
    setCyclePrev(null)
    try { setCyclePrev(await getCyclePreview(target as "monthly" | "annual")) } catch { setCycleOpen(false) }
  }

  useEffect(() => {
    const status = searchParams.get("billing")
    const reference = searchParams.get("reference") || searchParams.get("trxref")
    if (status === "success" && reference) {
      setVerifying(true)
      verifyPlatformPayment(reference)
        .then((r) => {
          toast({
            title: r.ok ? "Payment confirmed" : "Payment not confirmed yet",
            description: r.message,
            variant: r.ok ? undefined : "destructive",
          })
          if (r.ok) void reload()
        })
        .finally(() => {
          setVerifying(false)
          router.replace(RETURN_PATH)
        })
    } else if (status === "cancel") {
      toast({ title: "Checkout cancelled", description: "No changes were made." })
      router.replace(RETURN_PATH)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  const startCheckout = async () => {
    setCheckoutBusy(true)
    try {
      const base = `${window.location.origin}${RETURN_PATH}`
      const res = await startPlatformCheckout(`${base}?billing=success`, `${base}?billing=cancel`)
      if (!res.success || !res.checkoutUrl) {
        toast({ variant: "destructive", title: "Could not start checkout", description: res.message })
        return
      }
      window.location.href = res.checkoutUrl
    } finally {
      setCheckoutBusy(false)
    }
  }

  const openExplain = async (farmId: string) => {
    try {
      setExplain(await explainCompanyPricing(farmId))
      setExplainOpen(true)
    } catch (e) {
      toast({
        variant: "destructive",
        title: "No pricing details yet",
        description: e instanceof Error ? e.message : undefined,
      })
    }
  }

  const act = async (fn: () => Promise<{ ok: boolean; message: string }>) => {
    const r = await fn()
    toast({ title: r.ok ? "Done" : "Not changed", description: r.message, variant: r.ok ? undefined : "destructive" })
    if (r.ok) void reload()
  }

  const loadMarketPreview = async (code: string) => {
    setMarketTarget(code)
    setMarketPreviewData(null)
    try {
      setMarketPreviewData(await previewMarket(code))
    } catch {
      setMarketPreviewData(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-slate-600">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading your billing…
      </div>
    )
  }
  if (loadError || !summary) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{loadError || "Could not load billing."}</AlertDescription>
      </Alert>
    )
  }

  const { account: acct, preview, companies } = summary

  // Companies grouped by business type; each type row is a dropdown (plain
  // derivation — this sits after the loading early-returns, so no hook).
  const companyGroups = (() => {
    const order = ["Poultry", "Livestock", "Water", "Hotel", "Restaurant", "Generic"]
    const map = new Map<string, CompanyBillingRow[]>()
    for (const c of companies) {
      const family = c.companyFamily || c.businessType || "Other"
      if (!map.has(family)) map.set(family, [])
      map.get(family)!.push(c)
    }
    return [...map.entries()].sort(
      (a, b) =>
        (order.indexOf(a[0]) === -1 ? 99 : order.indexOf(a[0])) -
        (order.indexOf(b[0]) === -1 ? 99 : order.indexOf(b[0]))
    )
  })()
  const trialEnded = acct.status === "Trial" && (acct.trialDaysLeft ?? 0) <= 0
  const amountDue = preview.estimatedAmountDue ?? preview.total
  const paidThisPeriod = preview.amountPaid ?? 0
  const canPay = !preview.hasUnpricedCompanies && amountDue > 0
  const subStatusCls =
    acct.status === "Active" ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20"
      : acct.status === "PastDue" || acct.status === "Suspended" ? "bg-red-50 text-red-700 ring-red-600/20"
        : acct.status === "GracePeriod" ? "bg-amber-50 text-amber-700 ring-amber-600/20"
          : "bg-slate-100 text-slate-600 ring-slate-500/20"

  return (
    <div className="space-y-5">
      {summary.mustSubscribe && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
          <p className="font-semibold">Your free trial has ended.</p>
          <p className="mt-0.5">
            Subscribe to continue using VisibilityCore. Your data is safe and nothing has been deleted —
            the rest of the app unlocks the moment your payment is confirmed.
          </p>
        </div>
      )}
      {/* Notices — thin, informational, above the fold */}
      {summary.pendingTierChanges?.length > 0 && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 px-4 py-3 text-sm text-indigo-900">
          {summary.pendingTierChanges.map((p) => (
            <p key={p.farmId}>
              <strong>{p.companyName}</strong> now qualifies for <strong>{p.toTierName}</strong> — its plan
              changes from {p.fromTierName} on {new Date(p.effectiveDate).toLocaleDateString()}. Nothing
              changes mid-period.
            </p>
          ))}
        </div>
      )}
      {acct.pendingMarketCode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
          <span>
            Billing market changes to <strong>{acct.pendingMarketCode}</strong> on{" "}
            {acct.pendingMarketEffective ? new Date(acct.pendingMarketEffective).toLocaleDateString() : "next cycle"}.
          </span>
          <Button size="sm" variant="ghost" className="h-7 text-slate-500" onClick={() => void act(cancelMarketChange)}>
            Undo
          </Button>
        </div>
      )}
      {acct.cancelAtPeriodEnd && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50/60 px-4 py-3 text-sm text-red-900">
          <span>
            Your subscription will not renew. Full access continues through{" "}
            {acct.currentPeriodEnd ? new Date(acct.currentPeriodEnd).toLocaleDateString() : "the period end"}.
          </span>
          <Button size="sm" variant="outline" onClick={() => void act(reactivateSubscription)}>
            Reactivate
          </Button>
        </div>
      )}

      {/* Subscription status: is this account actually subscribed, does it renew,
          and what card is on file. Auto-renew is a per-account toggle. */}
      {!acct.billingExempt && acct.status !== "Trial" && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">Subscription</span>
                <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${subStatusCls}`}>
                  {acct.status}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {acct.currentPeriodEnd
                  ? (acct.autoRenew && acct.hasSavedCard
                      ? `Renews on ${new Date(acct.currentPeriodEnd).toLocaleDateString()}`
                      : `Paid through ${new Date(acct.currentPeriodEnd).toLocaleDateString()}`)
                  : "Not subscribed yet"}
                {acct.hasSavedCard && acct.cardLast4 && (
                  <> · {acct.cardBrand ?? "Card"} ••{acct.cardLast4}
                    {acct.cardExpMonth ? ` (exp ${String(acct.cardExpMonth).padStart(2, "0")}/${String(acct.cardExpYear ?? "").slice(-2)})` : ""}
                  </>
                )}
              </p>
              {acct.lastRenewalError && (acct.status === "PastDue" || (acct.renewalAttempts ?? 0) > 0) && (
                <p className="mt-0.5 text-xs text-amber-700">Last auto-renew didn't go through: {acct.lastRenewalError}</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-xs text-slate-500">Auto-renew</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!acct.autoRenew}
                aria-label="Toggle auto-renew"
                onClick={() => void act(() => setAutoRenew(!acct.autoRenew))}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${acct.autoRenew ? "bg-emerald-500" : "bg-slate-300"}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${acct.autoRenew ? "translate-x-4" : "translate-x-1"}`} />
              </button>
            </div>
          </div>
          {acct.autoRenew && !acct.hasSavedCard && (
            <p className="mt-2 text-xs text-slate-500">
              No card saved yet — your next payment saves a card, after which renewals run automatically.
            </p>
          )}
        </div>
      )}

      {/* Hero: state on the left, money + CTA on the right */}
      <Card className="overflow-hidden">
        <div className="flex flex-col sm:flex-row">
          <div className="flex-1 p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium text-slate-500">VisibilityCore subscription</p>
              <StatusBadge status={trialEnded ? "Trial ended" : acct.status} />
            </div>
            <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
              {acct.marketCode} · {acct.currencyCode}
              <span className="ml-2 align-middle text-sm font-normal capitalize text-slate-500">
                billed {acct.billingCycle}
              </span>
            </p>
            {acct.status === "Trial" && !trialEnded && (
              <p className="mt-1 text-sm text-slate-500">{acct.trialDaysLeft} trial days remaining</p>
            )}
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <button className="text-indigo-600 hover:underline" onClick={() => void openCycleDialog()}>
                Switch to {acct.billingCycle === "annual" ? "monthly" : "annual"} billing
              </button>
              <button
                className="text-indigo-600 hover:underline"
                onClick={() => {
                  setMarketOpen(true)
                  void loadMarketPreview(marketTarget)
                }}
              >
                Change billing market
              </button>
              {!acct.cancelAtPeriodEnd && (
                <button
                  className="text-slate-400 hover:text-red-600 hover:underline"
                  onClick={() => void act(() => cancelSubscription())}
                >
                  Cancel subscription
                </button>
              )}
            </div>
          </div>

          <div className="border-t border-slate-100 bg-slate-50/70 p-5 sm:w-80 sm:border-l sm:border-t-0 sm:p-6">
            <p className="text-sm font-medium text-slate-500">{paidThisPeriod > 0 ? "Due now" : "Next bill"}</p>
            <p className="mt-1 text-3xl font-bold tabular-nums tracking-tight text-slate-900">
              {money(paidThisPeriod > 0 ? amountDue : preview.total, preview.currencyCode)}
            </p>
            <ConvertedEstimate
              amount={paidThisPeriod > 0 ? amountDue : preview.total}
              fx={fx}
              localCcy={localCcy}
              className="mt-0.5 block text-sm font-semibold tabular-nums text-slate-500"
            />
            {fx && (
              <p className="mt-0.5 text-[11px] text-slate-400">
                Estimate at 1 {fx.from} = {fx.rate.toLocaleString(undefined, { maximumFractionDigits: 4 })} {fx.to}
                {fx.asOf ? ` · ${fx.asOf}` : ""}. Billed in {preview.currencyCode}.
              </p>
            )}
            <p className="mt-0.5 text-xs text-slate-500">
              {new Date(preview.periodStart).toLocaleDateString()} –{" "}
              {new Date(preview.periodEnd).toLocaleDateString()}
              {preview.discountAmount > 0 && (
                <span className="text-green-600"> · includes {preview.discountPercent}% discount</span>
              )}
            </p>
            {paidThisPeriod > 0 && (
              <p className="mt-1 text-xs text-slate-500">
                {money(preview.total, preview.currencyCode)} billed · {money(paidThisPeriod, preview.currencyCode)} paid
              </p>
            )}
            <Button
              className="mt-4 w-full gap-2"
              onClick={() => void startCheckout()}
              disabled={checkoutBusy || verifying || !canPay}
            >
              {checkoutBusy || verifying ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CreditCard className="h-4 w-4" />
              )}
              {verifying ? "Confirming payment…" : amountDue <= 0 ? "Paid in full" : "Pay this period"}
            </Button>
            {preview.hasUnpricedCompanies && (
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                Checkout opens once pricing is configured for all your business types.
              </p>
            )}
          </div>
        </div>
      </Card>

      {/* Companies — a statement, not a card grid. Set in Inter. */}
      <Card className={`overflow-hidden ${inter.className}`}>
        <CardHeader className="border-b border-slate-100 bg-white py-4">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.01em] text-slate-900">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-50 ring-1 ring-inset ring-indigo-600/10">
                <Building2 className="h-4 w-4 text-indigo-600" strokeWidth={1.75} />
              </span>
              Companies on this bill
            </CardTitle>
            <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium tabular-nums text-slate-600">
              {preview.eligibleCompanyCount} of {companies.length} billed
            </span>
          </div>
        </CardHeader>
        <div className="divide-y divide-slate-100">
          {companyGroups.map(([family, rows]) => (
            <CompanyTypeGroup
              key={family}
              family={family}
              rows={rows}
              open={openTypes.has(family)}
              onToggle={() =>
                setOpenTypes((prev) => {
                  const next = new Set(prev)
                  if (next.has(family)) next.delete(family)
                  else next.add(family)
                  return next
                })
              }
              onExplain={(id) => void openExplain(id)}
              currencyCode={preview.currencyCode}
            />
          ))}
        </div>
        <div className="border-t border-slate-200/70 bg-slate-50/80 px-4 py-5 sm:px-6">
          <div className="ml-auto w-full max-w-sm space-y-2 text-sm">
            <div className="flex items-baseline justify-between text-slate-500">
              <span>Subtotal</span>
              <span className="tabular-nums font-medium text-slate-700">{money(preview.subtotal, preview.currencyCode)}</span>
            </div>
            {(preview.discountBreakdown?.length ?? 0) > 0 ? (
              preview.discountBreakdown!.map((d) => (
                <div key={`${d.id}-${d.name}`} className="flex items-baseline justify-between text-emerald-700">
                  <span>{d.name}</span>
                  <span className="tabular-nums font-medium">-{money(d.amount, preview.currencyCode)}</span>
                </div>
              ))
            ) : preview.discountAmount > 0 ? (
              <div className="flex items-baseline justify-between text-emerald-700">
                <span>Multi-company discount ({preview.discountPercent}%)</span>
                <span className="tabular-nums font-medium">-{money(preview.discountAmount, preview.currencyCode)}</span>
              </div>
            ) : null}
            {preview.taxAmount > 0 && (
              <div className="flex items-baseline justify-between text-slate-500">
                <span>Tax</span>
                <span className="tabular-nums font-medium text-slate-700">{money(preview.taxAmount, preview.currencyCode)}</span>
              </div>
            )}
            <div className="flex items-baseline justify-between border-t border-slate-200 pt-3">
              <span className="font-medium text-slate-900">Total / month</span>
              <span className="text-right">
                <span className="block tabular-nums text-lg font-semibold tracking-[-0.02em] text-slate-900">
                  {money(preview.total, preview.currencyCode)}
                </span>
                <ConvertedEstimate amount={preview.total} fx={fx} localCcy={localCcy} className="block text-xs font-medium tabular-nums text-slate-400" />
              </span>
            </div>
            {((preview.estimatedCreditApplied ?? 0) > 0 || paidThisPeriod > 0) && (
              <>
                {(preview.estimatedCreditApplied ?? 0) > 0 && (
                  <div className="flex items-baseline justify-between text-emerald-700">
                    <span>Account credit applied</span>
                    <span className="tabular-nums font-medium">-{money(preview.estimatedCreditApplied!, preview.currencyCode)}</span>
                  </div>
                )}
                {paidThisPeriod > 0 && (
                  <div className="flex items-baseline justify-between text-emerald-700">
                    <span>Paid this period</span>
                    <span className="tabular-nums font-medium">-{money(paidThisPeriod, preview.currencyCode)}</span>
                  </div>
                )}
                <div className="flex items-baseline justify-between">
                  <span className="font-medium text-slate-900">Amount due</span>
                  <span className="text-right">
                    <span className="block tabular-nums text-lg font-semibold tracking-[-0.02em] text-slate-900">
                      {money(amountDue, preview.currencyCode)}
                    </span>
                    <ConvertedEstimate amount={amountDue} fx={fx} localCcy={localCcy} className="block text-xs font-medium tabular-nums text-slate-400" />
                  </span>
                </div>
              </>
            )}
          </div>
          {(summary.savings?.length ?? 0) > 0 && (
            <div className="mt-3 flex items-center justify-between px-1">
              <button className="text-xs font-medium text-indigo-600 hover:underline" onClick={() => setSavingsOpen(true)}>
                View savings details
              </button>
              {(() => {
                const ending = (summary.savings ?? [])
                  .filter((x) => x.endDate)
                  .sort((a, b) => String(a.endDate).localeCompare(String(b.endDate)))[0]
                return ending ? (
                  <span className="text-xs text-slate-500">
                    Your {ending.name} ends {new Date(ending.endDate!).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}.
                  </span>
                ) : null
              })()}
            </div>
          )}
          {preview.hasUnpricedCompanies && (
            <div className="mt-4 flex items-start gap-2 rounded-lg bg-amber-50/70 px-3 py-2.5 ring-1 ring-inset ring-amber-600/10">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              <p className="text-xs leading-relaxed text-amber-800">
                Pricing for some business types is being finalized. Those companies are listed but not charged;
                contact VisibilityCore support to enable them.
              </p>
            </div>
          )}
        </div>
      </Card>

      {/* Plan ladder — the same full cards as /pricing (shared PlanCard).
          Tiers are assigned automatically from each company's scale, so the
          CTA area shows how many of the org's companies sit on each plan;
          only Enterprise carries a real button. */}
      <div className={inter.className}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-1">
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-slate-900">Plans</h3>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-sm text-slate-600">
              <span className="hidden sm:inline">View pricing for</span>
              <select
                className="h-8 rounded-md border border-slate-200 bg-white px-2 text-sm"
                value={context ? `${context.billingProfileCode}|${context.businessTemplateCode ?? ""}` : ""}
                onChange={(e) => {
                  const [pc, tc] = e.target.value.split("|")
                  setContext(contexts.find((x) => x.billingProfileCode === pc && (x.businessTemplateCode ?? "") === tc) ?? null)
                }}
              >
                {contexts.map((x) => (
                  <option key={`${x.billingProfileCode}|${x.businessTemplateCode ?? ""}`} value={`${x.billingProfileCode}|${x.businessTemplateCode ?? ""}`}>
                    {x.displayName}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2 text-sm text-slate-600">
              <span className="hidden sm:inline">Currency</span>
              <select
                className="h-8 rounded-md border border-slate-200 bg-white px-2 text-sm"
                value={priceCurrency || acct.currencyCode}
                onChange={(e) => setPriceCurrency(e.target.value)}
              >
                {(currencies.length ? currencies : [acct.currencyCode]).map((c) => (
                  <option key={c} value={c}>{currencyLabel(c)}</option>
                ))}
              </select>
            </div>
            <div className="inline-flex rounded-full bg-slate-100 p-0.5">
              {(["monthly", "annual"] as const).map((cy) => (
                <button
                  key={cy}
                  onClick={() => setExplorerCycle(cy)}
                  className={`rounded-full px-3.5 py-1 text-xs font-medium capitalize transition-colors ${
                    explorerCycle === cy ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                  }`}
                >
                  {cy}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="grid gap-6 pt-3 sm:grid-cols-2 xl:grid-cols-4 xl:gap-5">
          {planCards.map((p) => {
            // Context-aware counts (spec 20/21): only companies of the SELECTED
            // business type, resolved and billed into this tier — pending or
            // setup-required companies never count as Starter.
            const billedHere = companies.filter((c) =>
              (c.pricingStatus === "Resolved" || c.pricingStatus === "CustomPrice" || c.pricingStatus === "Grandfathered")
              && (c.tierCode || "").toLowerCase() === p.code.toLowerCase()
              && c.billingProfileCode === context?.billingProfileCode
              && (!context?.businessTemplateCode || c.businessType === context.businessTemplateCode))
            const onPlan = billedHere.length
            const ctxName = context?.displayName ?? "your"
            return (
              <PlanCard
                key={`${context?.billingProfileCode}-${p.code}`}
                plan={p}
                cycle={explorerCycle}
                cta={
                  p.monthlyGhs === null ? (
                    <a
                      href="https://techretainer.com/contact/"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-slate-900 text-sm font-medium text-white transition-colors hover:bg-slate-800"
                    >
                      Request a price
                    </a>
                  ) : (
                    <div
                      className={`inline-flex h-11 w-full items-center justify-center rounded-lg text-sm font-medium ${
                        p.highlight
                          ? "bg-white/15 text-white ring-1 ring-inset ring-white/30"
                          : "bg-slate-50 text-slate-600 ring-1 ring-inset ring-slate-200"
                      }`}
                    >
                      {onPlan > 0
                        ? `${onPlan} of your ${ctxName} ${onPlan === 1 ? "company is" : "companies are"} on this plan`
                        : `No ${ctxName} companies at this scale`}
                    </div>
                  )
                }
              />
            )
          })}
        </div>
        <p className="mt-4 px-1 text-xs leading-relaxed text-slate-500">
          Every plan includes the complete platform — pricing scales with each company's measured size. Exploring
          monthly or annual here never changes your actual billing; use "Switch billing" above when you decide.
          Business types without configured pricing are listed on your bill but not charged until enabled.
        </p>
      </div>

      {/* Savings details (spec 24/26): customer-safe, backend values only. */}
      <Dialog open={savingsOpen} onOpenChange={setSavingsOpen}>
        <DialogContent className={inter.className}>
          <DialogHeader>
            <DialogTitle>Your savings</DialogTitle>
            <DialogDescription>Everything currently reducing your VisibilityCore bill.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {(summary.savings ?? []).map((sv, i) => (
              <div key={i} className="rounded-lg bg-slate-50 p-3">
                <div className="flex items-baseline justify-between">
                  <p className="text-sm font-semibold text-slate-900">
                    {sv.name}
                    {sv.kind !== "Credit" && sv.value != null && (
                      <span className="ml-1.5 font-normal text-slate-500">
                        {sv.discountType === "Fixed" ? money(sv.value, preview.currencyCode) : `${sv.value}%`}
                      </span>
                    )}
                  </p>
                  <span className="tabular-nums text-sm font-semibold text-emerald-700">
                    -{money(sv.amountThisPeriod, preview.currencyCode)}
                  </span>
                </div>
                {sv.explanation && <p className="mt-1 text-xs leading-relaxed text-slate-500">{sv.explanation}</p>}
                {(sv.endDate || sv.remainingPeriods != null) && (
                  <p className="mt-1 text-xs text-slate-500">
                    {sv.endDate && <>Valid through {new Date(sv.endDate).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}. </>}
                    {sv.remainingPeriods != null && <>{sv.remainingPeriods} billing {sv.remainingPeriods === 1 ? "period" : "periods"} remaining.</>}
                  </p>
                )}
              </div>
            ))}
            <p className="text-right text-sm font-medium text-slate-900">
              You save {money((summary.savings ?? []).reduce((a, x) => a + x.amountThisPeriod, 0), preview.currencyCode)} this billing period.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      {/* Billing-frequency switch (spec 8/9): backend-computed comparison,
          explicit confirmation, effective next billing period. */}
      <Dialog open={cycleOpen} onOpenChange={setCycleOpen}>
        <DialogContent className={inter.className}>
          <DialogHeader>
            <DialogTitle>Switch to {cyclePrev?.targetCycle ?? "…"} billing</DialogTitle>
            <DialogDescription>Amounts are computed by the billing engine, not this page.</DialogDescription>
          </DialogHeader>
          {!cyclePrev ? (
            <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
          ) : (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Current — {cyclePrev.currentCycle}</p>
                  <p className="mt-1 tabular-nums text-lg font-semibold text-slate-900">
                    {money(cyclePrev.current.total, cyclePrev.current.currencyCode)}
                    <span className="text-xs font-normal text-slate-400">/{cyclePrev.currentCycle === "annual" ? "yr" : "mo"}</span>
                  </p>
                </div>
                <div className="rounded-lg bg-indigo-50 p-3 ring-1 ring-inset ring-indigo-600/10">
                  <p className="text-xs font-medium uppercase tracking-wide text-indigo-600">New — {cyclePrev.targetCycle}</p>
                  <p className="mt-1 tabular-nums text-lg font-semibold text-slate-900">
                    {money(cyclePrev.target.total, cyclePrev.target.currencyCode)}
                    <span className="text-xs font-normal text-slate-400">/{cyclePrev.targetCycle === "annual" ? "yr" : "mo"}</span>
                  </p>
                  {cyclePrev.targetCycle === "annual" && (
                    <p className="mt-0.5 text-xs text-slate-500">
                      Equivalent to {money(cyclePrev.target.total / 12, cyclePrev.target.currencyCode)}/month
                    </p>
                  )}
                  {cyclePrev.targetCycle === "annual" && cyclePrev.current.total * 12 - cyclePrev.target.total > 0 && (
                    <p className="mt-0.5 text-xs font-medium text-emerald-700">
                      Estimated savings {money(cyclePrev.current.total * 12 - cyclePrev.target.total, cyclePrev.target.currencyCode)}/year
                    </p>
                  )}
                </div>
              </div>
              {cyclePrev.missingPrices.length > 0 && (
                <Alert className="border-amber-200 bg-amber-50 text-amber-800">
                  <AlertDescription className="text-xs">
                    {cyclePrev.targetCycle === "annual" ? "Annual" : "Monthly"} pricing is not configured yet for:{" "}
                    {cyclePrev.missingPrices.join(", ")}. The switch is unavailable until it is.
                  </AlertDescription>
                </Alert>
              )}
              <p className="text-xs text-slate-500">
                Effective: next billing period ({new Date(cyclePrev.effectiveDate).toLocaleDateString()}).
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setCycleOpen(false)}>Cancel</Button>
                <Button
                  size="sm"
                  disabled={cycleBusy || cyclePrev.missingPrices.length > 0}
                  onClick={async () => {
                    setCycleBusy(true)
                    try {
                      await act(() => setBillingCycle(cyclePrev.targetCycle as "monthly" | "annual"))
                      setCycleOpen(false)
                    } finally { setCycleBusy(false) }
                  }}
                >
                  {cycleBusy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Confirm switch to {cyclePrev.targetCycle}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* History: invoices and payments share one card */}
      <Card>
        <CardContent className="pt-5">
          <Tabs defaultValue="invoices">
            <TabsList>
              <TabsTrigger value="invoices">Invoices</TabsTrigger>
              <TabsTrigger value="payments">Payments</TabsTrigger>
            </TabsList>
            <TabsContent value="invoices" className="pt-3">
              {invoices.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No invoices yet — your first invoice is created when you pay.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Invoice</TableHead>
                        <TableHead>Period</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead className="text-right">Balance</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {invoices.map((inv) => (
                        <TableRow key={inv.id}>
                          <TableCell className="font-mono text-xs">{inv.invoiceNumber}</TableCell>
                          <TableCell className="text-xs text-slate-600">
                            {new Date(inv.periodStart).toLocaleDateString()} –{" "}
                            {new Date(inv.periodEnd).toLocaleDateString()}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {money(inv.totalAmount, inv.currencyCode)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {money(inv.balance, inv.currencyCode)}
                          </TableCell>
                          <TableCell><StatusBadge status={inv.status} /></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>
            <TabsContent value="payments" className="pt-3">
              {payments.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">No payments yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Provider</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead>Invoice</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {payments.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="text-xs text-slate-600">
                            {p.paymentDateUtc ? new Date(p.paymentDateUtc).toLocaleString() : "—"}
                          </TableCell>
                          <TableCell className="capitalize">{p.provider}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {money(p.amount, p.currencyCode)}
                          </TableCell>
                          <TableCell className="font-mono text-xs">{p.invoiceNumber ?? "—"}</TableCell>
                          <TableCell><StatusBadge status={p.status} /></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      {/* Market change: request + shown price impact + confirmation (spec 3.7) */}
      <Dialog open={marketOpen} onOpenChange={setMarketOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change billing market</DialogTitle>
            <DialogDescription>
              Takes effect at your next billing cycle — current invoices and the running period never change.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Select value={marketTarget} onValueChange={(v) => void loadMarketPreview(v)}>
              <SelectTrigger><SelectValue placeholder="New market" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="GH">Ghana — GHS</SelectItem>
                <SelectItem value="NG">Nigeria — NGN</SelectItem>
                <SelectItem value="US">United States — USD</SelectItem>
              </SelectContent>
            </Select>

            {marketPreviewData && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-sm">
                {!marketPreviewData.marketActive ? (
                  <p className="text-amber-800">
                    {marketPreviewData.marketName} is not open yet — the request will be declined until
                    VisibilityCore launches there.
                  </p>
                ) : marketPreviewData.preview.hasUnpricedCompanies ? (
                  <p className="text-amber-800">
                    Pricing for some of your business types is not configured in {marketPreviewData.marketName} yet.
                  </p>
                ) : (
                  <p>
                    Estimated new total:{" "}
                    <strong className="tabular-nums">
                      {marketPreviewData.preview.currencyCode}{" "}
                      {marketPreviewData.preview.total.toLocaleString()}
                    </strong>{" "}
                    /month <span className="text-slate-500">(currently {preview.currencyCode} {preview.total.toLocaleString()})</span>
                  </p>
                )}
              </div>
            )}

            <ReasonSelect options={MARKET_CHANGE_REASONS} value={marketReason} onChange={setMarketReason} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setMarketOpen(false)}>Close</Button>
              <Button
                disabled={marketBusy || marketTarget === acct.marketCode}
                onClick={async () => {
                  setMarketBusy(true)
                  try {
                    await act(() => requestMarketChange(marketTarget, marketReason))
                    setMarketOpen(false)
                  } finally {
                    setMarketBusy(false)
                  }
                }}
              >
                {marketBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm request"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Why this price? — read from the stored evaluation (spec 22.5) */}
      <Dialog open={explainOpen} onOpenChange={setExplainOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>How this plan is calculated</DialogTitle>
            {explain && (
              <DialogDescription asChild>
                <div className="space-y-2 pt-2 text-sm text-slate-700">
                  <div className="font-medium text-slate-900">{explain.companyName}</div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                    <span className="text-slate-500">Billing profile</span>
                    <span>{explain.billingProfileName}</span>
                    <span className="text-slate-500">Current usage</span>
                    <span>{explain.metricValue.toLocaleString()}</span>
                    <span className="text-slate-500">Plan</span>
                    <span><TierBadge name={explain.tierName} /></span>
                    <span className="text-slate-500">Billing market</span>
                    <span>{explain.marketName}</span>
                    <span className="text-slate-500">Price</span>
                    <span className="tabular-nums">
                      {explain.pricingStatus === "PricingNotConfigured"
                        ? "Being finalized"
                        : `${money(explain.monthlyAmount, explain.currencyCode)}/month`}
                    </span>
                    {explain.nextTierName && explain.nextTierAtValue != null && (
                      <>
                        <span className="text-slate-500">Next plan</span>
                        <span>
                          {explain.nextTierName} at {explain.nextTierAtValue.toLocaleString()}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="pt-1 text-xs text-slate-500">
                    Evaluated {new Date(explain.evaluatedAtUtc).toLocaleString()}. Your price only changes at
                    the start of a billing cycle — never mid-period.
                  </p>
                </div>
              </DialogDescription>
            )}
          </DialogHeader>
        </DialogContent>
      </Dialog>
    </div>
  )
}
