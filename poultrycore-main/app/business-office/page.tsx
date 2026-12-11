"use client"

// Business Office dashboard (Prompt 2 + 4). Renders inside the shared
// BusinessOfficeShell so it stays in "Business Office mode" — no company
// (Poultry/Water) sidebar. Pick a company to enter Company Mode.

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import {
  Building2, Bird, Droplets, ShoppingBag, Plus, Loader2, Users, ArrowRight, Check,
  HelpCircle, X, Megaphone, ChevronRight, Trash2, AlertTriangle, Info,
  ShieldAlert, Wrench, CreditCard, Sparkles, Briefcase, Coins, ChevronsUpDown,
} from "lucide-react"

// Page-local preference so it doesn't disturb the global vc.view.* prefs other
// pages share. Absent (first visit) reads as off.
const SHOW_CURRENCY_KEY = "vc.businessOffice.showCurrency"

function typeStrip(t: string) {
  if (t === "Water") return "bg-sky-400"
  if (t === "Poultry") return "bg-orange-400"
  if (t === "Generic") return "bg-violet-400"
  if (t === "Hotel") return "bg-purple-400"
  return "bg-slate-300"
}
import { useAuthStore } from "@/lib/store/auth-store"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useCanCreateCompany } from "@/hooks/use-setup-access"
import { BusinessOfficeShell } from "@/components/dashboard/business-office-shell"
import { MyTasks } from "@/components/business-office/my-tasks"
import { ContactSupport } from "@/components/help/contact-support"
import {
  getMyCompanies, createCompany, sendCompanyWelcomeEmail, switchCompany,
  dashboardHomeForType, type Company, type CompanyType,
} from "@/lib/api/companies"
// The same list /companies and the Companies panel offer. This dialog had its
// own hardcoded five and set no template, so the Business Office could not
// create a Gym, a School or a SaaS business -- and a Generic one arrived with
// none of its menus or starter categories.
import { BUSINESS_TYPES, findBusinessType, needsTemplate, groupedBusinessTypes } from "@/lib/companies/business-types"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import {
  listAnnouncements, setAnnouncementReceipt, createAnnouncement, deleteAnnouncement, type Announcement,
} from "@/lib/api/announcements"
import {
  getCompanySnapshot, cardMetricsForType, snapshotValue,
  type CompanySnapshot, type MetricFormat,
} from "@/lib/api/business-office"
import { useFmtShort, orgCurrencySymbol } from "@/lib/currency"
import { fetchGenericRegional } from "@/lib/regional/generic-regional"
import { formatMoneyIn } from "@/lib/regional/money-format"
import { getOrganizationProfile } from "@/lib/api/admin"
import { SetupProjectsCheckbox } from "@/components/generic/projects/setup-projects-checkbox"

function typeIcon(type: string) {
  if (type === "Water") return Droplets
  if (type === "Poultry") return Bird
  if (type === "Generic") return ShoppingBag
  if (type === "Hotel") return Building2
  return Building2
}
function typeTone(type: string) {
  if (type === "Water") return "bg-sky-100 text-sky-700"
  if (type === "Poultry") return "bg-orange-100 text-orange-700"
  if (type === "Generic") return "bg-violet-100 text-violet-700"
  if (type === "Hotel") return "bg-purple-100 text-purple-700"
  return "bg-slate-100 text-slate-700"
}
function annStyle(type: string): { tone: string; icon: any } {
  switch (type) {
    case "Critical": case "Security": return { tone: "border-rose-200 bg-rose-50 text-rose-700", icon: ShieldAlert }
    case "Warning": return { tone: "border-amber-200 bg-amber-50 text-amber-700", icon: AlertTriangle }
    case "Payment": return { tone: "border-orange-200 bg-orange-50 text-orange-700", icon: CreditCard }
    case "Maintenance": return { tone: "border-slate-200 bg-slate-50 text-slate-700", icon: Wrench }
    case "FeatureUpdate": return { tone: "border-violet-200 bg-violet-50 text-violet-700", icon: Sparkles }
    case "Success": return { tone: "border-emerald-200 bg-emerald-50 text-emerald-700", icon: Check }
    default: return { tone: "border-blue-200 bg-blue-50 text-blue-700", icon: Info }
  }
}
const ANN_TYPES = ["Info", "Success", "Warning", "Critical", "Maintenance", "FeatureUpdate", "Payment", "Security"]

