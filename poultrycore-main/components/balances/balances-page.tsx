"use client"

// The Customer Balances / Supplier Balances control page.
//
// One component, six routes: the customer and supplier sides differ only in
// wording and in which endpoints they call, and the three company types differ
// only in route prefix. Everything that varies is a prop.
//
// This is a WORKING page, not a report. Every row can be acted on: open the
// party, open the underlying sale or purchase, take a payment against one line,
// or take one payment and spread it across several. The read-only, printable
// version of the same numbers lives under Reports.

import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { FitAmount } from "@/components/ui/fit-amount"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select, SelectContent, SelectGroup, SelectItem,
  SelectSeparator, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { PERIOD_GROUPS, periodToRange, rangeToPeriod } from "@/lib/date-ranges"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"
import {
  AlertTriangle, ChevronDown, ChevronRight, ExternalLink, Eye, FileText,
  History, Loader2, Users, Wallet,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import {
  BALANCE_STATUS_FILTERS, getBalanceSummary, listBalances, listOpenDocuments, listPayments,
  type BalanceFilters, type BalanceModule, type BalanceSide, type BalanceStatusFilter,
  type BalanceSummary, type OpenDocumentRow, type PartyBalanceRow,
} from "@/lib/api/balances"
import { formatDocumentAge } from "@/lib/balances/allocate"
import { RecordPaymentDialog, type CashAccountOption } from "./record-payment-dialog"
import { StatementDialog } from "./statement-dialog"
import { PaymentHistoryDialog } from "./payment-history-dialog"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"


/**
 * 628: the Transaction Impact type of an open document on this page, per
 * company type and side; null = no impact view (opening balances, hand-made
 * debts, asset costs), so no button rather than a dead one.
 */
function impactTypeOfDocument(module: BalanceModule, side: BalanceSide, documentType: string): string | null {
  if (side === "customer") {
    switch (module) {
      case "restaurant": return "order"                                        // 633: every document is an order
      case "hotel":      return documentType === "OpeningBalance" ? null : "booking"   // 632
      default:           return documentType === "Sale" ? "sale" : null        // poultry, water, generic, livestock
    }
  }
  switch (documentType) {
    case "Expense":             return "expense"
    case "Purchase":            return "purchase"                              // generic, hotel, restaurant, livestock
    case "RawMaterialPurchase": return "purchase"                              // poultry, water
    case "FlockBatch":          return module === "poultry" ? "bird-batch" : null
    default:                    return null
  }
}

/** What the filters ask for, for a panel under the table that follows them. */
export interface BalancesView { search: string; partyId: number | null; creditOnly: boolean }

export interface BalancesPageProps {
  module: BalanceModule
  side: BalanceSide
  /** Company type this page belongs to; other types are redirected away. */
  companyType: "Poultry" | "Water" | "Generic" | "Restaurant" | "Hotel" | "Livestock"
  /** Header icon colour. Optional; defaults to the colours this page has always used. */
  iconClassName?: string
  /** Loads the cash accounts offered in the payment dialog. */
  loadCashAccounts: () => Promise<CashAccountOption[]>
  /** Route to a party's profile, e.g. (id) => `/customers/${id}`. */
  partyHref: (partyId: number) => string
  /** Route to an underlying document, or null when it has no page of its own. */
  documentHref: (doc: OpenDocumentRow) => string | null
  /** IAM keys gating this page. */
  permissions: { view: string; pay: string; reverse: string; statement: string }
  /**
   * What this company calls the party and the document it owes on.
   *
   * Optional, and every field defaults to the wording this page has always
   * used, so the Poultry and Water twins are untouched. A Generic company on
   * an industry template passes its own -- a gym's page says "Member Balances"
   * and "Every membership bill is fully paid", because those are the words its
   * owner uses. See lib/generic/template-labels.
   */
  wording?: {
    /** "customer" / "member" / "student". Lower case; the page capitalises. */
    party?: string
    partyPlural?: string
    /** The page title, spelled out: "Member Balances", "Outstanding Fees". */
    title?: string
    /** "sale" / "membership bill" / "fee bill". Lower case. */
    document?: string
  }
  /**
   * "records" gives Restaurant and Hotel Poultry's Expenses pagination footer.
   * Omitted (Poultry, Water, Generic) = unchanged.
   */
  pagerVariant?: "compact" | "records"
  /**
   * Shown under the summary cards. Poultry's customer side passes its
   * Customer Credit panel (351); everyone else passes nothing. A function gets
   * the page's reload, for panels that change balances (369 customer debts).
   */
  afterSummary?: ReactNode | ((reload: () => void) => ReactNode)
  /** Buttons beside the page title (Poultry customers: Record customer debt). */
  headerActions?: (reload: () => void) => ReactNode
  /**
   * Shown under the balances table (Poultry customers: Customer Credit). A
   * function also gets `paymentsVersion`, which goes up whenever a payment is
   * posted or reversed here, so a panel can reload what a payment changed.
   */
  afterTable?: ReactNode | ((reload: () => void, paymentsVersion: number, view: BalancesView) => ReactNode)
  /**
   * 747 (Generic customers): Status also offers "In credit". Choosing it hides
   * the balances table and leaves `afterTable` to list who holds credit, so the
   * caller must pass an afterTable that follows `view`. Absent = unchanged.
   */
  creditStatus?: boolean
  /**
   * Extra actions on one open document's row (Poultry customers: reverse a
   * customer debt). `compact` = the desktop table row, icon-sized.
   */
  documentActions?: (doc: OpenDocumentRow, party: { partyName?: string | null }, compact: boolean, reload: () => void) => ReactNode
  /**
   * Show what is inside one open document (Poultry: the sale's lines). When
   * given, a document row is clickable and gets a Details button.
   */
  onDocumentDetails?: (doc: OpenDocumentRow) => void
  /**
   * 493 (Generic): show only part of the company (a project / contract).
   * `control` goes at the top of the filters. While `active`, the caller
   * re-weights each party and open document to that part -- null hides it --
   * and the summary cards are worked out from the parties shown. Payments and
   * statements still open on the whole party / document. Absent = unchanged.
   */
  scope?: {
    control: ReactNode
    active: boolean
    party: (row: PartyBalanceRow, f: { from: string; to: string; status: BalanceStatusFilter }) => PartyBalanceRow | null
    document: (doc: OpenDocumentRow) => OpenDocumentRow | null
    /** Called after every reload of the balances, so the caller re-reads its shares too. */
    onReload?: () => void
    /** An extra column on the party and open-document rows (Generic: Project / contract). */
    column?: {
      title: string
      party: (row: PartyBalanceRow) => ReactNode
      document: (doc: OpenDocumentRow) => ReactNode
    }
  }
}

export function BalancesPage({
  module, side, companyType, loadCashAccounts, partyHref, documentHref, permissions, wording, iconClassName, pagerVariant,
  afterSummary, onDocumentDetails, headerActions, afterTable, documentActions, scope, creditStatus,
}: BalancesPageProps) {
  const fmt = useFmt()
  const router = useRouter()
  const { toast } = useToast()
  const logout = useLogout()
  const { can, isLoading: permsLoading } = usePermissions()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)

  const isCustomer = side === "customer"
  // Defaults are exactly what this page said before wording existed, so a
  // caller that passes nothing -- Poultry, Water, and Generic's supplier side
  // -- reads identically.
  const partyWord = wording?.party ?? (isCustomer ? "customer" : "supplier")
  const partyWordPlural = wording?.partyPlural ?? `${partyWord}s`
  const docWord = wording?.document ?? (isCustomer ? "sale" : "purchase")
  // "Bulk" only when there is more than one thing to spread the money over; with
  // one open item the summary row's button is just a payment against it.
  const payLabel = (party: PartyBalanceRow) => party.openDocumentCount > 1
    ? (isCustomer ? "Receive bulk payment" : "Record bulk payment")
    : (isCustomer ? "Receive payment" : "Record payment")
  const pageTitle = wording?.title ?? (isCustomer ? "Customer Balances" : "Supplier Balances")

  const [rows, setRows] = useState<PartyBalanceRow[]>([])
  const [summary, setSummary] = useState<BalanceSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [cashAccounts, setCashAccounts] = useState<CashAccountOption[]>([])

  // Expanded party -> its open documents. Fetched on demand: a farm with 200
  // customers should not pull 200 sale lists to render a summary table.
  const [expanded, setExpanded] = useState<number | null>(null)
  const [docs, setDocs] = useState<Record<number, OpenDocumentRow[]>>({})
  const [docsLoading, setDocsLoading] = useState<number | null>(null)

  const [search, setSearch] = useState("")
  const [status, setStatus] = useState<BalanceStatusFilter>("All")
  // 747: "In credit" is not a balance status: the balances stay loaded as "All" behind it.
  const [creditOnly, setCreditOnly] = useState(false)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [minBalance, setMinBalance] = useState("")
  // Pick one party instead of typing a name. Server-side: the list endpoint has
  // always taken a partyId, the page just never offered it.
  const [partyFilter, setPartyFilter] = useState("all")
  // Payment method. NOT a property of an outstanding balance -- a balance is
  // what is still unpaid -- so this filters parties by the method their POSTED
  // payments actually used, resolved from the payment list below.
  const [methodFilter, setMethodFilter] = useState("all")

  // Every party that has a balance, for the dropdown. Seeded from the first
  // (unfiltered) load and then left alone: options that vanish as you filter
  // would make the filter impossible to change your mind about.
  const [partyOptions, setPartyOptions] = useState<{ id: number; name: string }[]>([])
  // partyId -> the distinct methods that party has paid with, and every method
  // seen on this farm. Built from one payments read, not one per party.
  const [methodsByParty, setMethodsByParty] = useState<Record<number, string[]>>({})
  const [methodOptions, setMethodOptions] = useState<string[]>([])
  // Bumped after a payment is posted or reversed so the method map refetches.
  const [paymentsVersion, setPaymentsVersion] = useState(0)

  const [payFor, setPayFor] = useState<{ party: PartyBalanceRow; doc: OpenDocumentRow | null } | null>(null)
  const [statementFor, setStatementFor] = useState<PartyBalanceRow | null>(null)
  const [historyFor, setHistoryFor] = useState<{ party: PartyBalanceRow | null; doc: OpenDocumentRow | null } | null>(null)

  const canView = can(permissions.view)
  // 537. Same rule as the API (IamPermissionMap.AlsoAllowedBy): Add on the
  // payments page OR on this balances page records a payment. The legacy
  // `*.customer-payments.create` key is not on Staff Page Access, so it alone
  // hid the button from every ticked staff member.
  const payModule = permissions.view.split(".")[0]
  const canPay = can(permissions.pay)
    || can((side === "customer" ? `${payModule}.payments.create` : `${payModule}.supplier-payments.create`) as typeof permissions.pay)
    || can((side === "customer" ? `${payModule}.customer-balances.create` : `${payModule}.supplier-balances.create`) as typeof permissions.pay)
  const canReverse = can(permissions.reverse)
  const canStatement = can(permissions.statement)

  const filters: BalanceFilters = useMemo(() => ({
    from: from || null,
    to: to || null,
    partyId: partyFilter === "all" ? null : Number(partyFilter),
    status,
    minBalance: minBalance ? Number(minBalance) : null,
    search: search.trim() || null,
  }), [from, to, partyFilter, status, minBalance, search])

  // Same Period dropdown the reports use (lib/date-ranges). It is a shortcut for
  // From/To, not a filter of its own: picking a preset fills both dates, and
  // editing either date by hand drops it back to Custom. Empty dates mean no
  // date filter at all, which is this page's default — so it reads as Custom
  // until a period is picked.
  const period = from && to ? rangeToPeriod(from, to) : "custom"

  /** True while nothing has been narrowed — the only time `rows` is every party. */
  const filtersAreEmpty =
    !from && !to && partyFilter === "all" && status === "All" && !minBalance && !search.trim()

  // load() is memoised on the filters only; read the latest scope through a ref.
  const scopeRef = useRef(scope)
  scopeRef.current = scope

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [list, sum] = await Promise.all([
        listBalances(module, side, filters),
        getBalanceSummary(module, side),
      ])
      setRows(list)
      setSummary(sum)
      scopeRef.current?.onReload?.()
      // An unfiltered list IS the full set of parties, so take the dropdown's
      // options from it rather than spending a second request on them.
      if (filtersAreEmpty) {
        setPartyOptions(list.map((r) => ({ id: r.partyId, name: r.partyName })))
      }
      // Any cached document list is stale once a payment has moved balances.
      setDocs({})
    } catch (e: any) {
      toast({ title: `Could not load ${partyWord} balances`, description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, side, filters])

  useEffect(() => {
    if (activeFarmType && activeFarmType !== companyType) { router.replace("/dashboard"); return }
    void load()
  }, [activeFarmType, companyType, router, load])

  // One read of the farm's payments, turned into party -> methods. Deliberately
  // NOT part of load(): load() re-runs on every filter change (every keystroke
  // in Search), and the method map does not depend on the filters. It refreshes
  // only when a payment is posted or reversed.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const payments = await listPayments(module, side, {})
        if (cancelled) return
        const byParty: Record<number, string[]> = {}
        const seen = new Set<string>()
        for (const p of payments) {
          // A reversed payment was undone; treating it as evidence of a method
          // would keep a party in the filter for money they never kept.
          if ((p.status ?? "Posted") !== "Posted") continue
          const method = (p.paymentMethod ?? "").trim()
          if (!method) continue
          seen.add(method)
          if (p.partyId == null) continue
          const list = byParty[p.partyId] ?? (byParty[p.partyId] = [])
          if (!list.includes(method)) list.push(method)
        }
        setMethodsByParty(byParty)
        setMethodOptions(Array.from(seen).sort())
      } catch {
        // The balances themselves do not depend on this. Leave the dropdown
        // empty rather than failing the page over a filter.
        if (!cancelled) { setMethodsByParty({}); setMethodOptions([]) }
      }
    })()
    return () => { cancelled = true }
  }, [module, side, paymentsVersion])

  // Applied here rather than server-side: the balances endpoint has no notion of
  // a payment method, and the map above already has the answer.
  const visibleRows = useMemo(() => {
    const byMethod = methodFilter === "all"
      ? rows
      : rows.filter((r) => (methodsByParty[r.partyId] ?? []).includes(methodFilter))
    if (!scope?.active) return byMethod
    // 493: each party's part of the balance; Min balance applies to that part.
    const min = minBalance ? Number(minBalance) : null
    return byMethod
      .map((r) => scope.party(r, { from, to, status }))
      .filter((r): r is PartyBalanceRow => r !== null && (min === null || r.totalBalance >= min))
  }, [rows, methodFilter, methodsByParty, scope, minBalance, from, to, status])

  // 493: the documents shown under a party (re-weighted while scoped), and the
  // whole party / document a payment or statement opens on.
  const docsFor = (partyId: number): OpenDocumentRow[] | undefined => {
    const list = docs[partyId]
    if (!list || !scope?.active) return list
    return list.map((d) => scope.document(d)).filter((d): d is OpenDocumentRow => d !== null)
  }
  const wholeParty = (p: PartyBalanceRow) => rows.find((r) => r.partyId === p.partyId) ?? p
  const openPay = (p: PartyBalanceRow, d: OpenDocumentRow | null) => setPayFor({
    party: wholeParty(p),
    doc: d ? (docs[p.partyId]?.find((x) => x.documentType === d.documentType && x.documentId === d.documentId) ?? d) : null,
  })
  // Paged only when a caller asks for the pager (Restaurant, Hotel); Poultry keeps the full list.
  const pg = usePagination(visibleRows)
  const pagedRows = pagerVariant ? pg.pageItems : visibleRows

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const accounts = await loadCashAccounts()
        if (!cancelled) setCashAccounts(accounts)
      } catch {
        // A farm with no cash accounts set up can still record payments; the
        // dialog just cannot offer an account. Not worth a toast on page load.
        if (!cancelled) setCashAccounts([])
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module])

  const toggleParty = async (party: PartyBalanceRow) => {
    if (expanded === party.partyId) { setExpanded(null); return }
    setExpanded(party.partyId)
    if (docs[party.partyId]) return
    setDocsLoading(party.partyId)
    try {
      const list = await listOpenDocuments(module, side, party.partyId, { from: from || null, to: to || null, status })
      setDocs((prev) => ({ ...prev, [party.partyId]: list }))
    } catch (e: any) {
      toast({ title: `Could not load open ${docWord}s`, description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setDocsLoading(null)
    }
  }

  const openDocument = (doc: OpenDocumentRow) => {
    const href = documentHref(doc)
    if (href) router.push(href)
    else toast({ title: "No page for this record", description: `${doc.documentType} #${doc.documentId} has no detail page.` })
  }

  if (!permsLoading && !canView) {
    return (
      <div className="flex h-screen bg-slate-50">
        <DashboardSidebar onLogout={logout} />
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <DashboardHeader />
          <main className="flex-1 overflow-auto p-6">
            <Card><CardContent className="p-8 text-center text-slate-500">
              You do not have access to {partyWord} balances.
            </CardContent></Card>
          </main>
        </div>
      </div>
    )
  }

  // 493: while scoped, the cards describe the parties shown, not the company.
  const scopedSummary: BalanceSummary | null = scope?.active && summary ? (() => {
    const largest = visibleRows.reduce<PartyBalanceRow | null>((m, r) => (!m || r.totalBalance > m.totalBalance ? r : m), null)
    return {
      totalBalance: visibleRows.reduce((t, r) => t + r.totalBalance, 0),
      partyCount: visibleRows.length,
      overdueBalance: visibleRows.reduce((t, r) => t + r.overdueAmount, 0),
      paymentsToday: summary.paymentsToday,
      largestBalance: largest?.totalBalance ?? 0,
      largestBalanceParty: largest?.partyName ?? null,
    }
  })() : null
  const shownSummary = scopedSummary ?? summary
  const cards: { label: string; value: string; tone?: "danger" }[] = shownSummary ? [
    { label: isCustomer ? "Total customer balance" : "Total supplier balance", value: fmt(shownSummary.totalBalance) },
    { label: isCustomer ? "Customers owing" : "Suppliers owed", value: String(shownSummary.partyCount) },
    { label: isCustomer ? "Overdue balance" : "Overdue payables", value: fmt(shownSummary.overdueBalance), tone: shownSummary.overdueBalance > 0 ? "danger" : undefined },
    // Money received today is not split by project here: label it as the company figure rather than pass it off as the project's.
    { label: `${isCustomer ? "Received today" : "Paid today"}${scopedSummary ? " (whole company)" : ""}`, value: fmt(shownSummary.paymentsToday) },
    { label: isCustomer ? "Largest balance" : "Largest payable", value: fmt(shownSummary.largestBalance) },
  ] : []

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h1 className="mb-1 flex items-center gap-2 text-2xl font-semibold text-slate-900">
              {isCustomer
                ? <Users className={cn("h-6 w-6", iconClassName ?? "text-sky-600")} />
                : <Wallet className={cn("h-6 w-6", iconClassName ?? "text-amber-600")} />}
              {pageTitle}
            </h1>
            {headerActions?.(() => { void load() })}
          </div>
          <p className="mb-4 text-sm text-slate-500">
            {isCustomer
              ? "Who owes money, which sales it is owed on, and how to collect it. Payments recorded here apply straight back to those sales."
              : "Who we owe, which purchases it is owed on, and how to settle it. Payments recorded here apply straight back to those purchases."}
          </p>

          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {cards.map((c) => (
              <Card key={c.label}>
                <CardContent className="p-4">
                  <div className="text-xs text-slate-500">{c.label}</div>
                  <FitAmount max="1.125rem" className={`mt-1 font-semibold ${c.tone === "danger" ? "text-red-600" : "text-slate-900"}`}>
                    {c.value}
                  </FitAmount>
                </CardContent>
              </Card>
            ))}
            {shownSummary?.largestBalanceParty && (
              <div className="col-span-2 self-center text-xs text-slate-500 md:col-span-3 xl:col-span-5">
                Largest balance: <span className="font-medium text-slate-700">{shownSummary.largestBalanceParty}</span>
              </div>
            )}
          </div>

          {typeof afterSummary === "function" ? afterSummary(() => { void load() }) : afterSummary}

          {/* Two rows of four, not one wrapping row of eight. The controls grew
              one at a time into a flex-wrap bar with four different fixed widths,
              which re-flowed into a different ragged shape at every viewport.
              A fixed grid keeps the columns aligned, and the two rows carry
              meaning: row 1 is WHO and WHAT STATE, row 2 is WHEN and HOW MUCH. */}
          <Card className="mb-4">
            <CardContent className="space-y-4 p-4">
              {scope && <div className="flex flex-wrap items-end gap-3">{scope.control}</div>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="bal-search">Search</Label>
                  <Input
                    id="bal-search" value={search} onChange={(e) => setSearch(e.target.value)}
                    placeholder={`${isCustomer ? "Customer" : "Supplier"} name or phone`}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>{isCustomer ? "Customer" : "Supplier"}</Label>
                  <Select value={partyFilter} onValueChange={setPartyFilter}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All {partyWordPlural}</SelectItem>
                      {partyOptions.map((p) => (
                        <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Payment method</Label>
                  <Select value={methodFilter} onValueChange={setMethodFilter}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Any method</SelectItem>
                      {methodOptions.map((m) => (
                        <SelectItem key={m} value={m}>{m}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Status</Label>
                  <Select value={creditOnly ? "Credit" : status} onValueChange={(v) => {
                    setCreditOnly(v === "Credit")
                    setStatus(v === "Credit" ? "All" : v as BalanceStatusFilter)
                  }}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {BALANCE_STATUS_FILTERS.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s === "All" ? "All with balance" : s === "Partial" ? "Partially paid" : s}
                        </SelectItem>
                      ))}
                      {creditStatus && <SelectItem value="Credit">In credit (we owe them)</SelectItem>}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Period</Label>
                  <Select
                    value={period}
                    onValueChange={(v) => {
                      const r = periodToRange(v as never)
                      // "custom" resolves to null — leave the dates the user typed.
                      if (r) { setFrom(r.from); setTo(r.to) }
                    }}
                  >
                    <SelectTrigger className="w-full"><SelectValue placeholder="Select period" /></SelectTrigger>
                    <SelectContent>
                      {/* Grouped by separators rather than headings, matching the
                          reports' Period dropdown exactly. */}
                      {PERIOD_GROUPS.map((g, gi) => (
                        <SelectGroup key={g.label}>
                          {gi > 0 && <SelectSeparator />}
                          {g.options.map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bal-from">From</Label>
                  <Input id="bal-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bal-to">To</Label>
                  <Input id="bal-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bal-min">Min balance</Label>
                  <Input
                    id="bal-min" type="number" min="0" step="0.01"
                    value={minBalance} onChange={(e) => setMinBalance(e.target.value)} placeholder="0.00"
                  />
                </div>
              </div>

              {/* Actions live below a rule, not inline with the inputs: they act
                  ON the filters rather than being one. */}
              <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setSearch(""); setStatus("All"); setCreditOnly(false); setFrom(""); setTo(""); setMinBalance("")
                    setPartyFilter("all"); setMethodFilter("all")
                  }}
                >
                  Reset
                </Button>
                {!isCustomer || canStatement ? (
                  <Button variant="outline" onClick={() => setHistoryFor({ party: null, doc: null })}>
                    <History className="mr-1.5 h-4 w-4" /> All payments
                  </Button>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <Card className={cn(creditOnly && "hidden")}>
            <CardContent className="p-0">
              {loading ? (
                <div className="flex items-center gap-2 p-6 text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading…
                </div>
              ) : visibleRows.length === 0 ? (
                <div className="p-8 text-center text-slate-500">
                  {methodFilter !== "all" && rows.length > 0
                    ? <>No {partyWord} has paid by <span className="font-medium text-slate-700">{methodFilter}</span> under these filters.</>
                    : creditStatus && !filtersAreEmpty
                      ? <>Nothing outstanding for these filters. Any credit held for the {partyWord} is listed below.</>
                      : <>Nothing outstanding. Every {docWord} is fully paid.</>}
                </div>
              ) : (
                <>
                {/* Mobile + tablet: one scorecard per party, open by default.
                    The open-document list stays behind its own button — it is
                    fetched lazily per party, so expanding every card on load
                    would fire a request per row. */}
                <div className="space-y-3 p-3 lg:hidden">
                  {pagedRows.map((party, idx) => {
                    const isOpen = expanded === party.partyId
                    const lines = docsFor(party.partyId)
                    return (
                      <Collapsible
                        key={party.partyId}
                        defaultOpen
                        className={cn("group w-full rounded-xl border shadow-sm overflow-hidden",
                          idx % 2 === 0 ? "bg-amber-100 border-amber-300" : "bg-white border-slate-200")}
                      >
                        <div className={cn("px-2.5 py-3 transition-colors", idx % 2 === 0 ? "active:bg-black/10" : "active:bg-black/5")}>
                          <CollapsibleTrigger asChild>
                            <div className="relative cursor-pointer">
                              <ChevronDown className="absolute right-0 top-0 h-4 w-4 shrink-0 text-slate-400 transition-transform group-data-[state=open]:rotate-180" />
                              <div className="min-w-0">
                                <div className="pr-6">
                                  <div className="font-semibold text-slate-900 break-words">{party.partyName}</div>
                                  <div className="mt-0.5 truncate text-xs text-slate-500">{party.contactPhone ?? "No phone"}</div>
                                  {scope?.column && <div className="mt-1">{scope.column.party(party)}</div>}
                                </div>
                                <div className="mt-3 grid grid-cols-2 gap-2">
                                  <div className="rounded-lg border border-violet-300 bg-violet-100 px-3 py-2 shadow-sm">
                                    <p className="text-[11px] font-semibold uppercase tracking-wide text-violet-900">Balance</p>
                                    <FitAmount max="1.25rem" className="font-extrabold leading-tight text-violet-900 tabular-nums">{fmt(party.totalBalance)}</FitAmount>
                                  </div>
                                  <div className={cn("rounded-lg border px-3 py-2 shadow-sm",
                                    party.overdueAmount > 0 ? "border-red-300 bg-red-100" : "border-slate-300 bg-slate-100")}>
                                    <p className={cn("text-[11px] font-semibold uppercase tracking-wide",
                                      party.overdueAmount > 0 ? "text-red-900" : "text-slate-700")}>Overdue</p>
                                    <FitAmount max="1.25rem" className={cn("font-extrabold leading-tight tabular-nums",
                                      party.overdueAmount > 0 ? "text-red-700" : "text-slate-400")}>
                                      {party.overdueAmount > 0 ? fmt(party.overdueAmount) : "—"}
                                    </FitAmount>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </CollapsibleTrigger>
                          <CollapsibleContent>
                            <div className="mt-4 space-y-2 border-t border-slate-200/70 pt-4 text-sm">
                              <div className="grid grid-cols-2 gap-2">
                                <div><span className="text-slate-500">Open {docWord}s</span> <span className="font-medium tabular-nums">{party.openDocumentCount}</span></div>
                                <div><span className="text-slate-500">Oldest</span> <span className="font-medium">{party.oldestDocumentDate ? fmtDateTime(party.oldestDocumentDate, party) : "—"}</span></div>
                                <div className="col-span-2"><span className="text-slate-500">Last payment</span> <span className="font-medium">{party.lastPaymentDate ? fmtDateTime(party.lastPaymentDate, party) : "Never"}</span></div>
                              </div>
                              {/* Two per row: labelled buttons overflow a 375px card on one flex line. */}
                              <div className="grid grid-cols-2 gap-2 pt-2">
                                {canPay && (
                                  <Button size="sm" className="col-span-2 h-10 w-full" onClick={(e) => { e.stopPropagation(); openPay(party, null) }}>
                                    <Wallet className="mr-2 h-4 w-4" /> {payLabel(party)}
                                  </Button>
                                )}
                                {canStatement && (
                                  <Button size="sm" variant="outline" className="h-10 w-full bg-white" onClick={(e) => { e.stopPropagation(); setStatementFor(party) }}>
                                    <FileText className="mr-2 h-4 w-4" /> Statement
                                  </Button>
                                )}
                                <Button size="sm" variant="outline" className={cn("h-10 w-full bg-white", !canStatement && "col-span-2")} onClick={(e) => { e.stopPropagation(); setHistoryFor({ party, doc: null }) }}>
                                  <History className="mr-2 h-4 w-4" /> History
                                </Button>
                                <Button size="sm" variant="outline" className="col-span-2 h-10 w-full bg-white" onClick={(e) => { e.stopPropagation(); void toggleParty(party) }}>
                                  {isOpen ? <ChevronDown className="mr-2 h-4 w-4" /> : <ChevronRight className="mr-2 h-4 w-4" />}
                                  {isOpen ? `Hide open ${docWord}s` : `Show ${party.openDocumentCount} open ${docWord}${party.openDocumentCount === 1 ? "" : "s"}`}
                                </Button>
                              </div>

                              {isOpen && (
                                <div className="mt-2 space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-2">
                                  {docsLoading === party.partyId || !lines ? (
                                    <span className="flex items-center gap-2 py-2 text-sm text-slate-500">
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading open {docWord}s…
                                    </span>
                                  ) : lines.length === 0 ? (
                                    <span className="block py-2 text-sm text-slate-500">No open {docWord}s match the current filters.</span>
                                  ) : lines.map((d) => (
                                    <div
                                      key={`${d.documentType}:${d.documentId}`}
                                      className={cn("rounded-md border border-blue-200 bg-white p-2.5 shadow-sm", onDocumentDetails && "cursor-pointer active:bg-blue-50")}
                                      onClick={onDocumentDetails ? () => onDocumentDetails(d) : undefined}
                                    >
                                      <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                          <div className="font-medium text-slate-900">{d.reference ?? d.documentId}</div>
                                          <div className="truncate text-xs text-slate-500">{d.label ?? d.description ?? "—"}</div>
                                          {scope?.column && <div className="mt-0.5">{scope.column.document(d)}</div>}
                                        </div>
                                        {d.isOverdue
                                          ? <Badge variant="destructive" className="shrink-0 gap-1"><AlertTriangle className="h-3 w-3" /> Overdue</Badge>
                                          : <Badge variant="secondary" className="shrink-0">{d.status}</Badge>}
                                      </div>
                                      <div className="mt-2 grid grid-cols-2 gap-1.5 text-sm">
                                        <div><span className="text-slate-500">Date</span> <span className="font-medium">{fmtDateTime(d.documentDate, d)}</span></div>
                                        <div><span className="text-slate-500">Due</span> <span className="font-medium">{d.dueDate ? fmtDateTime(d.dueDate) : "—"}</span></div>
                                        <div><span className="text-slate-500">Total</span> <span className="font-medium tabular-nums">{fmt(d.totalAmount)}</span></div>
                                        <div><span className="text-slate-500">Paid</span> <span className="font-medium tabular-nums text-slate-500">{fmt(d.amountPaid)}</span></div>
                                        <div><span className="text-slate-500">Balance</span> <span className="font-semibold tabular-nums">{fmt(d.balance)}</span></div>
                                        <div><span className="text-slate-500">Age</span> <span className="font-medium tabular-nums">{d.ageDays}d</span></div>
                                      </div>
                                      <div className="mt-2 grid grid-cols-2 gap-2">
                                        {canPay && (
                                          <Button size="sm" variant="outline" className="col-span-2 h-10 w-full" onClick={(e) => { e.stopPropagation(); openPay(party, d) }}>
                                            <Wallet className="mr-2 h-4 w-4" /> {isCustomer ? "Receive payment" : "Record payment"}
                                          </Button>
                                        )}
                                        {onDocumentDetails && (
                                          <Button size="sm" variant="outline" className="col-span-2 h-10 w-full" onClick={(e) => { e.stopPropagation(); onDocumentDetails(d) }}>
                                            <Eye className="mr-2 h-4 w-4" /> Details
                                          </Button>
                                        )}
                                        <Button size="sm" variant="ghost" className="h-10 w-full" onClick={(e) => { e.stopPropagation(); openDocument(d) }}>
                                          <ExternalLink className="mr-2 h-4 w-4" /> Open
                                        </Button>
                                        {d.documentType !== "CustomerDebt" && (
                                          <Button size="sm" variant="ghost" className="h-10 w-full" onClick={(e) => { e.stopPropagation(); setHistoryFor({ party, doc: d }) }}>
                                            <History className="mr-2 h-4 w-4" /> History
                                          </Button>
                                        )}
                                        {(() => {
                                          const t = impactTypeOfDocument(module, side, d.documentType)
                                          return t && <ViewImpactButton type={t} id={d.documentId} label className="h-10 w-full" />
                                        })()}
                                        {documentActions?.(d, party, false, () => { void load() })}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </CollapsibleContent>
                        </div>
                      </Collapsible>
                    )
                  })}
                </div>

                <div className="hidden overflow-x-auto lg:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-8" />
                        <TableHead>{isCustomer ? "Customer" : "Supplier"}</TableHead>
                        {scope?.column && <TableHead>{scope.column.title}</TableHead>}
                        <TableHead>Phone</TableHead>
                        <TableHead className="text-right">Balance</TableHead>
                        <TableHead className="text-right">Open {docWord}s</TableHead>
                        <TableHead>Oldest</TableHead>
                        <TableHead>Last payment</TableHead>
                        <TableHead className="text-right">Overdue</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pagedRows.map((party) => {
                        const isOpen = expanded === party.partyId
                        const lines = docsFor(party.partyId)
                        return (
                          <Fragment key={party.partyId}>
                            <TableRow>
                              <TableCell>
                                <button type="button" onClick={() => toggleParty(party)} aria-label={`Show open ${docWord}s`}>
                                  {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                </button>
                              </TableCell>
                              <TableCell className="font-medium">
                                <button type="button" className="hover:underline" onClick={() => router.push(partyHref(party.partyId))}>
                                  {party.partyName}
                                </button>
                              </TableCell>
                              {scope?.column && <TableCell>{scope.column.party(party)}</TableCell>}
                              <TableCell className="text-slate-500">{party.contactPhone ?? "—"}</TableCell>
                              <TableCell className="text-right font-semibold">{fmt(party.totalBalance)}</TableCell>
                              <TableCell className="text-right">{party.openDocumentCount}</TableCell>
                              <TableCell className="whitespace-nowrap text-slate-500">
                                {party.oldestDocumentDate ? fmtDateTime(party.oldestDocumentDate, party) : "—"}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-slate-500">
                                {party.lastPaymentDate ? fmtDateTime(party.lastPaymentDate, party) : "Never"}
                              </TableCell>
                              <TableCell className="text-right">
                                {party.overdueAmount > 0
                                  ? <span className="font-medium text-red-600">{fmt(party.overdueAmount)}</span>
                                  : <span className="text-slate-400">—</span>}
                              </TableCell>
                              <TableCell className="text-right">
                                <div className="flex justify-end gap-1">
                                  {canPay && (
                                    <Button size="sm" onClick={() => openPay(party, null)}>
                                      {payLabel(party)}
                                    </Button>
                                  )}
                                  {canStatement && (
                                    <Button size="sm" variant="outline" onClick={() => setStatementFor(party)}>
                                      <FileText className="h-3.5 w-3.5" />
                                      <span className="sr-only">View statement</span>
                                    </Button>
                                  )}
                                  <Button size="sm" variant="ghost" onClick={() => setHistoryFor({ party, doc: null })}>
                                    <History className="h-3.5 w-3.5" />
                                    <span className="sr-only">Payment history</span>
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>

                            {/* The open documents for one party. Tinted band + a white
                                card so the nested table reads as a detail OF the row
                                above rather than as more rows in the same list — the
                                two share a column count but not a meaning. Both the
                                base and hover colours are set, or TableRow's own
                                hover:bg-muted/50 repaints the band on hover. */}
                            {isOpen && (
                              <TableRow className="bg-blue-50 hover:bg-blue-50">
                                <TableCell />
                                <TableCell colSpan={scope?.column ? 9 : 8} className="py-3 pr-4">
                                  {docsLoading === party.partyId || !lines ? (
                                    <span className="flex items-center gap-2 text-sm text-slate-500">
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading open {docWord}s…
                                    </span>
                                  ) : lines.length === 0 ? (
                                    <span className="text-sm text-slate-500">No open {docWord}s match the current filters.</span>
                                  ) : (
                                    <div className="overflow-hidden rounded-md border border-blue-200 bg-white shadow-sm">
                                    <Table>
                                      <TableHeader>
                                        <TableRow className="bg-blue-100 hover:bg-blue-100">
                                          <TableHead>{isCustomer ? "Sale" : "Purchase"}</TableHead>
                                          {/* What was sold or bought, in its own
                                              column. It used to sit stacked under
                                              the reference, which read as one
                                              two-line value under a header that
                                              only named the first half of it. */}
                                          <TableHead>{isCustomer ? "Product" : "Item"}</TableHead>
                                          {scope?.column && <TableHead>{scope.column.title}</TableHead>}
                                          <TableHead>Date</TableHead>
                                          <TableHead className="text-right">Total</TableHead>
                                          <TableHead className="text-right">Paid</TableHead>
                                          <TableHead className="text-right">Balance</TableHead>
                                          <TableHead>Due</TableHead>
                                          <TableHead className="text-right">Age</TableHead>
                                          <TableHead>Status</TableHead>
                                          <TableHead className="text-right">Actions</TableHead>
                                        </TableRow>
                                      </TableHeader>
                                      <TableBody>
                                        {lines.map((d) => (
                                          <TableRow
                                            key={`${d.documentType}:${d.documentId}`}
                                            className={cn(onDocumentDetails && "cursor-pointer hover:bg-blue-50")}
                                            onClick={onDocumentDetails ? () => onDocumentDetails(d) : undefined}
                                            title={onDocumentDetails ? `Click to see what is on this ${docWord}` : undefined}
                                          >
                                            <TableCell className="font-medium whitespace-nowrap">
                                              {d.reference ?? d.documentId}
                                            </TableCell>
                                            <TableCell className="text-slate-600">
                                              {d.label ?? d.description ?? "—"}
                                            </TableCell>
                                            {scope?.column && <TableCell>{scope.column.document(d)}</TableCell>}
                                            <TableCell className="whitespace-nowrap">{fmtDateTime(d.documentDate, d)}</TableCell>
                                            <TableCell className="text-right">{fmt(d.totalAmount)}</TableCell>
                                            <TableCell className="text-right text-slate-500">{fmt(d.amountPaid)}</TableCell>
                                            <TableCell className="text-right font-medium">{fmt(d.balance)}</TableCell>
                                            <TableCell className="whitespace-nowrap text-slate-500">
                                              {d.dueDate ? fmtDateTime(d.dueDate) : "—"}
                                            </TableCell>
                                            <TableCell className="text-right whitespace-nowrap">{formatDocumentAge(d.ageDays)}</TableCell>
                                            <TableCell>
                                              {d.isOverdue
                                                ? <Badge variant="destructive" className="gap-1"><AlertTriangle className="h-3 w-3" /> Overdue</Badge>
                                                : <Badge variant="secondary">{d.status}</Badge>}
                                            </TableCell>
                                            <TableCell className="text-right">
                                              <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                                                {onDocumentDetails && (
                                                  <Button size="sm" variant="ghost" onClick={() => onDocumentDetails(d)}>
                                                    <Eye className="mr-1 h-3.5 w-3.5" /> Details
                                                  </Button>
                                                )}
                                                {canPay && (
                                                  <Button size="sm" variant="outline" onClick={() => openPay(party, d)}>
                                                    {isCustomer ? "Receive payment" : "Record payment"}
                                                  </Button>
                                                )}
                                                <Button size="sm" variant="ghost" onClick={() => openDocument(d)}>
                                                  <ExternalLink className="h-3.5 w-3.5" />
                                                  <span className="sr-only">Open {docWord}</span>
                                                </Button>
                                                {/* 369: a customer debt has no per-document history here. */}
                                                {d.documentType !== "CustomerDebt" && (
                                                  <Button size="sm" variant="ghost" onClick={() => setHistoryFor({ party, doc: d })}>
                                                    <History className="h-3.5 w-3.5" />
                                                    <span className="sr-only">Payment history</span>
                                                  </Button>
                                                )}
                                                {(() => {
                                                  const t = impactTypeOfDocument(module, side, d.documentType)
                                                  return t && <ViewImpactButton type={t} id={d.documentId} />
                                                })()}
                                                {documentActions?.(d, party, true, () => { void load() })}
                                              </div>
                                            </TableCell>
                                          </TableRow>
                                        ))}
                                      </TableBody>
                                    </Table>
                                    </div>
                                  )}
                                </TableCell>
                              </TableRow>
                            )}
                          </Fragment>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>
                {pagerVariant && <DataPagination {...pg.paginationProps} variant={pagerVariant} />}
                </>
              )}
            </CardContent>
          </Card>

          {afterTable && (
            <div className="mt-4">
              {typeof afterTable === "function" ? afterTable(() => { void load() }, paymentsVersion, { search: search.trim(), partyId: partyFilter === "all" ? null : Number(partyFilter), creditOnly }) : afterTable}
            </div>
          )}
        </main>
      </div>

      <RecordPaymentDialog
        open={payFor !== null}
        onOpenChange={(o) => { if (!o) setPayFor(null) }}
        module={module}
        side={side}
        party={payFor?.party ?? null}
        singleDocument={payFor?.doc ?? null}
        cashAccounts={cashAccounts}
        onPosted={() => { setExpanded(null); setPaymentsVersion((v) => v + 1); void load() }}
      />

      <StatementDialog
        open={statementFor !== null}
        onOpenChange={(o) => { if (!o) setStatementFor(null) }}
        module={module}
        side={side}
        party={statementFor}
      />

      <PaymentHistoryDialog
        open={historyFor !== null}
        onOpenChange={(o) => { if (!o) setHistoryFor(null) }}
        module={module}
        side={side}
        partyId={historyFor?.party?.partyId ?? null}
        partyName={historyFor?.party?.partyName ?? null}
        documentType={historyFor?.doc?.documentType ?? null}
        documentId={historyFor?.doc?.documentId ?? null}
        canReverse={canReverse}
        onReversed={() => { setExpanded(null); setPaymentsVersion((v) => v + 1); void load() }}
      />
    </div>
  )
}
