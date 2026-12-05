"use client"

import { useEffect, useState } from "react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { usePagination } from "@/hooks/use-pagination"
import { Plus, Building2, Bird, Droplets, Loader2, Check, UtensilsCrossed, PawPrint, ChevronsUpDown } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { getMyCompanies, createCompany, sendCompanyWelcomeEmail, switchCompany, type Company, type CompanyType } from "@/lib/api/companies"
import { BUSINESS_TYPES, findBusinessType, needsTemplate, businessTypeForIndustry, groupedBusinessTypes } from "@/lib/companies/business-types"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { useRouter } from "next/navigation"
import { useCanCreateCompany } from "@/hooks/use-setup-access"
import { fmtInstant } from "@/lib/utils/company-datetime"
import { SetupProjectsCheckbox } from "@/components/generic/projects/setup-projects-checkbox"

/** The business's own mark — same icon and colour wherever a company is named. */
function CompanyIcon({ type }: { type: CompanyType }) {
  const Icon = type === "Water" ? Droplets
    : type === "Poultry" ? Bird
    : type === "Restaurant" ? UtensilsCrossed
    : type === "Livestock" ? PawPrint
    : Building2
  const colour = type === "Water" ? "text-sky-500"
    : type === "Hotel" ? "text-purple-500"
    : type === "Restaurant" ? "text-rose-600"
    : type === "Livestock" ? "text-amber-700"
    : "text-orange-500"
  return <Icon className={`h-5 w-5 shrink-0 ${colour}`} />
}