// ---------------------------------------------------------------------------
// Searchable, grouped business type selector (Popover + Command / cmdk).
// ---------------------------------------------------------------------------
const boGroups = groupedBusinessTypes()

function BusinessTypeSelector({ value, onSelect }: { value: string; onSelect: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const selected = findBusinessType(value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal h-auto min-h-9 py-1.5">
          <span className="truncate text-left">{selected?.label ?? "Select business type…"}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="p-0 w-[var(--radix-popover-trigger-width)]" align="start">
        <Command filter={(value, search) => {
          const t = findBusinessType(value)
          if (!t) return 0
          const s = search.toLowerCase()
          if (t.label.toLowerCase().includes(s)) return 1
          if (t.description.toLowerCase().includes(s)) return 0.5
          if (t.searchAliases?.some((a) => a.toLowerCase().includes(s))) return 0.5
          return 0
        }}>
          <CommandInput placeholder="Search for your business type…" />
          <CommandList className="max-h-[320px]">
            <CommandEmpty>No business type found.</CommandEmpty>
            {boGroups.map((g) => (
              <CommandGroup key={g.id} heading={g.label}>
                {g.items.map((t) => (
                  <CommandItem
                    key={t.id}
                    value={t.id}
                    onSelect={(v) => { onSelect(v); setOpen(false) }}
                    className="items-start"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium">{t.label}</span>
                      <span className="text-xs text-muted-foreground">{t.description}</span>
                    </span>
                    {value === t.id && <Check className="ml-auto h-4 w-4 shrink-0 text-primary" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export default function BusinessOfficePage() {
  const router = useRouter()
  const { toast } = useToast()
  const permissions = usePermissions()
  const setActiveCompany = useAuthStore((s) => s.setActiveCompany)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const user = useAuthStore((s) => s.user)
  const userEmail = user?.email
  const isAdmin = permissions.isAdmin
  // Account owner only: creating a company makes the caller its owner.
  const canCreateCompany = useCanCreateCompany()

  const [companies, setLocal] = useState<Company[]>([])
  const [loading, setLoading] = useState(true)
  // Today's tile numbers, keyed by farmId. A company missing from the map is
  // still loading (or its fetch failed) and shows a dash, exactly as before.
  const [snapshots, setSnapshots] = useState<Record<string, CompanySnapshot>>({})
  const fmtMoneyShort = useFmtShort()
  const [companyCurrency, setCompanyCurrency] = useState<Record<string, { code: string; symbol: string }>>({})
  // Money on the company cards is bare numbers by default. The old behaviour
  // leaked the per-company farm setting (a hardcoded "GHC") into a screen that
  // spans every company, which is wrong twice over — no company is open here,
  // and the symbol wasn't the one the org actually picked. "Show currency"
  // opts in, using the Organization Profile default currency.
  // The choice sticks across visits (page-local key, like the Business Setup
  // view preference). Off remains the default — read after mount rather than in
  // the initializer so the server render and the first client render agree.
  const [showCurrency, setShowCurrency] = useState(false)
  useEffect(() => {
    try { if (window.localStorage.getItem(SHOW_CURRENCY_KEY) === "1") setShowCurrency(true) } catch { /* ignore */ }
  }, [])
  const toggleCurrency = () => setShowCurrency((v) => {
    const next = !v
    try { window.localStorage.setItem(SHOW_CURRENCY_KEY, next ? "1" : "0") } catch { /* ignore */ }
    return next
  })

  const [orgCurrency, setOrgCurrency] = useState("")
  useEffect(() => {
    let cancelled = false
    getOrganizationProfile()
      .then((res) => { if (!cancelled && res.success) setOrgCurrency(res.data?.businessOfficeCurrency || "") })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  const orgSymbol = orgCurrencySymbol(orgCurrency)
  const [openingId, setOpeningId] = useState<string | null>(null)
  const [q, setQ] = useState("")
  const [typeFilter, setTypeFilter] = useState<string>("all")

  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const orgOwnerUserId = useMemo(() => companies.find((c) => c.ownerUserId)?.ownerUserId ?? null, [companies])
  const [postOpen, setPostOpen] = useState(false)
  const [posting, setPosting] = useState(false)
  const [annForm, setAnnForm] = useState({ title: "", message: "", type: "Info", audienceRole: "All", isDismissible: true, requiresAck: false, actionLabel: "", actionUrl: "" })

  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  // The business type id is what is held; the CompanyType and the templates are
  // derived from it, so this dialog and /companies cannot drift on what a given
  // business means.
  // Spec Part 2.1: Projects & Contracts can be switched on while creating a Generic company.
  const [withProjects, setWithProjects] = useState(false)
  const [form, setForm] = useState<{ name: string; businessTypeId: string; email: string; phoneNumber: string }>({ name: "", businessTypeId: "water", email: "", phoneNumber: "" })
  const chosen = findBusinessType(form.businessTypeId)
  const companyType: CompanyType = chosen?.companyType ?? "Generic"

  const [officeName, setOfficeName] = useState("Business Office")
  const [userName, setUserName] = useState("")
  useEffect(() => {
    let bo = "", un = ""
    try { bo = localStorage.getItem("businessOfficeName") || ""; un = localStorage.getItem("username") || localStorage.getItem("userName") || "" } catch {}
    setOfficeName(((user as any)?.businessOfficeName) || bo || "Business Office")
    setUserName((user as any)?.username || un || "")
  }, [user])

  const roleLabel = isAdmin ? "Organization Admin" : "Staff"

  async function load() {
    setLoading(true)
    // Only refresh the stored list: setCompanies() would also make the first
    // company active, and the Business Office is company-neutral.
    try { const list = await getMyCompanies(); setLocal(list); useAuthStore.setState({ companies: list }) }
    catch (e: any) { toast({ title: "Could not load your Business Office", description: e?.message ?? String(e), variant: "destructive" }) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // One snapshot request per card, fanned out. Each lands on its own so a slow
  // or broken company doesn't hold up the rest of the grid, and a failure just
  // leaves that card's tiles at a dash rather than surfacing a toast — these
  // are glanceable numbers, not the reason the page exists.
  useEffect(() => {
    if (companies.length === 0) return
    let cancelled = false
    for (const c of companies) {
      getCompanySnapshot(c.farmId, c.type)
        .then((snap) => { if (!cancelled) setSnapshots((prev) => ({ ...prev, [c.farmId]: snap })) })
        .catch(() => {})
      // Generic companies keep their own base currency (587): their tiles are
      // labelled with it, never with the organisation's, so a Nigerian company's
      // ₦ figures are not shown as GH₵. Amounts are never added across companies.
      // Hotel and Restaurant the same since 615 (their own endpoint).
      const regionalKind = String(c.type).toLowerCase()
      if (regionalKind === "generic" || regionalKind === "hotel" || regionalKind === "restaurant") {
        fetchGenericRegional(c.farmId, regionalKind)
          .then((r) => { if (!cancelled) setCompanyCurrency((prev) => ({ ...prev, [c.farmId]: { code: r.currencyCode, symbol: r.currencySymbol } })) })
          .catch(() => {})
      }
    }
    return () => { cancelled = true }
  }, [companies])

  function formatMetric(value: number | null, format: MetricFormat, farmId?: string): string {
    // Null is "no number yet" — the dash the tiles have always shown. Zero is a
    // real measurement and prints as 0.
    if (value === null || !Number.isFinite(value)) return "—"
    // showSymbol: false always — the farm-settings symbol doesn't apply in the
    // Business Office. The org symbol is prefixed here instead, and only once
    // the user has asked for it.
    const own = farmId ? companyCurrency[farmId] : undefined
    if (format === "money" && own) {
      return formatMoneyIn(value, { code: own.code, symbol: own.symbol, showSymbol: showCurrency }, { decimals: 0 })
    }
    if (format === "money") {
      const n = fmtMoneyShort(value, { showSymbol: false })
      return showCurrency ? `${orgSymbol} ${n}` : n
    }
    if (format === "kg") return `${Math.round(value).toLocaleString()} kg`
    return Math.round(value).toLocaleString()
  }

  async function loadAnnouncements() {
    try { setAnnouncements(await listAnnouncements({ orgOwnerUserId, isAdmin, farmId: activeFarmId })) } catch {}
  }
  useEffect(() => { void loadAnnouncements() }, [orgOwnerUserId, isAdmin, activeFarmId]) // eslint-disable-line react-hooks/exhaustive-deps

  // The "New company" button moved to the top bar (shell). It opens this page's
  // create dialog via a custom event (when already here) or ?new=1 (on navigation).
  useEffect(() => {
    const openNew = () => setOpen(true)
    window.addEventListener("bo:new-company", openNew)
    try { if (new URLSearchParams(window.location.search).get("new") === "1") setOpen(true) } catch {}
    return () => window.removeEventListener("bo:new-company", openNew)
  }, [])

  async function annAction(a: Announcement, action: "Dismiss" | "Ack") {
    try {
      await setAnnouncementReceipt(a.announcementId, action)
      if (action === "Dismiss") setAnnouncements((p) => p.filter((x) => x.announcementId !== a.announcementId))
      else setAnnouncements((p) => p.map((x) => x.announcementId === a.announcementId ? { ...x, acknowledgedAt: new Date().toISOString() } : x))
    } catch (e: any) { toast({ title: "Action failed", description: e?.message, variant: "destructive" }) }
  }
  async function annDelete(a: Announcement) {
    if (!orgOwnerUserId) return
    try { await deleteAnnouncement(a.announcementId, orgOwnerUserId); setAnnouncements((p) => p.filter((x) => x.announcementId !== a.announcementId)) }
    catch (e: any) { toast({ title: "Delete failed", description: e?.message, variant: "destructive" }) }
  }
  async function postAnnouncement() {
    if (!annForm.title.trim()) return toast({ title: "Title is required", variant: "destructive" })
    setPosting(true)
    try {
      await createAnnouncement({ orgOwnerUserId, title: annForm.title, message: annForm.message, type: annForm.type, audienceRole: annForm.audienceRole, isDismissible: annForm.isDismissible, requiresAck: annForm.requiresAck, actionLabel: annForm.actionLabel || null, actionUrl: annForm.actionUrl || null })
      toast({ title: "Announcement posted" })
      setPostOpen(false); setAnnForm({ title: "", message: "", type: "Info", audienceRole: "All", isDismissible: true, requiresAck: false, actionLabel: "", actionUrl: "" })
      await loadAnnouncements()
    } catch (e: any) { toast({ title: "Post failed", description: e?.message, variant: "destructive" }) }
    finally { setPosting(false) }
  }

  async function openCompany(c: Company, path?: string) {
    setOpeningId(c.farmId)
    try {
      const res = await switchCompany(c.farmId)
      setActiveCompany(res.farmId, res.farmName, c.type, res.accessToken.token)
      router.push(path ?? dashboardHomeForType(c.type))
    } catch (e: any) { toast({ title: "Couldn't open company", description: e?.message ?? String(e), variant: "destructive" }); setOpeningId(null) }
  }
  async function create() {
    if (!form.name.trim()) return toast({ title: "Company name is required", variant: "destructive" })
    setSaving(true)
    try {
      const created = await createCompany({ name: form.name, type: companyType, email: form.email || undefined, phoneNumber: form.phoneNumber || undefined })
      toast({ title: `Created ${form.name}` })
      const to = (form.email.trim() || userEmail || "").trim()
      if (to) { try { await sendCompanyWelcomeEmail({ email: to, companyName: form.name, companyType }) } catch {} }
      setOpen(false); setForm({ name: "", businessTypeId: "water", email: "", phoneNumber: "" }); await load()
      // The shell's sidebar keeps its own copy of the company list — tell it to reload.
      window.dispatchEvent(new CustomEvent("bo:companies-changed"))

      // A business type that carries a template needs setting up before it is
      // useful, so switch into the new company and hand over to the wizard.
      // Switching first is what makes the wizard's requests target it. Without
      // this a templated business was created and then left empty.
      if (needsTemplate(chosen) && created?.farmId) {
        try {
          const res = await switchCompany(created.farmId)
          setActiveCompany(res.farmId, res.farmName, companyType, res.accessToken.token)
          router.push(`/generic-setup/wizard?industry=${encodeURIComponent(chosen!.industryTemplate!)}${withProjects ? "&projects=1" : ""}`)
        } catch {
          // Switching failed — the company still exists and the owner can open
          // it from this list, so say nothing louder than the create toast.
        }
      }
    } catch (e: any) { toast({ title: "Create failed", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const counts = useMemo(() => {
    const by = (t: string) => companies.filter((c) => c.type === t).length
    return { total: companies.length, water: by("Water"), poultry: by("Poultry"), generic: by("Generic"), hotel: by("Hotel") }
  }, [companies])
  const visible = useMemo(() => companies.filter((c) => {
    if (typeFilter !== "all" && c.type !== typeFilter) return false
    if (q && !(`${c.name} ${c.type} ${c.role}`.toLowerCase().includes(q.toLowerCase()))) return false
    return true
  }), [companies, q, typeFilter])

  return (
    <BusinessOfficeShell active="home">
      <main className="flex-1 overflow-auto p-4 sm:p-6 space-y-6">
        {/* Welcome + org actions now live in the coloured top bar (shell). The
            "New company" button there opens this page's create dialog via event. */}

        {/* Contact support at the top, so help (and our call lines) is the first
            thing a user sees on the Business Office. */}
        <section>
          <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-2">Need help?</h3>
          <ContactSupport />
        </section>

        {/* Announcements */}
        <section id="notices">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wide flex items-center gap-1.5"><Megaphone className="h-4 w-4" /> VisibilityCore Announcements</h3>
            {isAdmin && <Button size="sm" variant="outline" onClick={() => setPostOpen(true)}><Plus className="h-4 w-4 mr-1" /> Post</Button>}
          </div>
          {announcements.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-4 text-sm text-slate-400">No new notifications.</div>
          ) : (
            <div className="space-y-2">
              {announcements.map((a) => {
                const st = annStyle(a.type); const Icon = st.icon; const acked = !!a.acknowledgedAt
                return (
                  <div key={a.announcementId} className={`rounded-xl border p-4 flex items-start gap-3 ${st.tone}`}>
                    <span className="h-9 w-9 grid place-items-center rounded-lg bg-white/70 shrink-0"><Icon className="h-5 w-5" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-slate-900">{a.title}</span>
                        <Badge className="bg-white/70 text-slate-700">{a.type}</Badge>
                        {a.requiresAck && <Badge className={acked ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-700"}>{acked ? "Acknowledged" : "Action needed"}</Badge>}
                      </div>
                      {a.message && <p className="text-sm text-slate-700 mt-0.5">{a.message}</p>}
                      <div className="mt-2 flex items-center gap-3">
                        {a.actionUrl && <a href={a.actionUrl} className="text-sm font-semibold underline underline-offset-2">{a.actionLabel || "Open"}</a>}
                        {a.requiresAck && !acked && <button onClick={() => annAction(a, "Ack")} className="text-sm font-semibold text-emerald-700 hover:underline">Acknowledge</button>}
                        {isAdmin && a.orgOwnerUserId && <button onClick={() => annDelete(a)} className="text-sm text-slate-500 hover:text-rose-600 inline-flex items-center gap-1"><Trash2 className="h-3.5 w-3.5" /> Delete</button>}
                      </div>
                    </div>
                    {a.isDismissible && <button onClick={() => annAction(a, "Dismiss")} className="text-slate-400 hover:text-slate-700 shrink-0" aria-label="Dismiss"><X className="h-4 w-4" /></button>}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* Summary tiles */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <SummaryTile label="Companies" value={loading ? "…" : counts.total} icon={Building2} tone="text-slate-600" bg="bg-slate-100" />
          <SummaryTile label="Water" value={loading ? "…" : counts.water} icon={Droplets} tone="text-sky-600" bg="bg-sky-100" />
          <SummaryTile label="Poultry" value={loading ? "…" : counts.poultry} icon={Bird} tone="text-orange-600" bg="bg-orange-100" />
          <SummaryTile label="Generic" value={loading ? "…" : counts.generic} icon={ShoppingBag} tone="text-violet-600" bg="bg-violet-100" />
          <SummaryTile label="Hotel" value={loading ? "…" : counts.hotel} icon={Building2} tone="text-purple-600" bg="bg-purple-100" />
        </div>

        {/* Companies */}
        <section>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
            <h2 className="text-lg font-semibold text-slate-900">Your companies</h2>
            <div className="flex gap-2">
              {/* Off by default: the cards show plain numbers until asked. The
                  choice is remembered (SHOW_CURRENCY_KEY). */}
              <Button
                variant="outline"
                onClick={toggleCurrency}
                aria-pressed={showCurrency}
                title={showCurrency ? "Hide the currency symbol on the cards" : `Show amounts in ${orgSymbol} (Organization Profile default)`}
                className="shrink-0"
              >
                <Coins className="h-4 w-4 mr-1.5" />
                {showCurrency ? "Hide currency" : "Show currency"}
              </Button>
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search companies…" className="w-full sm:w-56" />
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  <SelectItem value="Water">Water</SelectItem>
                  <SelectItem value="Poultry">Poultry</SelectItem>
                  <SelectItem value="Generic">Generic</SelectItem>
                  <SelectItem value="Hotel">Hotel</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {loading ? (
            <div className="p-8 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading your companies…</div>
          ) : companies.length === 0 ? (
            <Card><CardContent className="p-10 text-center">
              <Building2 className="h-10 w-10 text-slate-300 mx-auto mb-3" />
              {canCreateCompany ? (<><p className="text-slate-600 mb-4">Create your first company to get started.</p><Button onClick={() => setOpen(true)}><Plus className="h-4 w-4 mr-1" /> Create company</Button></>)
                : (<p className="text-slate-600">You don&apos;t currently have access to any company. Contact your Business Office administrator.</p>)}
            </CardContent></Card>
          ) : visible.length === 0 ? (
            <Card><CardContent className="p-10 text-center text-slate-500">No companies match your search.</CardContent></Card>
          ) : (
            // Stretch to fill the row: 1 → full-width, 2 → halves, 3 → thirds, 4+ → 3/row.
            <div className={`grid gap-4 ${visible.length === 1 ? "grid-cols-1" : visible.length === 2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"}`}>
              {visible.map((c) => {
                const Icon = typeIcon(c.type); const opening = openingId === c.farmId
                return (
                  <Card key={c.farmId} className="overflow-hidden hover:shadow-lg hover:-translate-y-0.5 transition-all">
                    <div className={`h-1 ${typeStrip(c.type)}`} />
                    <CardContent className="p-4 flex flex-col gap-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={`rounded-lg p-2 ${typeTone(c.type)}`}><Icon className="h-5 w-5" /></div>
                          <div className="min-w-0"><div className="font-semibold text-slate-900 truncate">{c.name}</div><div className="text-xs text-slate-500">Role: {c.role}</div></div>
                        </div>
                        <Badge className={typeTone(c.type)}>{c.type}</Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {cardMetricsForType(c.type).filter((m) => isAdmin || !m.adminOnly).slice(0, 4).map((m) => (
                          <div key={m.label} className="rounded-lg bg-slate-50 px-2.5 py-1.5">
                            <div className="text-[11px] text-slate-500 truncate">{m.label}</div>
                            <div className="text-sm font-semibold text-slate-700 tabular-nums truncate">
                              {formatMetric(snapshotValue(snapshots[c.farmId], m.slot), m.format, c.farmId)}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <Button size="sm" className="flex-1" onClick={() => openCompany(c)} disabled={opening}>
                          {opening ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" /> Opening…</> : <>Open <ArrowRight className="h-4 w-4 ml-1" /></>}
                        </Button>
                        {isAdmin && <Button size="sm" variant="outline" onClick={() => router.push("/business-office/setup?tab=users")}>Access</Button>}
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </section>

        {/* My Tasks (347): flock lifecycle reminders across the poultry companies
            this user can open. Each company is asked separately, and the server
            decides per company whether this user may see them. */}
        <MyTasks companies={companies} onOpen={(c, path) => openCompany(c, path)} />

        {/* Quick actions */}
        <section>
          <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-2">Quick actions</h3>
          <div className="flex flex-wrap gap-2">
            {canCreateCompany && <QuickLink onClick={() => setOpen(true)} icon={Plus} label="Create company" />}
            {isAdmin && <QuickLink onClick={() => router.push("/business-office/setup?tab=users")} icon={Users} label="Manage users" />}
            <QuickLink onClick={() => router.push("/business-office/companies")} icon={Building2} label="All companies" />
            <QuickLink onClick={() => router.push("/business-office/help")} icon={HelpCircle} label="Help center" />
          </div>
        </section>

        {/* Contact support — the same card as the Help Center, so help (and our
            call lines) is one tap away from the Business Office too. */}
        <section>
          <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-2">Need help?</h3>
          <ContactSupport />
        </section>
      </main>

      {/* Create company dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create new company</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="min-w-0"><Label>Business type *</Label>
              <BusinessTypeSelector
                value={form.businessTypeId}
                onSelect={(id) => setForm((f) => ({ ...f, businessTypeId: id }))}
              />
              {needsTemplate(chosen) && (
                <p className="text-xs text-slate-500 mt-1">
                  We&apos;ll set up the right menus and starter categories for this, and you can change any of it later.
                </p>
              )}
              {needsTemplate(chosen) && <SetupProjectsCheckbox checked={withProjects} onChange={setWithProjects} />}
            </div>
            <div><Label>Company name *</Label><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Great Favour Water Co." /></div>
            <div><Label>Contact email</Label><Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></div>
            <div><Label>Phone</Label><Input value={form.phoneNumber} onChange={(e) => setForm((f) => ({ ...f, phoneNumber: e.target.value }))} /></div>
            <p className="text-xs text-slate-500">Created under <span className="font-medium">{officeName}</span>; appears here and in your switcher.</p>
            <div className="flex justify-end gap-2 pt-1"><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={create} disabled={saving}>{saving ? "Creating…" : "Create"}</Button></div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Post announcement dialog */}
      <Dialog open={postOpen} onOpenChange={setPostOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Post an announcement</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Title *</Label><Input value={annForm.title} onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })} placeholder="e.g. Subscription renewal due" /></div>
            <div><Label>Message</Label><Textarea value={annForm.message} onChange={(e) => setAnnForm({ ...annForm, message: e.target.value })} rows={3} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Type</Label>
                <Select value={annForm.type} onValueChange={(v) => setAnnForm({ ...annForm, type: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{ANN_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Audience</Label>
                <Select value={annForm.audienceRole} onValueChange={(v) => setAnnForm({ ...annForm, audienceRole: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="All">Everyone</SelectItem><SelectItem value="Admin">Admins only</SelectItem><SelectItem value="Staff">Staff only</SelectItem></SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Action label (optional)</Label><Input value={annForm.actionLabel} onChange={(e) => setAnnForm({ ...annForm, actionLabel: e.target.value })} placeholder="e.g. Renew now" /></div>
              <div><Label>Action URL (optional)</Label><Input value={annForm.actionUrl} onChange={(e) => setAnnForm({ ...annForm, actionUrl: e.target.value })} placeholder="https://…" /></div>
            </div>
            <div className="flex items-center gap-6">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={annForm.isDismissible} onChange={(e) => setAnnForm({ ...annForm, isDismissible: e.target.checked })} /> Dismissible</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={annForm.requiresAck} onChange={(e) => setAnnForm({ ...annForm, requiresAck: e.target.checked })} /> Requires acknowledgement</label>
            </div>
            <div className="flex justify-end gap-2 pt-1"><Button variant="ghost" onClick={() => setPostOpen(false)}>Cancel</Button><Button onClick={postAnnouncement} disabled={posting}>{posting ? "Posting…" : "Post announcement"}</Button></div>
          </div>
        </DialogContent>
      </Dialog>
    </BusinessOfficeShell>
  )
}

function SummaryTile({ label, value, icon: Icon, tone, bg }: { label: string; value: string | number; icon: any; tone?: string; bg?: string }) {
  return (
    <Card className="border-slate-200 hover:shadow-sm transition-shadow"><CardContent className="p-4 flex items-center gap-3">
      <span className={`h-11 w-11 grid place-items-center rounded-xl ${bg ?? "bg-slate-100"}`}><Icon className={`h-5 w-5 ${tone ?? "text-slate-600"}`} /></span>
      <div><div className="text-xs font-medium text-slate-500">{label}</div><div className="text-2xl font-bold text-slate-900 tabular-nums">{value}</div></div>
    </CardContent></Card>
  )
}
function QuickLink({ onClick, icon: Icon, label }: { onClick: () => void; icon: any; label: string }) {
  return (
    <button onClick={onClick} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 transition">
      <Icon className="h-4 w-4 text-slate-500" /> {label} <ChevronRight className="h-4 w-4 text-slate-300" />
    </button>
  )
}
