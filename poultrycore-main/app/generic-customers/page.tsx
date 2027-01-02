"use client"

import { useEffect, useMemo, useState } from "react"
import { useAsked } from "@/hooks/use-asked"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FormSection, FormField } from "@/components/ui/form-section"
import { Loader2, Plus, Users, Pencil, Trash2, ArrowLeft } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { createCustomer, updateCustomer, deleteCustomer, getCustomers, getClasses, type GenericCustomer, type GenericClass } from "@/lib/api/generic"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { ListFilters, filterByDateAndSearch } from "@/components/ui/list-filters"

// The company's own currency and decimals (Generic regional settings, 587).
import { fmtMoney as formatCompanyMoney } from "@/lib/currency"
const CUSTOMER_TYPES = ["Individual", "Business", "Government", "Walk-in", "Retail Customer", "Wholesale Customer", "Other"]

function fmt(n: number) {
  return formatCompanyMoney(n)
}

export default function GenericCustomersPage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()
  // A gym has Members, a school has Students, a cleaning firm has Clients.
  // Same page, same table, same API -- only the words change.
  const modules = useGenericModules()
  const { labels } = modules
  const isSchool = modules.industry === "School"
  const [rows, setRows] = useState<GenericCustomer[]>([])
  const [search, setSearch] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [classes, setClasses] = useState<GenericClass[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<GenericCustomer | null>(null)

  const EMPTY_FORM = {
    customerName: "",
    customerType: "Individual",
    phoneNumber: "",
    email: "",
    location: "",
    address: "",
    creditLimit: "0",
    paymentTermsDays: "0",
    openingBalance: "0",
    notes: "",
    isActive: true,
    // Student fields (school only)
    dateOfBirth: "",
    admissionNumber: "",
    classOrGrade: "",
    guardianName: "",
    guardianPhone: "",
    guardianEmail: "",
    enrollmentDate: "",
    gender: "",
  }
  const [form, setForm] = useState(EMPTY_FORM)

  const openNew = () => { setEditingId(null); setForm(EMPTY_FORM); setOpen(true) }
  const openEdit = (c: GenericCustomer) => {
    setEditingId(c.genericCustomerId)
    setForm({
      customerName: c.customerName,
      customerType: c.customerType,
      phoneNumber: c.phoneNumber ?? "",
      email: c.email ?? "",
      location: c.location ?? "",
      address: c.address ?? "",
      creditLimit: String(c.creditLimit),
      paymentTermsDays: String(c.paymentTermsDays),
      openingBalance: String(c.openingBalance),
      notes: c.notes ?? "",
      isActive: c.isActive,
      dateOfBirth: c.dateOfBirth ? c.dateOfBirth.slice(0, 10) : "",
      admissionNumber: c.admissionNumber ?? "",
      classOrGrade: c.classOrGrade ?? "",
      guardianName: c.guardianName ?? "",
      guardianPhone: c.guardianPhone ?? "",
      guardianEmail: c.guardianEmail ?? "",
      enrollmentDate: c.enrollmentDate ? c.enrollmentDate.slice(0, 10) : "",
      gender: c.gender ?? "",
    })
    setOpen(true)
  }

  const load = async () => {
    setLoading(true)
    try {
      const [custs, cls] = await Promise.all([
        getCustomers(),
        isSchool ? getClasses().catch(() => []) : Promise.resolve([]),
      ])
      setRows(custs)
      setClasses(cls.filter((c) => c.isActive))
    } catch (e: any) {
      toast({ title: `Could not load ${labels.customerPlural.toLowerCase()}`, description: e?.message ?? String(e), variant: "destructive" })
    } finally { setLoading(false) }
  }

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, router])

  // Opened from "Complete the details": straight to that customer's form.
  useAsked("edit", !loading && rows.length > 0, (id) => { const c = rows.find((x) => String(x.genericCustomerId) === id); if (c) openEdit(c) })

  const visibleRows = useMemo(
    () => filterByDateAndSearch(rows, {
      search, dateFrom, dateTo,
      searchKeys: ["customerName", "phoneNumber", "email", "location"],
    }),
    [rows, search, dateFrom, dateTo],
  )

  const onSave = async () => {
    if (!form.customerName.trim()) {
      toast({ title: "Name is required", variant: "destructive" })
      return
    }
    setSaving(true)
    try {
      const payload = {
        customerName: form.customerName.trim(),
        customerType: form.customerType,
        phoneNumber: form.phoneNumber || null,
        email: form.email || null,
        location: form.location || null,
        address: form.address || null,
        creditLimit: Number(form.creditLimit) || 0,
        paymentTermsDays: Number(form.paymentTermsDays) || 0,
        openingBalance: Number(form.openingBalance) || 0,
        isActive: form.isActive,
        notes: form.notes || null,
        // Student fields — only sent for schools, null otherwise
        ...(isSchool ? {
          dateOfBirth: form.dateOfBirth || null,
          admissionNumber: form.admissionNumber || null,
          classOrGrade: form.classOrGrade || null,
          guardianName: form.guardianName || null,
          guardianPhone: form.guardianPhone || null,
          guardianEmail: form.guardianEmail || null,
          enrollmentDate: form.enrollmentDate || null,
          gender: form.gender || null,
        } : {}),
      }
      if (editingId != null) {
        await updateCustomer(editingId, payload)
        toast({ title: `${labels.customer} updated.` })
      } else {
        const created = await createCustomer(payload)
        if (created) toast({ title: `Customer "${created.customerName}" created.` })
      }
      setOpen(false)
      setForm(EMPTY_FORM)
      setEditingId(null)
      await load()
    } catch (e: any) {
      toast({ title: editingId != null ? "Could not save changes" : `Could not create ${labels.customer.toLowerCase()}`, description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between flex-wrap gap-2">
            <div>
              <button onClick={() => router.back()} className="rounded-full p-1 hover:bg-slate-200 transition" title="Go back"><ArrowLeft className="w-5 h-5 text-slate-600" /></button>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <Users className="h-6 w-6 text-emerald-600" /> {labels.customerPlural}
              </h1>
              <p className="text-sm text-slate-500">{rows.length} {rows.length === 1 ? labels.customer.toLowerCase() : labels.customerPlural.toLowerCase()}</p>
            </div>
            <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setEditingId(null) }}>
              <DialogTrigger asChild>
                <Button onClick={openNew} className="w-full sm:w-auto h-11 sm:h-10"><Plus className="h-4 w-4 mr-1" />New {labels.customer.toLowerCase()}</Button>
              </DialogTrigger>
              <DialogContent className="w-[95vw] max-w-[1600px] max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    {editingId != null
                      ? <><Pencil className="w-5 h-5 text-blue-600" /> Edit {labels.customer.toLowerCase()}</>
                      : <><Users className="w-5 h-5 text-blue-600" /> New {labels.customer.toLowerCase()}</>}
                  </DialogTitle>
                  <DialogDescription>Capture basic contact info, credit limit and any opening balance they already owe you.</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <FormSection title="Personal information" color="indigo">
                    <FormField label={`${labels.customer} name *`} full>
                      <Input value={form.customerName} onChange={(e) => setForm((f) => ({ ...f, customerName: e.target.value }))} maxLength={200} />
                    </FormField>
                    <FormField label="Type">
                      <Select value={form.customerType} onValueChange={(v) => setForm((f) => ({ ...f, customerType: v }))}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{CUSTOMER_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                      </Select>
                    </FormField>
                    <FormField label="Phone">
                      <Input value={form.phoneNumber} onChange={(e) => setForm((f) => ({ ...f, phoneNumber: e.target.value }))} maxLength={50} />
                    </FormField>
                    <FormField label="Email">
                      <Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} maxLength={150} />
                    </FormField>
                  </FormSection>

                  <FormSection title="Address" color="green">
                    <FormField label="Location">
                      <Input value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} maxLength={255} />
                    </FormField>
                    <FormField label="Address" full>
                      <Input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} maxLength={500} />
                    </FormField>
                  </FormSection>

                  <FormSection title="Credit & balance" color="amber">
                    <FormField label="Credit limit">
                      <NumberInput step="0.01" value={form.creditLimit} onChange={(e) => setForm((f) => ({ ...f, creditLimit: e.target.value }))} />
                    </FormField>
                    <FormField label="Payment terms (days)">
                      <NumberInput min="0" value={form.paymentTermsDays} onChange={(e) => setForm((f) => ({ ...f, paymentTermsDays: e.target.value }))} />
                    </FormField>
                    <FormField label="Opening balance owed" full>
                      <NumberInput step="0.01" value={form.openingBalance} onChange={(e) => setForm((f) => ({ ...f, openingBalance: e.target.value }))} />
                    </FormField>
                  </FormSection>

                  {isSchool && (
                    <FormSection title="Student information" color="purple">
                      <FormField label="Admission number">
                        <Input value={form.admissionNumber} maxLength={50} onChange={(e) => setForm((f) => ({ ...f, admissionNumber: e.target.value }))} placeholder="e.g. STU-2026-001" />
                      </FormField>
                      <FormField label="Class / Grade">
                        {classes.length > 0 ? (
                          <Select value={form.classOrGrade} onValueChange={(v) => setForm((f) => ({ ...f, classOrGrade: v }))}>
                            <SelectTrigger><SelectValue placeholder="Select class" /></SelectTrigger>
                            <SelectContent>
                              {classes.map((c) => (
                                <SelectItem key={c.genericClassId} value={c.className}>{c.className}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <Input value={form.classOrGrade} maxLength={100} onChange={(e) => setForm((f) => ({ ...f, classOrGrade: e.target.value }))} placeholder="e.g. Primary 3, JSS 1" />
                        )}
                      </FormField>
                      <FormField label="Date of birth">
                        <Input type="date" value={form.dateOfBirth} onChange={(e) => setForm((f) => ({ ...f, dateOfBirth: e.target.value }))} />
                      </FormField>
                      <FormField label="Gender">
                        <Select value={form.gender} onValueChange={(v) => setForm((f) => ({ ...f, gender: v }))}>
                          <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Male">Male</SelectItem>
                            <SelectItem value="Female">Female</SelectItem>
                            <SelectItem value="Other">Other</SelectItem>
                          </SelectContent>
                        </Select>
                      </FormField>
                      <FormField label="Enrollment date">
                        <Input type="date" value={form.enrollmentDate} onChange={(e) => setForm((f) => ({ ...f, enrollmentDate: e.target.value }))} />
                      </FormField>
                    </FormSection>
                  )}

                  {isSchool && (
                    <FormSection title="Guardian / Parent" color="cyan">
                      <FormField label="Guardian name">
                        <Input value={form.guardianName} maxLength={200} onChange={(e) => setForm((f) => ({ ...f, guardianName: e.target.value }))} placeholder="Parent or guardian full name" />
                      </FormField>
                      <FormField label="Guardian phone">
                        <Input value={form.guardianPhone} maxLength={50} onChange={(e) => setForm((f) => ({ ...f, guardianPhone: e.target.value }))} placeholder="Phone number" />
                      </FormField>
                      <FormField label="Guardian email">
                        <Input value={form.guardianEmail} maxLength={150} onChange={(e) => setForm((f) => ({ ...f, guardianEmail: e.target.value }))} placeholder="Email address" />
                      </FormField>
                    </FormSection>
                  )}

                  <FormSection title="Notes" color="slate" columns={1}>
                    <FormField label="Notes">
                      <Textarea rows={2} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
                    </FormField>
                  </FormSection>

                  {modules.industry === "SaaS" && editingId != null && (
                    <p className="text-sm text-slate-600">Industry, account manager and how they found you are on <Link id="to-software" className="text-violet-700 underline" href={`/generic-software/clients/${editingId}?edit=1`}>their full page</Link>. Save this form first.</p>
                  )}
                  <div className="flex gap-3 justify-end pt-2">
                    <Button type="button" onClick={() => setOpen(false)} className="bg-red-600 hover:bg-red-700 text-white">Cancel</Button>
                    <Button onClick={onSave} disabled={saving}>
                      {saving ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving…</>) : (editingId != null ? "Save changes" : "Create")}
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : rows.length === 0 ? (
            <Card><CardContent className="py-8 text-center text-slate-500">No {labels.customerPlural.toLowerCase()} yet. Create your first one.</CardContent></Card>
          ) : (
            <>
            <ListFilters
              search={search} setSearch={setSearch}
              searchOnly
              searchPlaceholder="Search name, phone, email or location"
            />
            <Card>
              <CardContent className="p-0">
                <MobileCardList
                  items={visibleRows}
                  getKey={(c) => c.genericCustomerId}
                  primary={(c) => (
                    <Link href={`/generic-customers/${c.genericCustomerId}/ledger`} className="text-emerald-700 hover:underline">
                      {c.customerName}
                    </Link>
                  )}
                  secondary={(c) => (
                    <>
                      <Badge variant="outline">{c.customerType}</Badge>
                      {c.phoneNumber && <span>· {c.phoneNumber}</span>}
                    </>
                  )}
                  trailing={(c) => {
                    const overLimit = c.creditLimit > 0 && c.currentBalance > c.creditLimit
                    return !c.isActive ? <Badge variant="secondary">Inactive</Badge>
                      : overLimit ? <Badge className="bg-rose-100 text-rose-800 hover:bg-rose-100">Over limit</Badge>
                      : c.currentBalance > 0 ? <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Owes</Badge>
                      : <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">OK</Badge>
                  }}
                  details={(c) => [
                    { label: "Phone", value: c.phoneNumber ?? "—" },
                    { label: "Location", value: c.location ?? "—" },
                    { label: "Credit limit", value: c.creditLimit > 0 ? fmt(c.creditLimit) : "—" },
                    { label: "Owes us", value: <span className={c.currentBalance > 0 ? "text-rose-700 font-semibold" : ""}>{fmt(c.currentBalance)}</span> },
                  ]}
                  actions={(c) => (
                    <>
                      {modules.industry === "SaaS" && <Button size="sm" variant="outline" className="flex-1 h-10" asChild><Link href={`/generic-software/clients/${c.genericCustomerId}`}>Full page</Link></Button>}
                      <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => openEdit(c)}>
                        <Pencil className="h-4 w-4 mr-1" /> Edit
                      </Button>
                      <Button size="sm" variant="outline" className="flex-1 h-10 text-red-600 border-red-200" onClick={() => setDeleteTarget(c)}>
                        <Trash2 className="h-4 w-4 mr-1" /> Delete
                      </Button>
                    </>
                  )}
                  desktopTable={
                    <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Name</TableHead>
                          <TableHead>Type</TableHead>
                          <TableHead>Phone</TableHead>
                          <TableHead>Location</TableHead>
                          <TableHead className="text-right">Credit limit</TableHead>
                          <TableHead className="text-right">Owes us</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visibleRows.map((c) => {
                          const overLimit = c.creditLimit > 0 && c.currentBalance > c.creditLimit
                          return (
                            <TableRow key={c.genericCustomerId}>
                              <TableCell className="font-medium">
                                <Link href={`/generic-customers/${c.genericCustomerId}/ledger`} className="text-emerald-700 hover:underline">
                                  {c.customerName}
                                </Link>
                              </TableCell>
                              <TableCell><Badge variant="outline">{c.customerType}</Badge></TableCell>
                              <TableCell>{c.phoneNumber ?? "—"}</TableCell>
                              <TableCell>{c.location ?? "—"}</TableCell>
                              <TableCell className="text-right">{c.creditLimit > 0 ? fmt(c.creditLimit) : "—"}</TableCell>
                              <TableCell className={`text-right ${c.currentBalance > 0 ? "text-rose-700 font-semibold" : ""}`}>{fmt(c.currentBalance)}</TableCell>
                              <TableCell>
                                {!c.isActive ? <Badge variant="secondary">Inactive</Badge>
                                  : overLimit ? <Badge className="bg-rose-100 text-rose-800 hover:bg-rose-100">Over limit</Badge>
                                  : c.currentBalance > 0 ? <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Owes</Badge>
                                  : <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">OK</Badge>}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-right">
                                {modules.industry === "SaaS" && <Button size="sm" variant="outline" asChild><Link href={`/generic-software/clients/${c.genericCustomerId}`} title="Their software, agreements, quotes and tickets">Full page</Link></Button>}
                                <Button size="sm" variant="ghost" onClick={() => openEdit(c)} title="Edit"><Pencil className="h-4 w-4" /></Button>
                                <Button size="sm" variant="ghost" onClick={() => setDeleteTarget(c)} title="Delete"><Trash2 className="h-4 w-4 text-red-500" /></Button>
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                    </div>
                  }
                />
              </CardContent>
            </Card>
            </>
          )}
        </main>
      </div>

      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}
        title={`Delete ${labels.customer.toLowerCase()}?`}
        itemLabel={deleteTarget?.customerName}
        description={deleteTarget && deleteTarget.currentBalance > 0
          ? `"${deleteTarget.customerName}" owes ${fmt(deleteTarget.currentBalance)}. Deleting may fail if there's an outstanding balance or sale history — backend will refuse if so.`
          : undefined}
        successTitle={`${labels.customer} deleted`}
        errorTitle="Delete failed"
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteCustomer(deleteTarget.genericCustomerId)
            await load()
          }
        }}
      />
    </div>
  )
}
