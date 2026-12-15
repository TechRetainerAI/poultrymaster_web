"use client"

// Generic Tax Settings (migration 628).
// Company tax configuration, authorities, registrations, and reusable tax profiles.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Calculator, Plus, Pencil, Trash2, Building2, FileText, Settings, ChevronRight } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import {
  type TaxAuthority, type TaxRegistration, type TaxProfile, type TaxProfileComponent,
  type CompanyTaxSettings, type CompanyTaxSettingsInput,
  getTaxAuthorities, upsertTaxAuthority,
  getTaxRegistrations, upsertTaxRegistration,
  getTaxProfiles, upsertTaxProfile, deleteTaxProfile,
  getCompanyTaxSettings, saveCompanyTaxSettings,
  getOpeningBalances, upsertOpeningBalance, scanHistoricalTax, classifyHistoricalTax,
  type OpeningBalanceInput,
  TAX_REGIMES, RECOVERABILITY_OPTIONS, REPORTING_FREQUENCIES, ROUNDING_RULES,
} from "@/lib/api/generic-tax"

export default function GenericTaxSettingsPage() {
  const router = useRouter()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const perms = usePermissions()
  const { toast } = useToast()
  const canEdit = perms.isAdmin || perms.can("generic.financial-settings.edit")

  const [tab, setTab] = useState("settings")
  const [loading, setLoading] = useState(true)

  // Data
  const [settings, setSettings] = useState<CompanyTaxSettings | null>(null)
  const [authorities, setAuthorities] = useState<TaxAuthority[]>([])
  const [registrations, setRegistrations] = useState<TaxRegistration[]>([])
  const [profiles, setProfiles] = useState<TaxProfile[]>([])

  // Dialogs
  const [authDialog, setAuthDialog] = useState(false)
  const [editAuth, setEditAuth] = useState<Partial<TaxAuthority>>({})
  const [regDialog, setRegDialog] = useState(false)
  const [editReg, setEditReg] = useState<Partial<TaxRegistration>>({})
  const [profileDialog, setProfileDialog] = useState(false)
  const [editProfile, setEditProfile] = useState<Partial<TaxProfile>>({})
  const [editComponents, setEditComponents] = useState<TaxProfileComponent[]>([])
  const [saving, setSaving] = useState(false)

  // Historical reconciliation (634)
  const [openingBalances, setOpeningBalances] = useState<any[]>([])
  const [historicalScan, setHistoricalScan] = useState<any[]>([])
  const [obDialog, setObDialog] = useState(false)
  const [obForm, setObForm] = useState<Partial<OpeningBalanceInput>>({ balanceType: "Liability", amount: 0, effectiveDate: new Date().toISOString().slice(0, 10) })

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard")
  }, [activeFarmType, router])

  const load = useCallback(async () => {
    if (!farmId) return
    setLoading(true)
    try {
      const [s, a, r, p] = await Promise.all([
        getCompanyTaxSettings(farmId),
        getTaxAuthorities(farmId),
        getTaxRegistrations(farmId),
        getTaxProfiles(farmId),
      ])
      setSettings(s)
      setAuthorities(a)
      setRegistrations(r)
      setProfiles(p)
    } catch { /* ignore */ }
    setLoading(false)
  }, [farmId])

  useEffect(() => { load() }, [load])

  // ================================================================
  // Company Tax Settings
  // ================================================================
  const [settingsForm, setSettingsForm] = useState<CompanyTaxSettingsInput>({
    taxEnabled: false, taxRegime: "None", taxRegistered: false,
    defaultSalesTaxProfileId: null, defaultPurchaseTaxProfileId: null, defaultExpenseTaxProfileId: null,
    defaultPricingMethod: "TaxExclusive", defaultRecoverability: "FullyRecoverable", defaultRecoveryPercent: 100,
    taxReportingBasis: "Invoice", reportingFrequency: "Monthly",
    filingDeadlineDays: 30, paymentDeadlineDays: 30,
    taxRoundingRule: "HalfUp", taxRoundingLevel: "PerLine", notes: null,
  })

  useEffect(() => {
    if (!settings) return
    setSettingsForm({
      taxEnabled: settings.taxEnabled,
      taxRegime: settings.taxRegime,
      taxRegistered: settings.taxRegistered,
      defaultSalesTaxProfileId: settings.defaultSalesTaxProfileId,
      defaultPurchaseTaxProfileId: settings.defaultPurchaseTaxProfileId,
      defaultExpenseTaxProfileId: settings.defaultExpenseTaxProfileId,
      defaultPricingMethod: settings.defaultPricingMethod,
      defaultRecoverability: settings.defaultRecoverability,
      defaultRecoveryPercent: settings.defaultRecoveryPercent,
      taxReportingBasis: settings.taxReportingBasis,
      reportingFrequency: settings.reportingFrequency,
      filingDeadlineDays: settings.filingDeadlineDays,
      paymentDeadlineDays: settings.paymentDeadlineDays,
      taxRoundingRule: settings.taxRoundingRule,
      taxRoundingLevel: settings.taxRoundingLevel,
      notes: settings.notes,
    })
  }, [settings])

  const handleSaveSettings = async () => {
    setSaving(true)
    try {
      const updated = await saveCompanyTaxSettings(farmId, settingsForm)
      setSettings(updated)
      toast({ title: "Tax settings saved" })
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" })
    }
    setSaving(false)
  }

  // ================================================================
  // Tax Authorities
  // ================================================================
  const handleSaveAuth = async () => {
    setSaving(true)
    try {
      await upsertTaxAuthority(farmId, editAuth)
      toast({ title: editAuth.genericTaxAuthorityId ? "Authority updated" : "Authority created" })
      setAuthDialog(false)
      load()
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" })
    }
    setSaving(false)
  }

  // ================================================================
  // Tax Registrations
  // ================================================================
  const handleSaveReg = async () => {
    setSaving(true)
    try {
      await upsertTaxRegistration(farmId, editReg)
      toast({ title: editReg.genericTaxRegistrationId ? "Registration updated" : "Registration created" })
      setRegDialog(false)
      load()
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" })
    }
    setSaving(false)
  }

  // ================================================================
  // Tax Profiles
  // ================================================================
  const handleSaveProfile = async () => {
    setSaving(true)
    try {
      await upsertTaxProfile(farmId, { ...editProfile, components: editComponents })
      toast({ title: editProfile.genericTaxProfileId ? "Profile updated" : "Profile created" })
      setProfileDialog(false)
      load()
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" })
    }
    setSaving(false)
  }

  const handleDeleteProfile = async (id: number) => {
    try {
      await deleteTaxProfile(farmId, id)
      toast({ title: "Profile deleted" })
      load()
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" })
    }
  }

  const addComponent = () => {
    setEditComponents(c => [...c, { componentName: "", taxRate: 0, calculationOrder: c.length + 1, calculationBasis: "Independent", isActive: true }])
  }

  const updateComponent = (idx: number, field: string, value: any) => {
    setEditComponents(c => c.map((comp, i) => i === idx ? { ...comp, [field]: value } : comp))
  }

  const removeComponent = (idx: number) => {
    setEditComponents(c => c.filter((_, i) => i !== idx))
  }

  const salesProfiles = useMemo(() => profiles.filter(p => p.salesApplicable && p.isActive), [profiles])
  const purchaseProfiles = useMemo(() => profiles.filter(p => p.purchaseApplicable && p.isActive), [profiles])
  const expenseProfiles = useMemo(() => profiles.filter(p => p.expenseApplicable && p.isActive), [profiles])

  if (perms.isLoading || loading) return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-6"><p className="text-slate-500">Loading...</p></main>
      </div>
    </div>
  )

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <Calculator className="h-6 w-6 text-emerald-600" /> Tax Settings
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                Configure how your company calculates, classifies and manages taxes.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => router.push("/generic-tax-management")}>
              Tax Management <ChevronRight className="h-4 w-4 ml-1" />
            </Button>
          </div>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="grid w-full max-w-3xl grid-cols-5">
              <TabsTrigger value="settings"><Settings className="h-4 w-4 mr-1" /> Company</TabsTrigger>
              <TabsTrigger value="authorities"><Building2 className="h-4 w-4 mr-1" /> Authorities</TabsTrigger>
              <TabsTrigger value="registrations"><FileText className="h-4 w-4 mr-1" /> Registrations</TabsTrigger>
              <TabsTrigger value="profiles"><Calculator className="h-4 w-4 mr-1" /> Profiles</TabsTrigger>
              <TabsTrigger value="reconciliation" onClick={() => {
                if (openingBalances.length === 0) getOpeningBalances(farmId).then(setOpeningBalances).catch(() => {})
                if (historicalScan.length === 0) scanHistoricalTax(farmId).then(setHistoricalScan).catch(() => {})
              }}>Reconciliation</TabsTrigger>
            </TabsList>

            {/* ============ COMPANY TAX SETTINGS ============ */}
            <TabsContent value="settings">
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                <Card className="xl:col-span-2">
                  <CardHeader><CardTitle>Company Tax Configuration</CardTitle></CardHeader>
                  <CardContent className="space-y-6">
                    <div className="flex items-center gap-4">
                      <Switch checked={settingsForm.taxEnabled} onCheckedChange={v => setSettingsForm(f => ({ ...f, taxEnabled: v }))} disabled={!canEdit} />
                      <div>
                        <Label className="font-medium">Enable Automated Tax Calculations</Label>
                        <p className="text-xs text-slate-500">When enabled, taxes are automatically calculated on sales, purchases, and expenses.</p>
                      </div>
                    </div>

                    {settingsForm.taxEnabled && (
                      <>
                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <Label>Tax Regime</Label>
                            <Select value={settingsForm.taxRegime} onValueChange={v => setSettingsForm(f => ({ ...f, taxRegime: v }))} disabled={!canEdit}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>{TAX_REGIMES.map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div className="flex items-center gap-4 pt-6">
                            <Switch checked={settingsForm.taxRegistered} onCheckedChange={v => setSettingsForm(f => ({ ...f, taxRegistered: v }))} disabled={!canEdit} />
                            <Label>Business is tax-registered</Label>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <Label>Default Pricing Method</Label>
                            <Select value={settingsForm.defaultPricingMethod} onValueChange={v => setSettingsForm(f => ({ ...f, defaultPricingMethod: v }))} disabled={!canEdit}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="TaxExclusive">Tax-Exclusive (add tax to price)</SelectItem>
                                <SelectItem value="TaxInclusive">Tax-Inclusive (tax included in price)</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div>
                            <Label>Tax Reporting Basis</Label>
                            <Select value={settingsForm.taxReportingBasis} onValueChange={v => setSettingsForm(f => ({ ...f, taxReportingBasis: v }))} disabled={!canEdit}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Invoice">Invoice / Accrual Basis</SelectItem>
                                <SelectItem value="Cash">Cash Basis</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-4">
                          <div>
                            <Label>Default Sales Tax Profile</Label>
                            <Select value={settingsForm.defaultSalesTaxProfileId ? String(settingsForm.defaultSalesTaxProfileId) : "__none__"} onValueChange={v => setSettingsForm(f => ({ ...f, defaultSalesTaxProfileId: v === "__none__" ? null : Number(v) }))} disabled={!canEdit}>
                              <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none__">None</SelectItem>
                                {salesProfiles.map(p => <SelectItem key={p.genericTaxProfileId} value={String(p.genericTaxProfileId)}>{p.profileName}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </div>
                          <div>
                            <Label>Default Purchase Tax Profile</Label>
                            <Select value={settingsForm.defaultPurchaseTaxProfileId ? String(settingsForm.defaultPurchaseTaxProfileId) : "__none__"} onValueChange={v => setSettingsForm(f => ({ ...f, defaultPurchaseTaxProfileId: v === "__none__" ? null : Number(v) }))} disabled={!canEdit}>
                              <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none__">None</SelectItem>
                                {purchaseProfiles.map(p => <SelectItem key={p.genericTaxProfileId} value={String(p.genericTaxProfileId)}>{p.profileName}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </div>
                          <div>
                            <Label>Default Expense Tax Profile</Label>
                            <Select value={settingsForm.defaultExpenseTaxProfileId ? String(settingsForm.defaultExpenseTaxProfileId) : "__none__"} onValueChange={v => setSettingsForm(f => ({ ...f, defaultExpenseTaxProfileId: v === "__none__" ? null : Number(v) }))} disabled={!canEdit}>
                              <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none__">None</SelectItem>
                                {expenseProfiles.map(p => <SelectItem key={p.genericTaxProfileId} value={String(p.genericTaxProfileId)}>{p.profileName}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <Label>Purchase Tax Recoverability</Label>
                            <Select value={settingsForm.defaultRecoverability} onValueChange={v => setSettingsForm(f => ({ ...f, defaultRecoverability: v }))} disabled={!canEdit}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>{RECOVERABILITY_OPTIONS.map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          {settingsForm.defaultRecoverability === "PartiallyRecoverable" && (
                            <div>
                              <Label>Recovery Percentage</Label>
                              <Input type="number" min="0" max="100" step="0.01" value={settingsForm.defaultRecoveryPercent} onChange={e => setSettingsForm(f => ({ ...f, defaultRecoveryPercent: Number(e.target.value) }))} disabled={!canEdit} />
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-3 gap-4">
                          <div>
                            <Label>Reporting Frequency</Label>
                            <Select value={settingsForm.reportingFrequency} onValueChange={v => setSettingsForm(f => ({ ...f, reportingFrequency: v }))} disabled={!canEdit}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>{REPORTING_FREQUENCIES.map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div>
                            <Label>Filing Deadline (days)</Label>
                            <Input type="number" min="0" value={settingsForm.filingDeadlineDays} onChange={e => setSettingsForm(f => ({ ...f, filingDeadlineDays: Number(e.target.value) }))} disabled={!canEdit} />
                          </div>
                          <div>
                            <Label>Payment Deadline (days)</Label>
                            <Input type="number" min="0" value={settingsForm.paymentDeadlineDays} onChange={e => setSettingsForm(f => ({ ...f, paymentDeadlineDays: Number(e.target.value) }))} disabled={!canEdit} />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <Label>Rounding Rule</Label>
                            <Select value={settingsForm.taxRoundingRule} onValueChange={v => setSettingsForm(f => ({ ...f, taxRoundingRule: v }))} disabled={!canEdit}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>{ROUNDING_RULES.map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div>
                            <Label>Rounding Level</Label>
                            <Select value={settingsForm.taxRoundingLevel} onValueChange={v => setSettingsForm(f => ({ ...f, taxRoundingLevel: v }))} disabled={!canEdit}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="PerLine">Per Line</SelectItem>
                                <SelectItem value="PerComponent">Per Component</SelectItem>
                                <SelectItem value="PerInvoice">Per Invoice</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        <div>
                          <Label>Notes</Label>
                          <Textarea value={settingsForm.notes ?? ""} onChange={e => setSettingsForm(f => ({ ...f, notes: e.target.value || null }))} disabled={!canEdit} rows={2} />
                        </div>
                      </>
                    )}

                    {canEdit && (
                      <Button onClick={handleSaveSettings} disabled={saving}>{saving ? "Saving..." : "Save Tax Settings"}</Button>
                    )}
                  </CardContent>
                </Card>

                {/* Right sidebar — summary + quick info */}
                <div className="space-y-4">
                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-sm">Current Configuration</CardTitle></CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Status</span>
                        <Badge className={settingsForm.taxEnabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}>
                          {settingsForm.taxEnabled ? "Enabled" : "Disabled"}
                        </Badge>
                      </div>
                      {settingsForm.taxEnabled && (
                        <>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Regime</span>
                            <span className="font-medium">{TAX_REGIMES.find(r => r.value === settingsForm.taxRegime)?.label ?? settingsForm.taxRegime}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Pricing</span>
                            <span className="font-medium">{settingsForm.defaultPricingMethod === "TaxInclusive" ? "Tax Included" : "Tax Excluded"}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Registered</span>
                            <span className="font-medium">{settingsForm.taxRegistered ? "Yes" : "No"}</span>
                          </div>
                          <hr />
                          <div className="flex justify-between">
                            <span className="text-slate-500">Sales profile</span>
                            <span className="font-medium text-right">{salesProfiles.find(p => p.genericTaxProfileId === settingsForm.defaultSalesTaxProfileId)?.profileName ?? "None"}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Purchase profile</span>
                            <span className="font-medium text-right">{purchaseProfiles.find(p => p.genericTaxProfileId === settingsForm.defaultPurchaseTaxProfileId)?.profileName ?? "None"}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Expense profile</span>
                            <span className="font-medium text-right">{expenseProfiles.find(p => p.genericTaxProfileId === settingsForm.defaultExpenseTaxProfileId)?.profileName ?? "None"}</span>
                          </div>
                        </>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-sm">Tax Profiles</CardTitle></CardHeader>
                    <CardContent className="space-y-2 text-sm">
                      {profiles.length === 0 ? (
                        <p className="text-slate-400 text-center py-2">No profiles yet</p>
                      ) : profiles.filter(p => p.isActive).map(p => {
                        const totalRate = p.components?.reduce((s, c) => s + (c.isActive ? c.taxRate : 0), 0) ?? 0
                        return (
                          <div key={p.genericTaxProfileId} className="flex justify-between items-center py-1.5 border-b border-slate-100 last:border-0">
                            <div>
                              <p className="font-medium">{p.profileName}</p>
                              <p className="text-xs text-slate-400">{p.taxInclusive ? "Inclusive" : "Exclusive"}</p>
                            </div>
                            <Badge variant="outline" className="text-sm font-semibold">{totalRate}%</Badge>
                          </div>
                        )
                      })}
                      <Button variant="ghost" size="sm" className="w-full text-xs" onClick={() => setTab("profiles")}>
                        Manage profiles
                      </Button>
                    </CardContent>
                  </Card>

                  {settingsForm.taxEnabled && (
                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-sm">How It Works</CardTitle></CardHeader>
                      <CardContent className="text-xs text-slate-500 space-y-2">
                        <p>When you record a sale, purchase, or expense, the system automatically calculates tax using the default profile.</p>
                        <p>You can override the tax on each transaction if needed. Product-level tax configs override the company default.</p>
                        <p>Go to <strong>Tax Management</strong> to view liabilities, make payments, and file returns.</p>
                      </CardContent>
                    </Card>
                  )}
                </div>
              </div>
            </TabsContent>

            {/* ============ TAX AUTHORITIES ============ */}
            <TabsContent value="authorities">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle>Tax Authorities</CardTitle>
                  {canEdit && <Button size="sm" onClick={() => { setEditAuth({ isActive: true }); setAuthDialog(true) }}><Plus className="h-4 w-4 mr-1" /> Add Authority</Button>}
                </CardHeader>
                <CardContent>
                  {authorities.length === 0 ? (
                    <p className="text-sm text-slate-500 text-center py-8">No tax authorities configured yet.</p>
                  ) : (
                    <div className="divide-y">
                      {authorities.map(a => (
                        <div key={a.genericTaxAuthorityId} className="py-3 flex items-center justify-between">
                          <div>
                            <p className="font-medium">{a.authorityName}</p>
                            <p className="text-xs text-slate-500">{[a.country, a.jurisdiction].filter(Boolean).join(" - ") || "No jurisdiction"}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge variant={a.isActive ? "default" : "secondary"}>{a.isActive ? "Active" : "Inactive"}</Badge>
                            {canEdit && <Button variant="ghost" size="sm" onClick={() => { setEditAuth(a); setAuthDialog(true) }}><Pencil className="h-4 w-4" /></Button>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* ============ TAX REGISTRATIONS ============ */}
            <TabsContent value="registrations">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle>Tax Registrations</CardTitle>
                  {canEdit && authorities.length > 0 && <Button size="sm" onClick={() => { setEditReg({ isActive: true, reportingFrequency: "Monthly", genericTaxAuthorityId: authorities[0]?.genericTaxAuthorityId }); setRegDialog(true) }}><Plus className="h-4 w-4 mr-1" /> Add Registration</Button>}
                </CardHeader>
                <CardContent>
                  {authorities.length === 0 ? (
                    <p className="text-sm text-slate-500 text-center py-8">Create a tax authority first before adding registrations.</p>
                  ) : registrations.length === 0 ? (
                    <p className="text-sm text-slate-500 text-center py-8">No tax registrations configured yet.</p>
                  ) : (
                    <div className="divide-y">
                      {registrations.map(r => (
                        <div key={r.genericTaxRegistrationId} className="py-3 flex items-center justify-between">
                          <div>
                            <p className="font-medium">{r.registrationNumber}</p>
                            <p className="text-xs text-slate-500">{r.authorityName} {r.taxTypes ? `(${r.taxTypes})` : ""} - {r.reportingFrequency}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge variant={r.isActive ? "default" : "secondary"}>{r.isActive ? "Active" : "Inactive"}</Badge>
                            {canEdit && <Button variant="ghost" size="sm" onClick={() => { setEditReg(r); setRegDialog(true) }}><Pencil className="h-4 w-4" /></Button>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* ============ TAX PROFILES ============ */}
            <TabsContent value="profiles">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle>Tax Profiles</CardTitle>
                  {canEdit && <Button size="sm" onClick={() => {
                    setEditProfile({ profileType: "Standard", taxInclusive: false, salesApplicable: true, purchaseApplicable: true, expenseApplicable: true, defaultRecoverability: "FullyRecoverable", defaultRecoveryPercent: 100, isActive: true })
                    setEditComponents([{ componentName: "Tax", taxRate: 0, calculationOrder: 1, calculationBasis: "Independent", isActive: true }])
                    setProfileDialog(true)
                  }}><Plus className="h-4 w-4 mr-1" /> Add Profile</Button>}
                </CardHeader>
                <CardContent>
                  {profiles.length === 0 ? (
                    <p className="text-sm text-slate-500 text-center py-8">No tax profiles configured yet. Create profiles to assign tax rates to products and services.</p>
                  ) : (
                    <div className="divide-y">
                      {profiles.map(p => {
                        const totalRate = p.components.filter(c => c.isActive && c.calculationBasis === "Independent").reduce((s, c) => s + c.taxRate, 0)
                        return (
                          <div key={p.genericTaxProfileId} className="py-3 flex items-center justify-between">
                            <div>
                              <p className="font-medium">{p.profileName}</p>
                              <p className="text-xs text-slate-500">
                                {p.profileType} - {totalRate}% {p.taxInclusive ? "(inclusive)" : "(exclusive)"}
                                {p.components.length > 1 ? ` - ${p.components.length} components` : ""}
                                {p.authorityName ? ` - ${p.authorityName}` : ""}
                              </p>
                              <div className="flex gap-1 mt-1">
                                {p.salesApplicable && <Badge variant="outline" className="text-xs">Sales</Badge>}
                                {p.purchaseApplicable && <Badge variant="outline" className="text-xs">Purchase</Badge>}
                                {p.expenseApplicable && <Badge variant="outline" className="text-xs">Expense</Badge>}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <Badge variant={p.isActive ? "default" : "secondary"}>{p.isActive ? "Active" : "Inactive"}</Badge>
                              {canEdit && (
                                <>
                                  <Button variant="ghost" size="sm" onClick={() => { setEditProfile(p); setEditComponents(p.components); setProfileDialog(true) }}><Pencil className="h-4 w-4" /></Button>
                                  <Button variant="ghost" size="sm" onClick={() => handleDeleteProfile(p.genericTaxProfileId)}><Trash2 className="h-4 w-4 text-red-500" /></Button>
                                </>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* ============ RECONCILIATION TAB ============ */}
            <TabsContent value="reconciliation">
              <div className="space-y-6">
                {/* Opening Balances */}
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle>Opening Tax Balances</CardTitle>
                    {canEdit && <Button size="sm" onClick={() => { setObForm({ balanceType: "Liability", amount: 0, effectiveDate: new Date().toISOString().slice(0, 10) }); setObDialog(true) }}><Plus className="h-4 w-4 mr-1" /> Add Opening Balance</Button>}
                  </CardHeader>
                  <CardContent>
                    {openingBalances.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-4">No opening balances. Add one if the company has pre-existing tax liabilities or credits.</p>
                    ) : (
                      <div className="divide-y">
                        {openingBalances.map((ob: any, i: number) => (
                          <div key={i} className="py-3 flex items-center justify-between">
                            <div>
                              <p className="font-medium">{ob.balance_type}: {ob.amount}</p>
                              <p className="text-xs text-slate-500">Effective: {ob.effective_date} {ob.authority_name ? `— ${ob.authority_name}` : ""} {ob.description ? `— ${ob.description}` : ""}</p>
                            </div>
                            <Badge variant={ob.balance_type === "Liability" ? "destructive" : "default"}>{ob.balance_type}</Badge>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Historical Tax Scan */}
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle>Historical Tax Records</CardTitle>
                    <Button variant="outline" size="sm" onClick={() => scanHistoricalTax(farmId).then(setHistoricalScan).catch(() => {})}>Scan Transactions</Button>
                  </CardHeader>
                  <CardContent>
                    {historicalScan.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-4">No unclassified historical tax records found. All existing transactions have been processed.</p>
                    ) : (
                      <div className="divide-y">
                        {historicalScan.map((h: any, i: number) => (
                          <div key={i} className="py-3 flex items-center justify-between">
                            <div>
                              <p className="font-medium">{h.source_type} #{h.source_id} — {h.description}</p>
                              <p className="text-xs text-slate-500">Date: {h.transaction_date} | Tax: {h.tax_amount} | Status: {h.classification}</p>
                            </div>
                            <div className="flex gap-2">
                              {h.source_type === "Purchase" && (
                                <>
                                  <Button size="sm" variant="outline" onClick={async () => {
                                    try {
                                      await classifyHistoricalTax(farmId, { sourceType: h.source_type, sourceId: h.source_id, recoverability: "FullyRecoverable", recoveryPercent: 100 })
                                      toast({ title: "Classified as fully recoverable" })
                                      setHistoricalScan(await scanHistoricalTax(farmId))
                                    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
                                  }}>Recoverable</Button>
                                  <Button size="sm" variant="outline" onClick={async () => {
                                    try {
                                      await classifyHistoricalTax(farmId, { sourceType: h.source_type, sourceId: h.source_id, recoverability: "NonRecoverable", recoveryPercent: 0 })
                                      toast({ title: "Classified as non-recoverable" })
                                      setHistoricalScan(await scanHistoricalTax(farmId))
                                    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
                                  }}>Non-Recoverable</Button>
                                </>
                              )}
                              {h.source_type === "Sale" && (
                                <Button size="sm" onClick={async () => {
                                  try {
                                    await classifyHistoricalTax(farmId, { sourceType: h.source_type, sourceId: h.source_id, recoverability: "NotApplicable", recoveryPercent: 0 })
                                    toast({ title: "Output tax classified" })
                                    setHistoricalScan(await scanHistoricalTax(farmId))
                                  } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
                                }}>Classify as Output Tax</Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            </TabsContent>
          </Tabs>

          {/* ============ OPENING BALANCE DIALOG ============ */}
          <Dialog open={obDialog} onOpenChange={setObDialog}>
            <DialogContent>
              <DialogHeader><DialogTitle>Add Opening Tax Balance</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Type *</Label>
                    <Select value={obForm.balanceType ?? "Liability"} onValueChange={v => setObForm(f => ({ ...f, balanceType: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Liability">Tax Liability (owed to government)</SelectItem>
                        <SelectItem value="Credit">Tax Credit (recoverable from government)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div><Label>Amount *</Label><Input type="number" step="0.01" min="0" value={obForm.amount ?? ""} onChange={e => setObForm(f => ({ ...f, amount: Number(e.target.value) }))} /></div>
                </div>
                <div><Label>Effective Date *</Label><Input type="date" value={obForm.effectiveDate ?? ""} onChange={e => setObForm(f => ({ ...f, effectiveDate: e.target.value }))} /></div>
                <div><Label>Description</Label><Input value={obForm.description ?? ""} onChange={e => setObForm(f => ({ ...f, description: e.target.value }))} placeholder="e.g. Opening VAT liability from previous system" /></div>
                <div><Label>Reconciliation Notes</Label><Textarea value={obForm.reconciliationNotes ?? ""} onChange={e => setObForm(f => ({ ...f, reconciliationNotes: e.target.value }))} rows={2} /></div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setObDialog(false)}>Cancel</Button>
                <Button disabled={saving || !obForm.amount || obForm.amount <= 0} onClick={async () => {
                  setSaving(true)
                  try {
                    await upsertOpeningBalance(farmId, { balanceType: obForm.balanceType!, amount: obForm.amount!, effectiveDate: obForm.effectiveDate!, description: obForm.description, reconciliationNotes: obForm.reconciliationNotes })
                    toast({ title: "Opening balance saved" })
                    setObDialog(false)
                    setOpeningBalances(await getOpeningBalances(farmId))
                  } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
                  setSaving(false)
                }}>{saving ? "Saving..." : "Save"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ============ AUTHORITY DIALOG ============ */}
          <Dialog open={authDialog} onOpenChange={setAuthDialog}>
            <DialogContent>
              <DialogHeader><DialogTitle>{editAuth.genericTaxAuthorityId ? "Edit" : "Add"} Tax Authority</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div><Label>Authority Name *</Label><Input value={editAuth.authorityName ?? ""} onChange={e => setEditAuth(a => ({ ...a, authorityName: e.target.value }))} placeholder="e.g. Ghana Revenue Authority" /></div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Country</Label><Input value={editAuth.country ?? ""} onChange={e => setEditAuth(a => ({ ...a, country: e.target.value }))} placeholder="e.g. Ghana" /></div>
                  <div><Label>Jurisdiction</Label><Input value={editAuth.jurisdiction ?? ""} onChange={e => setEditAuth(a => ({ ...a, jurisdiction: e.target.value }))} /></div>
                </div>
                <div><Label>Contact Info</Label><Input value={editAuth.contactInfo ?? ""} onChange={e => setEditAuth(a => ({ ...a, contactInfo: e.target.value }))} /></div>
                <div className="flex items-center gap-2">
                  <Switch checked={editAuth.isActive ?? true} onCheckedChange={v => setEditAuth(a => ({ ...a, isActive: v }))} />
                  <Label>Active</Label>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setAuthDialog(false)}>Cancel</Button>
                <Button onClick={handleSaveAuth} disabled={saving || !editAuth.authorityName}>{saving ? "Saving..." : "Save"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ============ REGISTRATION DIALOG ============ */}
          <Dialog open={regDialog} onOpenChange={setRegDialog}>
            <DialogContent>
              <DialogHeader><DialogTitle>{editReg.genericTaxRegistrationId ? "Edit" : "Add"} Tax Registration</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div>
                  <Label>Tax Authority *</Label>
                  <Select value={String(editReg.genericTaxAuthorityId ?? "")} onValueChange={v => setEditReg(r => ({ ...r, genericTaxAuthorityId: Number(v) }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{authorities.map(a => <SelectItem key={a.genericTaxAuthorityId} value={String(a.genericTaxAuthorityId)}>{a.authorityName}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div><Label>Registration Number *</Label><Input value={editReg.registrationNumber ?? ""} onChange={e => setEditReg(r => ({ ...r, registrationNumber: e.target.value }))} placeholder="e.g. TIN-123456789" /></div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Tax Types</Label><Input value={editReg.taxTypes ?? ""} onChange={e => setEditReg(r => ({ ...r, taxTypes: e.target.value }))} placeholder="e.g. VAT,NHIL,GETFund" /></div>
                  <div>
                    <Label>Reporting Frequency</Label>
                    <Select value={editReg.reportingFrequency ?? "Monthly"} onValueChange={v => setEditReg(r => ({ ...r, reportingFrequency: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{REPORTING_FREQUENCIES.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>
                <div><Label>Notes</Label><Textarea value={editReg.notes ?? ""} onChange={e => setEditReg(r => ({ ...r, notes: e.target.value }))} rows={2} /></div>
                <div className="flex items-center gap-2">
                  <Switch checked={editReg.isActive ?? true} onCheckedChange={v => setEditReg(r => ({ ...r, isActive: v }))} />
                  <Label>Active</Label>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setRegDialog(false)}>Cancel</Button>
                <Button onClick={handleSaveReg} disabled={saving || !editReg.registrationNumber}>{saving ? "Saving..." : "Save"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ============ PROFILE DIALOG ============ */}
          <Dialog open={profileDialog} onOpenChange={setProfileDialog}>
            <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
              <DialogHeader><DialogTitle>{editProfile.genericTaxProfileId ? "Edit" : "Create"} Tax Profile</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Profile Name *</Label><Input value={editProfile.profileName ?? ""} onChange={e => setEditProfile(p => ({ ...p, profileName: e.target.value }))} placeholder="e.g. Standard VAT 15%" /></div>
                  <div>
                    <Label>Profile Type</Label>
                    <Select value={editProfile.profileType ?? "Standard"} onValueChange={v => setEditProfile(p => ({ ...p, profileType: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Standard">Standard</SelectItem>
                        <SelectItem value="ZeroRated">Zero-Rated</SelectItem>
                        <SelectItem value="Exempt">Exempt</SelectItem>
                        <SelectItem value="OutsideScope">Outside Scope</SelectItem>
                        <SelectItem value="Manual">Manual</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="flex items-center gap-6">
                  <div className="flex items-center gap-2">
                    <Switch checked={editProfile.taxInclusive ?? false} onCheckedChange={v => setEditProfile(p => ({ ...p, taxInclusive: v }))} />
                    <Label>Tax-Inclusive Pricing</Label>
                  </div>
                  <div className="flex items-center gap-2"><Switch checked={editProfile.salesApplicable ?? true} onCheckedChange={v => setEditProfile(p => ({ ...p, salesApplicable: v }))} /><Label>Sales</Label></div>
                  <div className="flex items-center gap-2"><Switch checked={editProfile.purchaseApplicable ?? true} onCheckedChange={v => setEditProfile(p => ({ ...p, purchaseApplicable: v }))} /><Label>Purchase</Label></div>
                  <div className="flex items-center gap-2"><Switch checked={editProfile.expenseApplicable ?? true} onCheckedChange={v => setEditProfile(p => ({ ...p, expenseApplicable: v }))} /><Label>Expense</Label></div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Default Recoverability</Label>
                    <Select value={editProfile.defaultRecoverability ?? "FullyRecoverable"} onValueChange={v => setEditProfile(p => ({ ...p, defaultRecoverability: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{RECOVERABILITY_OPTIONS.map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  {editProfile.defaultRecoverability === "PartiallyRecoverable" && (
                    <div><Label>Recovery %</Label><Input type="number" min="0" max="100" step="0.01" value={editProfile.defaultRecoveryPercent ?? 100} onChange={e => setEditProfile(p => ({ ...p, defaultRecoveryPercent: Number(e.target.value) }))} /></div>
                  )}
                </div>

                {authorities.length > 0 && (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label>Tax Authority</Label>
                      <Select value={String(editProfile.genericTaxAuthorityId ?? "")} onValueChange={v => setEditProfile(p => ({ ...p, genericTaxAuthorityId: v ? Number(v) : null }))}>
                        <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">None</SelectItem>
                          {authorities.map(a => <SelectItem key={a.genericTaxAuthorityId} value={String(a.genericTaxAuthorityId)}>{a.authorityName}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label>Tax Registration</Label>
                      <Select value={String(editProfile.genericTaxRegistrationId ?? "")} onValueChange={v => setEditProfile(p => ({ ...p, genericTaxRegistrationId: v ? Number(v) : null }))}>
                        <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">None</SelectItem>
                          {registrations.filter(r => !editProfile.genericTaxAuthorityId || r.genericTaxAuthorityId === editProfile.genericTaxAuthorityId).map(r => <SelectItem key={r.genericTaxRegistrationId} value={String(r.genericTaxRegistrationId)}>{r.registrationNumber}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}

                {/* Tax Components */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <Label className="font-medium">Tax Components</Label>
                    <Button variant="outline" size="sm" onClick={addComponent}><Plus className="h-3 w-3 mr-1" /> Add</Button>
                  </div>
                  {editComponents.map((comp, idx) => (
                    <div key={idx} className="flex items-center gap-2 mb-2">
                      <Input className="flex-1" placeholder="Component name" value={comp.componentName} onChange={e => updateComponent(idx, "componentName", e.target.value)} />
                      <Input className="w-24" type="number" step="0.01" placeholder="Rate %" value={comp.taxRate} onChange={e => updateComponent(idx, "taxRate", Number(e.target.value))} />
                      <Select value={comp.calculationBasis} onValueChange={v => updateComponent(idx, "calculationBasis", v)}>
                        <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Independent">Independent</SelectItem>
                          <SelectItem value="Compounded">Compounded</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button variant="ghost" size="sm" onClick={() => removeComponent(idx)}><Trash2 className="h-4 w-4 text-red-500" /></Button>
                    </div>
                  ))}
                </div>

                <div><Label>Notes</Label><Textarea value={editProfile.notes ?? ""} onChange={e => setEditProfile(p => ({ ...p, notes: e.target.value }))} rows={2} /></div>
                <div className="flex items-center gap-2">
                  <Switch checked={editProfile.isActive ?? true} onCheckedChange={v => setEditProfile(p => ({ ...p, isActive: v }))} />
                  <Label>Active</Label>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setProfileDialog(false)}>Cancel</Button>
                <Button onClick={handleSaveProfile} disabled={saving || !editProfile.profileName || editComponents.length === 0}>{saving ? "Saving..." : "Save Profile"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}
