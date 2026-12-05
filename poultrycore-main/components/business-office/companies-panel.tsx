"use client"

// Business Office → Companies (Prompt 4). Full company list — opening a company
// switches into Company Mode.
// Extracted from the page so Business Setup can render it inline in a tab.

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Building2, Bird, Droplets, ShoppingBag, Plus, Loader2, ArrowRight, Pencil, Trash2, PawPrint, Check, ChevronsUpDown } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useCanCreateCompany } from "@/hooks/use-setup-access"
import {
  getMyCompanies, createCompany, updateCompany, deleteCompany, sendCompanyWelcomeEmail, switchCompany,
  dashboardHomeForType, type Company, type CompanyType,
} from "@/lib/api/companies"
// The same list /companies offers. Before this the panel had its own hardcoded
// three options and set no template, so a company created from the Business
// Office could never be a Gym, a School or a SaaS business — and a Generic one
// arrived with none of its menus or starter categories.
import { BUSINESS_TYPES, findBusinessType, needsTemplate, businessTypeForIndustry, groupedBusinessTypes } from "@/lib/companies/business-types"
import { getBusinessTemplateFor } from "@/lib/api/generic-subscriptions"
import { SetupProjectsCheckbox } from "@/components/generic/projects/setup-projects-checkbox"

// Derived from the business-type list rather than hardcoded, so a company type
// added there shows up in the filter without a second edit here.
const COMPANY_TYPES: CompanyType[] =
  Array.from(new Set(BUSINESS_TYPES.map((t) => t.companyType)))