// ---------------------------------------------------------------------------
// Searchable, grouped business type selector (Popover + Command / cmdk).
// ---------------------------------------------------------------------------
const businessGroups = groupedBusinessTypes()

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
            {businessGroups.map((g) => (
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

export default function CompaniesPage() {
  const { toast } = useToast()
  const setCompanies = useAuthStore((s) => s.setCompanies)
  const setActiveCompany = useAuthStore((s) => s.setActiveCompany)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const userEmail = useAuthStore((s) => s.user?.email)
  const logout = useLogout()
  const genericModules = useGenericModules()

  // For Generic companies, show the actual business type label (e.g., "School")
  // instead of just "Generic". Uses the cached template for the active company.
  const companyTypeLabel = (c: Company): string => {
    if (c.type !== "Generic") return c.type
    // For the active Generic company, use the cached industry template
    if (c.farmId === activeFarmId && genericModules.industry) {
      const bt = businessTypeForIndustry(genericModules.industry)
      return bt?.label ?? "Business"
    }
    return "Business"
  }

  const [companies, setLocal] = useState<Company[]>([])
  const pg = usePagination(companies)
  const [loading, setLoading] = useState(true)
  const router = useRouter()
  // Account owner only: creating a company makes the caller its owner.
  const canCreateCompany = useCanCreateCompany()

  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  // The dropdown offers BUSINESSES, not company types. Several of them map to
  // the same CompanyType ("Generic") and differ only by template, so the form
  // holds the business-type id and derives the rest from it.
  // Spec Part 2.1: Projects & Contracts can be switched on while creating a Generic company.
  const [withProjects, setWithProjects] = useState(false)
  const [form, setForm] = useState<{ name: string; businessTypeId: string; email: string; phoneNumber: string }>({
    name: "", businessTypeId: "water", email: "", phoneNumber: "",
  })
  const chosen = findBusinessType(form.businessTypeId)
  const companyType: CompanyType = chosen?.companyType ?? "Generic"

  async function load() {
    setLoading(true)
    try {
      const list = await getMyCompanies()
      setLocal(list); setCompanies(list)
    } catch (e: any) { toast({ title: "Could not load companies", description: e?.message ?? String(e), variant: "destructive" }) }
    finally { setLoading(false) }
  }

  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    if (!form.name.trim()) return toast({ title: "Name required", variant: "destructive" })
    setSaving(true)
    try {
      const created = await createCompany({ name: form.name, type: companyType, email: form.email || undefined, phoneNumber: form.phoneNumber || undefined })
      toast({ title: `Created ${form.name}` })
      // Email a confirmation to the company email, falling back to the owner's
      // account email so the creator always gets it.
      const to = (form.email.trim() || userEmail || "").trim()
      if (to) {
        const r = await sendCompanyWelcomeEmail({ email: to, companyName: form.name, companyType })
        if (r.success) toast({ title: "Confirmation emailed", description: `Sent to ${to}.` })
        else toast({ title: "Couldn't email confirmation", description: r.message || "Email was not sent.", variant: "destructive" })
      }
      setOpen(false); setForm({ name: "", businessTypeId: "water", email: "", phoneNumber: "" })
      await load()

      // A business type that carries a template needs setting up before it is
      // useful, so switch into the new company and hand over to the wizard.
      // Switching first is what makes the wizard's requests target it.
      if (needsTemplate(chosen) && created?.farmId) {
        try {
          const res = await switchCompany(created.farmId)
          setActiveCompany(res.farmId, res.farmName, companyType, res.accessToken.token)
          router.push(`/generic-setup/wizard?industry=${encodeURIComponent(chosen!.industryTemplate!)}${withProjects ? "&projects=1" : ""}`)
        } catch {
          // Switching failed — the company still exists and the owner can pick
          // it from this list, so say nothing louder than the create toast.
        }
      }
    } catch (e: any) { toast({ title: "Create failed", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  async function switchTo(c: Company) {
    if (c.farmId === activeFarmId) return
    try {
      const res = await switchCompany(c.farmId)
      setActiveCompany(res.farmId, res.farmName, c.type, res.accessToken.token)
      toast({ title: `Switched to ${c.name}`, duration: 2000 })
    } catch (e: any) { toast({ title: "Switch failed", description: e?.message, variant: "destructive" }) }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
              <Building2 className="h-6 w-6 text-orange-500" /> My companies
            </h1>
            {canCreateCompany && <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4 mr-1" /> New company</Button>}
          </div>

          <p className="text-sm text-slate-500 mb-4">
            One login, multiple businesses. Create a poultry farm or a water business — switch between them anytime
            using the company switcher at the top of the page.
          </p>

          <Card>
            <CardContent className="p-0">
              {loading ? (
                <div className="p-6 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
              ) : companies.length === 0 ? (
                <div className="p-8 text-center text-slate-500">No companies yet.</div>
              ) : (
                // Scorecards on a phone, the table on a desktop, and a "View
                // table format" toggle between them — the pattern the rest of
                // the app's lists use. Which company you are in is the one
                // thing this page exists to tell you, so the active one is
                // called out on the card itself, not only in a far-right
                // column that a narrow screen pushes off the edge.
                <MobileCardList
                  defaultOpen
                  striped
                  items={pg.pageItems}
                  pagination={pg.paginationProps}
                  getKey={(c) => c.farmId}
                  primary={(c) => (
                    <span className="inline-flex items-center gap-2">
                      <CompanyIcon type={c.type} />
                      <span className="break-words">{c.name}</span>
                    </span>
                  )}
                  secondary={(c) => (
                    <>
                      <span>{companyTypeLabel(c)}</span>
                      <span>·</span>
                      <span className="text-xs">{c.role}</span>
                    </>
                  )}
                  trailing={(c) => c.farmId === activeFarmId ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">
                      <Check className="h-3.5 w-3.5" /> Active
                    </span>
                  ) : null}
                  details={(c) => [
                    { label: "Created", value: fmtInstant(c.createdAt) },
                  ]}
                  actions={(c) => c.farmId === activeFarmId ? (
                    <p className="text-xs text-slate-500">You are working in this company.</p>
                  ) : (
                    <Button size="sm" variant="outline" className="h-10 flex-1 bg-white" onClick={() => switchTo(c)}>
                      Switch to this company
                    </Button>
                  )}
                  desktopTable={
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead></TableHead>
                          <TableHead>Name</TableHead>
                          <TableHead>Type</TableHead>
                          <TableHead>Role</TableHead>
                          <TableHead>Created</TableHead>
                          <TableHead className="text-right"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {pg.pageItems.map((c) => {
                          const isActive = c.farmId === activeFarmId
                          return (
                            <TableRow key={c.farmId}>
                              <TableCell><CompanyIcon type={c.type} /></TableCell>
                              <TableCell className="font-medium">{c.name}</TableCell>
                              <TableCell>{companyTypeLabel(c)}</TableCell>
                              <TableCell>{c.role}</TableCell>
                              <TableCell className="text-slate-500">{fmtInstant(c.createdAt)}</TableCell>
                              <TableCell className="text-right">
                                {isActive ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-600 text-sm">
                                    <Check className="h-4 w-4" /> Active
                                  </span>
                                ) : (
                                  <Button size="sm" variant="outline" onClick={() => switchTo(c)}>Switch</Button>
                                )}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  }
                />
              )}
            </CardContent>
          </Card>
        </main>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create new company</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {/* Label only in the trigger — see the note on the Business Office
                copy of this dialog: the description made the nowrap trigger wider
                than a phone and dragged the whole modal out with it. */}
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
            <div><Label>Company name *</Label>
              <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Cool Spring Water Co." /></div>
            <div><Label>Contact email</Label>
              <Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></div>
            <div><Label>Phone</Label>
              <Input value={form.phoneNumber} onChange={(e) => setForm((f) => ({ ...f, phoneNumber: e.target.value }))} /></div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button onClick={create} disabled={saving}>{saving ? "Creating…" : "Create"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
