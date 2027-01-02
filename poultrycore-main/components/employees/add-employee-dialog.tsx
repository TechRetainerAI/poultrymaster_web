"use client"

// Reusable Add-Employee dialog. Extracted from /employees so it can open in
// place anywhere (e.g. Business Office → Users & Permissions) instead of
// navigating to the employees page. Owns its own form state; the caller just
// controls open/close and gets an onCreated callback to refresh its list.
//
// `boMode` (Business Office): no active company, so the form shows a Company
// dropdown to choose which company the new employee joins.
//
// `prefill` (Staff page "Make employee", migration 362): start from what the
// staff record already knows; the user adds the login details. onCreated gets
// the new employee so the caller can link it to that staff record.

import { useEffect, useRef, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { UserCog, Loader2, ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { createEmployee, sendCredentialsEmail, type CreateEmployeeData, type Employee } from "@/lib/api/admin"
import { getMyCompanies, type Company } from "@/lib/api/companies"
import { getUserContext } from "@/lib/utils/user-context"
import { useToast } from "@/hooks/use-toast"
import { toastFormGuide } from "@/lib/utils/validation-toast"
import {
  DEFAULT_ADMIN_PERMISSIONS,
  ADMIN_PERMISSION_OPTIONS,
  DEFAULT_STAFF_FEATURE_PERMISSIONS,
  staffPermissionOptionsForCompanyType,
} from "@/lib/employees/permissions"
import { useAuthStore } from "@/lib/store/auth-store"
import { usePermissions } from "@/hooks/use-permissions"
import { PageAccessChecklist } from "@/components/employees/page-access-editor"
import { pagesForCompanyType } from "@/lib/iam/page-catalog"
import { defaultProfile } from "@/lib/iam/page-access-editor"
import { setPageAccess } from "@/lib/api/iam"
import { clashOf, otherUserNames } from "@/lib/employees/name-clash"

export interface EmployeePrefill { firstName: string; lastName: string; phoneNumber?: string | null; email?: string | null }

// "Ama Owusu-Ansah" -> "ama_owusuansah": the username rule is letters, digits, underscores.
const suggestUserName = (p: EmployeePrefill) =>
  [p.firstName, p.lastName].map((x) => x.trim().toLowerCase().replace(/[^a-z0-9]/g, "")).filter(Boolean).join("_")

/** Generate a random password: 8 chars, mix of upper/lower/digits. */
function generatePassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"
  let pw = ""
  for (let i = 0; i < 8; i++) pw += chars[Math.floor(Math.random() * chars.length)]
  return pw
}

const blankForm = (p?: EmployeePrefill | null) => {
  const pw = generatePassword()
  return {
  userName: p ? suggestUserName(p) : "", email: p?.email ?? "", password: pw, confirmPassword: pw,
  firstName: p?.firstName ?? "", lastName: p?.lastName ?? "", phoneNumber: p?.phoneNumber ?? "",
  isAdmin: false, adminTitle: "", adminPermissions: { ...DEFAULT_ADMIN_PERMISSIONS },
  featurePermissions: { ...DEFAULT_STAFF_FEATURE_PERMISSIONS },
}}

export function AddEmployeeDialog({
  open,
  onOpenChange,
  boMode = false,
  prefill,
  offerPayroll = false,
  payrollDefaultOn = false,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  boMode?: boolean
  prefill?: EmployeePrefill | null
  /** Show "Also add to payroll". When ticked, the caller creates the linked staff record. */
  offerPayroll?: boolean
  /** Start the "Also add to payroll" switch on (the Staff page). */
  payrollDefaultOn?: boolean
  onCreated?: (employee: Employee | undefined, options?: { addToPayroll: boolean; person: EmployeePrefill }) => void | Promise<void>
}) {
  const { toast } = useToast()
  const [createLoading, setCreateLoading] = useState(false)
  const [createError, setCreateError] = useState("")
  // Generic only: a username or email that somebody has already is said at its own box.
  const [clash, setClash] = useState<"userName" | "email" | null>(null)
  const userNameBox = useRef<HTMLInputElement>(null)
  const emailBox = useRef<HTMLInputElement>(null)
  // The boxes are locked while it is being sent, so the cursor goes there afterwards.
  useEffect(() => { if (clash && !createLoading) (clash === "userName" ? userNameBox : emailBox).current?.focus() }, [clash, createLoading])
  const [showStaffPermissions, setShowStaffPermissions] = useState(false)
  const [boCompanies, setBoCompanies] = useState<Company[]>([])
  const [boFarmId, setBoFarmId] = useState("")
  const [createForm, setCreateForm] = useState(blankForm())
  const [addToPayroll, setAddToPayroll] = useState(false)
  // Per-company page access (506/507): the new person's ticks, saved right after the account is created.
  const { pageAccess } = usePermissions()
  const activeFarmTypeForPages = useAuthStore((s) => s.activeFarmType)
  const [pageDraft, setPageDraft] = useState<Set<string>>(new Set())
  // Only the toggles that apply to the company this employee is being created
  // in. In Business Office mode that's whichever company is picked in the
  // selector above — the same rule Manage access uses, just with the one company
  // they're starting with. The form still carries every key.
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const newEmployeeFarmType = boMode
    ? boCompanies.find((c) => c.farmId === boFarmId)?.type
    : activeFarmType
  const generic = newEmployeeFarmType === "Generic"
  const staffOptions = staffPermissionOptionsForCompanyType(newEmployeeFarmType)

  // Reset the form each time the dialog opens; load companies in office mode.
  useEffect(() => {
    if (!open) return
    setCreateForm(blankForm(prefill))
    setCreateError("")
    setClash(null)
    setShowStaffPermissions(false)
    setAddToPayroll(payrollDefaultOn)
    setBoFarmId("")
    setPageDraft(defaultProfile(pagesForCompanyType(activeFarmTypeForPages)))
    if (boMode) getMyCompanies().then(setBoCompanies).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prefill is read once per opening
  }, [open, boMode])

  // Business Office: the company is picked in the dialog, so the default ticks follow its type.
  useEffect(() => {
    if (!boMode || !boFarmId) return
    setPageDraft(defaultProfile(pagesForCompanyType(boCompanies.find((c) => c.farmId === boFarmId)?.type)))
  }, [boMode, boFarmId, boCompanies])

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreateLoading(true)
    setCreateError("")
    setClash(null)
    // In Business Office mode the company is chosen in the dialog (no active
    // company); otherwise use the active company's context.
    let farmId: string
    let farmName: string
    if (boMode) {
      if (!boFarmId) { setCreateError("Please select a company for this employee."); setCreateLoading(false); return }
      const c = boCompanies.find((x) => x.farmId === boFarmId)
      farmId = boFarmId
      farmName = c?.name || ""
    } else {
      const ctx = getUserContext()
      farmId = ctx.farmId
      farmName = localStorage.getItem("farmName") || "My Farm"
      if (!farmId) { setCreateError("Farm information not found."); setCreateLoading(false); return }
    }
    if (!createForm.firstName.trim() || !createForm.lastName.trim() || !createForm.phoneNumber.trim() || !createForm.email.trim()) {
      const msg = "First name, last name, phone number, and email are required."
      setCreateError(msg)
      toastFormGuide(toast, "Fill in first name, last name, phone number, and email — they are required to create an employee account.")
      setCreateLoading(false)
      return
    }
    if (createForm.password !== createForm.confirmPassword) { setCreateError("Passwords do not match"); setCreateLoading(false); return }
    if (createForm.password.length < 4) { setCreateError("Password must be at least 4 characters long"); setCreateLoading(false); return }
    if (!/^[a-zA-Z0-9_]+$/.test(createForm.userName)) { setCreateError("Username can only contain letters, digits, and underscores"); setCreateLoading(false); return }

    const employeeData: CreateEmployeeData = {
      userName: createForm.userName, email: createForm.email, password: createForm.password,
      firstName: createForm.firstName, lastName: createForm.lastName,
      phoneNumber: createForm.phoneNumber, farmId, farmName,
      isAdmin: createForm.isAdmin,
      adminTitle: createForm.isAdmin ? createForm.adminTitle.trim() : "",
      adminPermissions: createForm.isAdmin ? createForm.adminPermissions : undefined,
      featurePermissions: createForm.featurePermissions,
    }
    const result = await createEmployee(employeeData, generic)
    if (result.success && pageAccess && result.data?.id) {
      // The account exists; now give it exactly the pages ticked in this dialog.
      const pa = await setPageAccess(result.data.id, { farmId, permissionKeys: [...pageDraft], reason: "Set when the employee was added" })
      if (!pa.success) toast({ title: "Employee created, but page access was not saved", description: pa.message, variant: "destructive" })
    }
    if (result.success) {
      toast({ title: "Success!", description: "Employee created successfully." })
      const to = createForm.email.trim()
      if (to) {
        const r = await sendCredentialsEmail({ email: to, userName: createForm.userName.trim(), password: createForm.password, farmName })
        if (r.success) toast({ title: "Credentials emailed", description: `Login details sent to ${to}.` })
        else toast({ title: "Couldn't email credentials", description: r.message || "Email was not sent.", variant: "destructive" })
      }
      onOpenChange(false)
      await onCreated?.(result.data, {
        addToPayroll: offerPayroll && addToPayroll,
        person: { firstName: createForm.firstName.trim(), lastName: createForm.lastName.trim(), phoneNumber: createForm.phoneNumber.trim(), email: createForm.email.trim() },
      })
    } else {
      const taken = generic ? clashOf(result.message) : null
      if (taken) setClash(taken)
      else setCreateError(generic ? (result.message || "").replace(/^(Error creating employee: )?(Failed to create employee: )?/, "") || "The employee was not created. Try again." : result.message || "Failed to create employee")
    }
    setCreateLoading(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={generic ? "w-[96vw] max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-6xl" : "max-w-lg max-h-[90vh] overflow-y-auto"}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><UserCog className="w-5 h-5 text-blue-600" /> Add New Employee</DialogTitle>
          <DialogDescription>
            {prefill
              ? `Give ${prefill.firstName} ${prefill.lastName} a login. Their staff record is linked to it, so they show on both Employees and Staff.`
              : "Create a staff member or configure an admin with custom permissions"}
          </DialogDescription>
        </DialogHeader>
        {createError && !generic && <Alert variant="destructive"><AlertDescription>{createError}</AlertDescription></Alert>}
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          <div className={generic ? "grid items-start gap-5 lg:grid-cols-2" : "space-y-4"}>
          <div className="min-w-0 space-y-4">
          {boMode && (
            <div className="rounded-xl border border-orange-200 overflow-hidden">
              <div className="bg-orange-500 px-4 py-2 text-sm font-semibold text-white">Company</div>
              <div className="p-4 bg-white space-y-2">
                <Label className="text-sm font-medium text-slate-700">Assign to company *</Label>
                <Select value={boFarmId || undefined} onValueChange={setBoFarmId} disabled={createLoading}>
                  <SelectTrigger><SelectValue placeholder="Select a company for this employee" /></SelectTrigger>
                  <SelectContent>
                    {boCompanies.length === 0
                      ? <div className="px-2 py-1.5 text-xs text-slate-400">No companies yet. Create one first.</div>
                      : boCompanies.map((c) => <SelectItem key={c.farmId} value={c.farmId}>{c.name} · {c.type}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-xs text-slate-400">The employee is created under this company. Grant access to more companies afterwards from Users &amp; Permissions.</p>
              </div>
            </div>
          )}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Personal Information</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-white">
              <div className="space-y-2">
                <Label className="text-sm font-medium text-slate-700">First Name *</Label>
                <Input name="firstName" value={createForm.firstName} onChange={(e) => setCreateForm({...createForm, firstName: e.target.value})} required disabled={createLoading} placeholder="John" />
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-medium text-slate-700">Last Name *</Label>
                <Input name="lastName" value={createForm.lastName} onChange={(e) => setCreateForm({...createForm, lastName: e.target.value})} required disabled={createLoading} placeholder="Doe" />
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-medium text-slate-700">Phone Number *</Label>
                <Input name="phoneNumber" type="tel" value={createForm.phoneNumber} onChange={(e) => setCreateForm({...createForm, phoneNumber: e.target.value})} required disabled={createLoading} placeholder="+233 533431086" />
              </div>
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="bg-green-600 px-4 py-2 text-sm font-semibold text-white">Account Information</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-white">
              <div className="space-y-2">
                <Label className="text-sm font-medium text-slate-700">Username * <span className="text-xs text-slate-500 font-normal">(letters, digits, underscores)</span></Label>
                <Input ref={userNameBox} name="userName" aria-invalid={clash === "userName" || undefined} aria-describedby={clash === "userName" ? "username-taken" : undefined} value={createForm.userName} onChange={(e) => { if (clash === "userName") setClash(null); setCreateForm({...createForm, userName: e.target.value}) }} required disabled={createLoading} placeholder="james_quayson" pattern="[a-zA-Z0-9_]+" />
                {clash === "userName" && (
                  <div id="username-taken" role="alert" className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                    <p><b>The username “{createForm.userName}” is already taken.</b> Every username can be used only once in the whole system, also by people of other companies. Choose another one:</p>
                    <div className="flex flex-wrap gap-2">{otherUserNames(createForm.userName, createForm.firstName, createForm.lastName).map((n) => <button key={n} type="button" className="rounded-full border border-red-300 bg-white px-3 py-1 text-sm font-medium text-slate-900 hover:border-slate-500" onClick={() => { setClash(null); setCreateForm({...createForm, userName: n}) }}>{n}</button>)}</div>
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-medium text-slate-700">Email *</Label>
                <Input ref={emailBox} name="email" type="email" aria-invalid={clash === "email" || undefined} value={createForm.email} onChange={(e) => { if (clash === "email") setClash(null); setCreateForm({...createForm, email: e.target.value}) }} required disabled={createLoading} placeholder="employee@example.com" />
                {clash === "email" && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><b>This email already belongs to another login.</b> Use another email for this employee.</p>}
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-medium text-slate-700">Password * <span className="text-xs text-slate-500 font-normal">(auto-generated)</span></Label>
                <div className="flex gap-1.5">
                  <Input name="password" type="text" value={createForm.password} onChange={(e) => setCreateForm({...createForm, password: e.target.value, confirmPassword: e.target.value})} required disabled={createLoading} placeholder="At least 4 characters" className="font-mono" />
                  <button type="button" disabled={createLoading} className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100" onClick={() => { const pw = generatePassword(); setCreateForm({...createForm, password: pw, confirmPassword: pw}) }}>
                    Regenerate
                  </button>
                </div>
                <p className="text-xs text-slate-500">Auto-generated. Will be emailed to the employee if email is provided.</p>
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-medium text-slate-700">Confirm Password *</Label>
                <Input name="confirmPassword" type="text" value={createForm.confirmPassword} onChange={(e) => setCreateForm({...createForm, confirmPassword: e.target.value})} required disabled={createLoading} placeholder="Re-enter password" className="font-mono" />
              </div>
            </div>
          </div>
          </div>
          <div className="min-w-0 space-y-4">
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="bg-cyan-700 px-4 py-2 text-sm font-semibold text-white">Admin Access</div>
            <div className="p-4 bg-white space-y-4">
              <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800">Create as administrator</p>
                  <p className="text-xs text-slate-500">Enable this to assign granular admin permissions.</p>
                </div>
                <Switch
                  checked={createForm.isAdmin}
                  onCheckedChange={(checked) => setCreateForm({ ...createForm, isAdmin: checked })}
                  disabled={createLoading}
                  aria-label="Create as administrator"
                />
              </div>

              {createForm.isAdmin && (
                <div className="space-y-4">
                  <div className="rounded-lg border border-slate-200 p-3 bg-cyan-50/60">
                    <p className="text-sm font-medium text-slate-800">
                      {createForm.firstName || createForm.userName || "New admin"}
                    </p>
                    <p className="text-xs text-slate-600">
                      Configure what this admin can do. Permissions can be updated later.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-slate-700">Custom title (optional)</Label>
                    <Input
                      name="adminTitle"
                      value={createForm.adminTitle}
                      onChange={(e) => setCreateForm({ ...createForm, adminTitle: e.target.value })}
                      disabled={createLoading}
                      placeholder="admin"
                      maxLength={30}
                    />
                    <p className="text-xs text-slate-500">Shown instead of the default admin label.</p>
                  </div>

                  <div className="rounded-lg border border-slate-200 divide-y">
                    <div className="px-3 py-2 bg-slate-50">
                      <p className="text-sm font-semibold text-slate-800">What can this admin do?</p>
                    </div>
                    {ADMIN_PERMISSION_OPTIONS.map((perm) => (
                      <div key={perm.key} className="flex items-center justify-between gap-3 px-3 py-2">
                        <div className="min-w-0">
                          <p className="text-sm text-slate-800">{perm.label}</p>
                          {perm.hint && <p className="text-xs text-slate-500">{perm.hint}</p>}
                        </div>
                        <Switch
                          checked={createForm.adminPermissions[perm.key]}
                          onCheckedChange={(checked) =>
                            setCreateForm({
                              ...createForm,
                              adminPermissions: { ...createForm.adminPermissions, [perm.key]: checked },
                            })
                          }
                          disabled={createLoading}
                          aria-label={perm.label}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="bg-slate-700 px-4 py-2 text-sm font-semibold text-white">Staff Page Access</div>
            {pageAccess ? (
              <div className="p-4 bg-white space-y-2">
                <p className="text-xs text-slate-600">
                  Common pages are ticked for you; sensitive ones (payroll, cash, profit &amp; loss, owner money…) are not.
                  Untick anything this employee should not open.
                </p>
                <PageAccessChecklist
                  pages={pagesForCompanyType(boMode ? boCompanies.find((c) => c.farmId === boFarmId)?.type : activeFarmTypeForPages)}
                  draft={pageDraft}
                  onDraftChange={setPageDraft}
                  disabled={createLoading}
                />
              </div>
            ) : (
            <div className="p-4 bg-white space-y-3">
              <p className="text-xs text-slate-600">Set exactly what employees can access.</p>
              <Button
                type="button"
                variant="outline"
                className="w-full justify-between"
                onClick={() => setShowStaffPermissions((prev) => !prev)}
                disabled={createLoading}
              >
                <span>Select Staff Permissions</span>
                <ChevronDown className={cn("h-4 w-4 transition-transform", showStaffPermissions && "rotate-180")} />
              </Button>

              {showStaffPermissions && (
                <div className="rounded-lg border border-slate-200 divide-y">
                  {staffOptions.map((perm) => (
                    <div key={perm.key} className="flex items-center justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-sm text-slate-800">{perm.label}</p>
                        {perm.hint && <p className="text-xs text-slate-500">{perm.hint}</p>}
                      </div>
                      <Switch
                        checked={createForm.featurePermissions[perm.key]}
                        onCheckedChange={(checked) =>
                          setCreateForm({
                            ...createForm,
                            featurePermissions: { ...createForm.featurePermissions, [perm.key]: checked },
                          })
                        }
                        disabled={createLoading}
                        aria-label={perm.label}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
            )}
          </div>
          {offerPayroll && !prefill && (
            <label className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 cursor-pointer">
              <Switch checked={addToPayroll} onCheckedChange={setAddToPayroll} disabled={createLoading} aria-label="Also add to payroll" />
              <span>
                <span className="block text-sm font-medium text-slate-800">Also add to payroll</span>
                <span className="block text-xs text-slate-500">Also puts them on the Staff page, linked to this login as one person. Set their role and pay there afterwards.</span>
              </span>
            </label>
          )}
          </div>
          </div>
          <div className={generic ? "sticky -bottom-6 z-10 -mx-6 -mb-6 space-y-3 border-t border-slate-200 bg-white px-6 py-4" : undefined}>
          {generic && createError && <Alert variant="destructive"><AlertDescription>{createError}</AlertDescription></Alert>}
          {generic && clash && <p className="text-right text-sm text-red-700">Nothing was saved yet. Change the {clash === "email" ? "email" : "username"} and press Create again.</p>}
          <div className={generic ? "flex justify-end gap-3" : "flex gap-3 justify-end pt-2"}>
            <Button type="button" onClick={() => onOpenChange(false)} className="bg-red-600 hover:bg-red-700 text-white">Cancel</Button>
            <Button type="submit" disabled={createLoading}>
              {createLoading ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating...</>
              ) : (
                <><UserCog className="w-4 h-4 mr-2" />{createForm.isAdmin ? "Create Admin" : "Create Employee"}</>
              )}
            </Button>
          </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