function typeIcon(t: string) { return t === "Water" ? Droplets : t === "Poultry" ? Bird : t === "Generic" ? ShoppingBag : t === "Livestock" ? PawPrint : Building2 }
function typeTone(t: string) { return t === "Water" ? "bg-sky-100 text-sky-700" : t === "Poultry" ? "bg-orange-100 text-orange-700" : t === "Generic" ? "bg-violet-100 text-violet-700" : t === "Livestock" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700" }
function typeStrip(t: string) { return t === "Water" ? "bg-sky-400" : t === "Poultry" ? "bg-orange-400" : t === "Generic" ? "bg-violet-400" : t === "Livestock" ? "bg-amber-700" : "bg-slate-300" }

// ---------------------------------------------------------------------------
// Searchable, grouped business type selector (Popover + Command / cmdk).
// Replaces the flat <Select> so owners can discover business types quickly.
// ---------------------------------------------------------------------------
const groups = groupedBusinessTypes()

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
            {groups.map((g) => (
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

export function CompaniesPanel({ showHeading = true }: { showHeading?: boolean }) {
  const router = useRouter()
  const { toast } = useToast()
  const permissions = usePermissions()
  const isAdmin = permissions.isAdmin
  // Account owner only: creating a company makes the caller its owner.
  // Admin-flagged staff keep Edit.
  const canCreateCompany = useCanCreateCompany()
  const setActiveCompany = useAuthStore((s) => s.setActiveCompany)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const userEmail = useAuthStore((s) => s.user?.email)

  const [companies, setLocal] = useState<Company[]>([])
  const [loading, setLoading] = useState(true)
  const [openingId, setOpeningId] = useState<string | null>(null)
  const [q, setQ] = useState("")
  const [typeFilter, setTypeFilter] = useState("all")
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  // The business type id is what is held; the CompanyType and the templates are
  // derived from it, so this form and /companies cannot drift on what a given
  // business means.
  // Spec Part 2.1: Projects & Contracts can be switched on while creating a Generic company.
  const [withProjects, setWithProjects] = useState(false)
  const [form, setForm] = useState<{ name: string; businessTypeId: string; email: string; phoneNumber: string }>({ name: "", businessTypeId: "water", email: "", phoneNumber: "" })
  const chosen = findBusinessType(form.businessTypeId)
  const companyType: CompanyType = chosen?.companyType ?? "Generic"
  // Doc 3 §8: edit an existing company (name/email/phone; type is fixed).
  const [editing, setEditing] = useState<Company | null>(null)
  const [editForm, setEditForm] = useState<{ name: string; email: string; phoneNumber: string }>({ name: "", email: "", phoneNumber: "" })
  const [editSaving, setEditSaving] = useState(false)
  // Soft-delete a company (owner only; confirmed first).
  const [deleteTarget, setDeleteTarget] = useState<Company | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Generic is a family (Gym, School, Salon...). The specific business is the
  // industry template stamped on the company, keyed here by farmId -> label.
  // Read per company after the list arrives; a failed or untemplated read just
  // leaves the card showing "Generic", as before.
  const [genericKind, setGenericKind] = useState<Record<string, string>>({})
  async function loadGenericKinds(list: Company[]) {
    const generic = list.filter((c) => c.type === "Generic")
    const pairs = await Promise.all(generic.map(async (c) => {
      try {
        const t = await getBusinessTemplateFor(c.farmId)
        const industry = t?.genericIndustryTemplate
        if (!industry) return null
        return [c.farmId, businessTypeForIndustry(industry)?.label ?? industry] as const
      } catch { return null }
    }))
    setGenericKind(Object.fromEntries(pairs.filter((p): p is readonly [string, string] => !!p)))
  }

  async function load() {
    setLoading(true)
    // Only refresh the stored list. setCompanies() also makes the first company
    // active when none is, and the Business Office shell clears the active
    // company on mount: the two fought (company switch -> permissions reload ->
    // page remount -> clear -> select ...) and the page flickered non-stop.
    try { const list = await getMyCompanies(); setLocal(list); useAuthStore.setState({ companies: list }); void loadGenericKinds(list) }
    catch (e: any) { toast({ title: "Could not load companies", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // The Business Office sidebar lists companies too and keeps its own copy —
  // tell it to reload after any create/edit/delete here.
  const notifyShell = () => { try { window.dispatchEvent(new CustomEvent("bo:companies-changed")) } catch {} }
  // Seed the search box from the Business Office header search (?q=).
  useEffect(() => { try { const v = new URLSearchParams(window.location.search).get("q"); if (v) setQ(v) } catch {} }, [])

  async function openCompany(c: Company) {
    setOpeningId(c.farmId)
    try { const res = await switchCompany(c.farmId); setActiveCompany(res.farmId, res.farmName, c.type, res.accessToken.token); router.push(dashboardHomeForType(c.type)) }
    catch (e: any) { toast({ title: "Couldn't open company", description: e?.message, variant: "destructive" }); setOpeningId(null) }
  }
  async function create() {
    if (!form.name.trim()) return toast({ title: "Company name is required", variant: "destructive" })
    setSaving(true)
    try {
      const created = await createCompany({ name: form.name, type: companyType, email: form.email || undefined, phoneNumber: form.phoneNumber || undefined })
      toast({ title: `Created ${form.name}` })
      const to = (form.email.trim() || userEmail || "").trim()
      if (to) { try { await sendCompanyWelcomeEmail({ email: to, companyName: form.name, companyType }) } catch {} }
      setOpen(false); setForm({ name: "", businessTypeId: "water", email: "", phoneNumber: "" }); await load(); notifyShell()

      // A business type that carries a template needs setting up before it is
      // useful, so switch into the new company and hand over to the wizard.
      // Switching first is what makes the wizard's requests target it. Same
      // handover /companies does — without it a templated business was created
      // and then left empty.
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

  function startEdit(c: Company) {
    setEditing(c)
    setEditForm({ name: c.name || "", email: (c as any).email || "", phoneNumber: (c as any).phoneNumber || "" })
  }
  async function saveEdit() {
    if (!editing) return
    if (!editForm.name.trim()) return toast({ title: "Company name is required", variant: "destructive" })
    setEditSaving(true)
    try {
      await updateCompany(editing.farmId, { name: editForm.name, email: editForm.email || null, phoneNumber: editForm.phoneNumber || null })
      toast({ title: "Company updated" })
      // Keep the active company name in sync if we edited the current one.
      if (editing.farmId === activeFarmId) setActiveCompany(editing.farmId, editForm.name, editing.type)
      setEditing(null); await load(); notifyShell()
    } catch (e: any) { toast({ title: "Update failed", description: e?.message, variant: "destructive" }) }
    finally { setEditSaving(false) }
  }

  async function doDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      const wasActive = deleteTarget.farmId === activeFarmId
      await deleteCompany(deleteTarget.farmId)
      toast({ title: `Deleted ${deleteTarget.name}` })
      setDeleteTarget(null)
      await load(); notifyShell()
      // If we just deleted the company we were working in, drop back to the
      // Business Office (neutral) rather than leaving a stale active company.
      if (wasActive) setActiveCompany("", "", "" as CompanyType)
    } catch (e: any) { toast({ title: "Delete failed", description: e?.message, variant: "destructive" }) }
    finally { setDeleting(false) }
  }

  const visible = useMemo(() => companies.filter((c) => {
    if (typeFilter !== "all" && c.type !== typeFilter) return false
    if (q && !(`${c.name} ${c.type} ${genericKind[c.farmId] ?? ""} ${c.role}`.toLowerCase().includes(q.toLowerCase()))) return false
    return true
  }), [companies, q, typeFilter, genericKind])

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        {showHeading ? (
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Companies</h1>
            <p className="text-sm text-slate-500">All companies in your Business Office. Open one to work inside it.</p>
          </div>
        ) : (
          <p className="text-sm text-slate-500">All companies in your Business Office. Open one to work inside it.</p>
        )}
        {canCreateCompany && <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4 mr-1" /> New company</Button>}
      </div>

      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search companies…" className="w-full sm:w-64" />
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          {/* Every CompanyType a company can actually be. Hotel and Restaurant
              were missing, so those companies could not be filtered for. */}
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {COMPANY_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="p-8 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : companies.length === 0 ? (
        <Card><CardContent className="p-10 text-center">
          <Building2 className="h-10 w-10 text-slate-300 mx-auto mb-3" />
          {canCreateCompany ? (<><p className="text-slate-600 mb-4">Create your first company to get started.</p><Button onClick={() => setOpen(true)}><Plus className="h-4 w-4 mr-1" /> Create company</Button></>)
            : (<p className="text-slate-600">You don&apos;t currently have access to any company. Contact your Business Office administrator.</p>)}
        </CardContent></Card>
      ) : visible.length === 0 ? (
        <Card><CardContent className="p-10 text-center text-slate-500">No companies match your search.</CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visible.map((c) => {
            const Icon = typeIcon(c.type); const opening = openingId === c.farmId
            return (
              <Card key={c.farmId} className="overflow-hidden hover:shadow-lg hover:-translate-y-0.5 transition-all">
                <div className={`h-1 ${typeStrip(c.type)}`} />
                <CardContent className="p-4 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`rounded-lg p-2 ${typeTone(c.type)}`}><Icon className="h-5 w-5" /></div>
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{c.name}</div>
                        {genericKind[c.farmId] && <div className="text-xs font-medium text-violet-700 truncate">{genericKind[c.farmId]}</div>}
                        <div className="text-xs text-slate-500">Role: {c.role}</div>
                      </div>
                    </div>
                    <Badge className={typeTone(c.type)}>{c.type}</Badge>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <Button size="sm" className="flex-1" onClick={() => openCompany(c)} disabled={opening}>
                      {opening ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" /> Opening…</> : <>Open <ArrowRight className="h-4 w-4 ml-1" /></>}
                    </Button>
                    {isAdmin && <Button size="sm" variant="outline" onClick={() => startEdit(c)} title="Edit company"><Pencil className="h-4 w-4" /></Button>}
                    {isAdmin && <Button size="sm" variant="outline" onClick={() => router.push("/business-office/setup?tab=users")}>Access</Button>}
                    {isAdmin && <Button size="sm" variant="outline" className="text-red-600 border-red-200 hover:bg-red-50" onClick={() => setDeleteTarget(c)} title="Delete company"><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create new company</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="min-w-0"><Label>Business type *</Label>
              <BusinessTypeSelector
                value={form.businessTypeId}
                onSelect={(id) => setForm({ ...form, businessTypeId: id })}
              />
              {needsTemplate(chosen) && (
                <p className="text-xs text-slate-500 mt-1">
                  We&apos;ll automatically set up the recommended features, menus and starter categories for this business. You can customise them anytime in Setup → Business Features.
                </p>
              )}
              {needsTemplate(chosen) && <SetupProjectsCheckbox checked={withProjects} onChange={setWithProjects} />}
            </div>
            <div><Label>Company name *</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Great Favour Water Co." /></div>
            <div><Label>Contact email</Label><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div><Label>Phone</Label><Input value={form.phoneNumber} onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })} /></div>
            <div className="flex justify-end gap-2 pt-1"><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={create} disabled={saving}>{saving ? "Creating…" : "Create"}</Button></div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Doc 3 §8: edit company */}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Edit company{editing ? ` — ${editing.name}` : ""}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Company type</Label><Input value={editing ? (genericKind[editing.farmId] ? `${editing.type} — ${genericKind[editing.farmId]}` : editing.type) : ""} disabled /><p className="text-xs text-slate-400 mt-1">Company type can&apos;t be changed after creation.</p></div>
            <div><Label>Company name *</Label><Input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} /></div>
            <div><Label>Contact email</Label><Input type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} /></div>
            <div><Label>Phone</Label><Input value={editForm.phoneNumber} onChange={(e) => setEditForm({ ...editForm, phoneNumber: e.target.value })} /></div>
            <div className="flex justify-end gap-2 pt-1"><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button onClick={saveEdit} disabled={editSaving}>{editSaving ? "Saving…" : "Save changes"}</Button></div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete company — confirm before soft-deleting. */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Delete company{deleteTarget ? ` — ${deleteTarget.name}` : ""}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              This removes <span className="font-medium">{deleteTarget?.name}</span> from your Business Office. Its records are kept
              and it can be restored later, but it will disappear from the app and no one will be able to open it.
            </p>
            <p className="text-xs text-slate-400">Only the company owner can delete it.</p>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</Button>
              <Button className="bg-red-600 hover:bg-red-700 text-white" onClick={doDelete} disabled={deleting}>
                {deleting ? "Deleting…" : "Delete company"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
