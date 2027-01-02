"use client"

// Setup → Business Features
//
// The page where an authorized user manages which features their Generic
// company has active. Replaces the module-toggle section that was previously
// buried in /generic-settings — this page is purpose-built for the task and
// includes recommended indicators, grouped features, dependency checks,
// and a "Restore Recommended Features" action.
//
// Turning a feature off hides its menus and blocks new writes. It never
// deletes data — re-enabling restores access to all historical records.

import { useEffect, useState, useCallback, useRef } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog"
import {
  Loader2, Settings2, RotateCcw, Check, Info, ShieldCheck, ArrowLeft, ArrowRightLeft, Search,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getModuleSettings, saveModuleSettings, getBusinessTemplate, applyBusinessTemplate,
  type GenericModuleSettings,
} from "@/lib/api/generic-subscriptions"
import { invalidateGenericModules } from "@/hooks/use-generic-modules"
import { businessTypeForIndustry, GENERIC_BUSINESS_TYPES, type BusinessType } from "@/lib/companies/business-types"
import {
  getRecommendedModules, groupedFeatures, CORE_FEATURES,
  type ModuleKey, type FeatureKey, type RecommendedModules, PROJECTS_OFF_WARNING, PARTNERSHIPS_OFF_WARNING,
} from "@/lib/generic/recommended-modules"
import type { BusinessTemplate, IndustryTemplate } from "@/lib/generic/template-labels"
import { EmployeeManagementCard } from "@/components/generic/work/employee-management-card"

// ---------------------------------------------------------------------------
// Feature dependency rules
// ---------------------------------------------------------------------------
// If feature A depends on feature B, disabling B while A is on should warn.
const DEPENDENCIES: { feature: ModuleKey; requires: ModuleKey; reason: string }[] = [
  { feature: "enableInventory",        requires: "enableProducts",   reason: "Inventory tracks stock for your products." },
  { feature: "enableStockAdjustments", requires: "enableInventory",  reason: "Stock adjustments correct inventory counts." },
  { feature: "enableInternalUse",      requires: "enableInventory",  reason: "Internal use consumes inventory stock." },
]

function getDependencyWarning(
  key: ModuleKey,
  disabling: boolean,
  modules: GenericModuleSettings,
): string | null {
  if (!disabling) return null
  for (const dep of DEPENDENCIES) {
    if (dep.requires === key && modules[dep.feature]) {
      return `${dep.reason} Disabling this will also hide dependent features.`
    }
  }
  return null
}

/** Features that depend on the one being disabled. */
function getDependents(key: ModuleKey, modules: GenericModuleSettings): ModuleKey[] {
  const result: ModuleKey[] = []
  const queue = [key]
  while (queue.length > 0) {
    const current = queue.shift()!
    for (const dep of DEPENDENCIES) {
      if (dep.requires === current && modules[dep.feature] && !result.includes(dep.feature)) {
        result.push(dep.feature)
        queue.push(dep.feature)
      }
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function GenericBusinessFeaturesPage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const logout = useLogout()
  const { toast } = useToast()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [modules, setModules] = useState<GenericModuleSettings | null>(null)
  const [recommended, setRecommended] = useState<RecommendedModules | null>(null)
  const [industryLabel, setIndustryLabel] = useState<string | null>(null)
  const [currentTemplate, setCurrentTemplate] = useState<{ business?: string | null; industry?: string | null }>({})

  // Restore dialog
  const [showRestore, setShowRestore] = useState(false)
  const [restoring, setRestoring] = useState(false)

  // Switch business type dialog
  const [showSwitch, setShowSwitch] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [switchSearch, setSwitchSearch] = useState("")
  const [selectedType, setSelectedType] = useState<BusinessType | null>(null)

  // Ref to track save-in-progress to avoid race conditions
  const saveRef = useRef(0)

  useEffect(() => {
    if (!activeFarmType) return
    if (activeFarmType !== "Generic") {
      router.replace("/dashboard")
      return
    }
    let cancelled = false
    ;(async () => {
      const [m, t] = await Promise.allSettled([
        getModuleSettings(),
        getBusinessTemplate(),
      ])
      if (cancelled) return
      if (m.status === "fulfilled") setModules(m.value)
      else toast({ title: "Could not load feature settings", description: String(m.reason?.message ?? m.reason), variant: "destructive" })

      if (t.status === "fulfilled") {
        const rec = getRecommendedModules(t.value?.genericBusinessTemplate)
        setRecommended(rec)
        const bt = businessTypeForIndustry(t.value?.genericIndustryTemplate)
        setIndustryLabel(bt?.label ?? t.value?.genericIndustryTemplate ?? null)
        setCurrentTemplate({ business: t.value?.genericBusinessTemplate, industry: t.value?.genericIndustryTemplate })
      }
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [activeFarmType, router, toast])

  // Auto-save: persists module settings immediately after toggle
  const autoSave = useCallback(async (updated: GenericModuleSettings) => {
    const id = ++saveRef.current
    setSaving(true)
    try {
      const { farmId, ...rest } = updated
      const saved = await saveModuleSettings(rest)
      // Only apply if this is still the latest save
      if (saveRef.current === id) {
        if (saved) setModules(saved)
        invalidateGenericModules(activeFarmId ?? undefined)
        toast({ title: "Saved" })
      }
    } catch (e: any) {
      if (saveRef.current === id) {
        toast({ title: "Could not save", description: e?.message ?? String(e), variant: "destructive" })
      }
    } finally {
      if (saveRef.current === id) setSaving(false)
    }
  }, [activeFarmId, toast])

  const toggle = (key: FeatureKey) => {
    if (!modules || saving) return
    const newValue = !modules[key]
    // Core features cannot be turned off
    if (!newValue && CORE_FEATURES.has(key)) return
    // 482: switching Projects off keeps everything but stops new assignment. Say so first.
    if (key === "enableProjects" && !newValue && !window.confirm(`Turn off Projects & Contracts?

${PROJECTS_OFF_WARNING}`)) return
    // 545: Partnership & Capital keeps all history; open work must be finished first (checked on save).
    if (key === "enablePartnerships" && !newValue && !window.confirm(`Turn off Partnership & Capital Management?

${PARTNERSHIPS_OFF_WARNING}`)) return
    let updated = { ...modules, [key]: newValue }

    // If disabling, also disable dependents
    if (!newValue) {
      const deps = key === "enableProjects" || key === "enablePartnerships" ? [] : getDependents(key as ModuleKey, modules)
      for (const dep of deps) {
        updated = { ...updated, [dep]: false }
      }
    }

    setModules(updated)
    autoSave(updated)
  }

  // Restore recommended
  const restoreChanges = (): { toEnable: ModuleKey[]; toDisable: ModuleKey[] } => {
    if (!modules || !recommended) return { toEnable: [], toDisable: [] }
    const toEnable: ModuleKey[] = []
    const toDisable: ModuleKey[] = []
    for (const key of Object.keys(recommended) as ModuleKey[]) {
      if (recommended[key] && !modules[key]) toEnable.push(key)
      if (!recommended[key] && modules[key]) toDisable.push(key)
    }
    return { toEnable, toDisable }
  }

  const doRestore = async () => {
    if (!modules || !recommended) return
    setRestoring(true)
    try {
      const restored: GenericModuleSettings = { ...modules }
      for (const key of Object.keys(recommended) as ModuleKey[]) {
        ;(restored as any)[key] = recommended[key]
      }
      const { farmId, ...rest } = restored
      const saved = await saveModuleSettings(rest)
      if (saved) setModules(saved)
      invalidateGenericModules(activeFarmId ?? undefined)
      setShowRestore(false)
      toast({ title: "Recommended features restored", description: "Your menus now match the recommended configuration." })
    } catch (e: any) {
      toast({ title: "Could not restore", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setRestoring(false)
    }
  }

  // Switch business type
  const doSwitch = async () => {
    if (!selectedType || !selectedType.businessTemplate || !selectedType.industryTemplate) return
    setSwitching(true)
    try {
      const saved = await applyBusinessTemplate({
        businessTemplate: selectedType.businessTemplate as BusinessTemplate,
        industryTemplate: selectedType.industryTemplate as IndustryTemplate,
      })
      if (saved) setModules(saved)
      // Update recommended and labels
      const rec = getRecommendedModules(selectedType.businessTemplate)
      setRecommended(rec)
      setIndustryLabel(selectedType.label)
      setCurrentTemplate({ business: selectedType.businessTemplate, industry: selectedType.industryTemplate })
      invalidateGenericModules(activeFarmId ?? undefined)
      setShowSwitch(false)
      setSelectedType(null)
      setSwitchSearch("")
      toast({ title: "Business type switched", description: `Your business is now set up as "${selectedType.label}".` })
    } catch (e: any) {
      toast({ title: "Could not switch", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setSwitching(false)
    }
  }

  const groups = groupedFeatures()
  const { toEnable, toDisable } = restoreChanges()
  const hasChangesToRestore = toEnable.length > 0 || toDisable.length > 0

  // Feature label from the catalog
  const featureLabel = (key: FeatureKey) => {
    for (const g of groups) {
      for (const f of g.features) {
        if (f.key === key) return f.label
      }
    }
    return key
  }

  // Filter business types for switch dialog
  const filteredTypes = switchSearch.trim()
    ? GENERIC_BUSINESS_TYPES.filter((t) => {
        const q = switchSearch.toLowerCase()
        return t.label.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.searchAliases?.some((a) => a.toLowerCase().includes(q))
      })
    : GENERIC_BUSINESS_TYPES

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="space-y-4">
            <button type="button" onClick={() => router.back()} className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700">
              <ArrowLeft className="h-3 w-3 mr-1" /> Back
            </button>
            {/* Page header */}
            <div className="flex items-end justify-between flex-wrap gap-2">
              <div>
                <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                  <Settings2 className="h-6 w-6 text-indigo-600" />
                  Business Features
                  {saving && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
                </h1>
                <p className="text-sm text-slate-500 mt-1">
                  Toggle features on or off — changes save automatically.
                </p>
              </div>
              <div className="flex gap-2">
                {recommended && (
                  <Button
                    variant="outline"
                    onClick={() => setShowRestore(true)}
                    disabled={loading || !hasChangesToRestore}
                  >
                    <RotateCcw className="h-4 w-4 mr-1" /> Restore Recommended
                  </Button>
                )}
              </div>
            </div>

            {loading ? (
              <div className="flex items-center gap-2 text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading…
              </div>
            ) : (
              <>
                {/* Template info card with switch button */}
                <Card>
                  <CardContent className="p-4 flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-100 shrink-0">
                      <ShieldCheck className="h-5 w-5 text-indigo-600" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-900">
                        Business Type: {industryLabel ?? "Not set"}
                      </div>
                      <div className="text-xs text-slate-500">
                        {recommended ? "Recommended configuration applied" : "No template — using default features"}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => { setSelectedType(null); setSwitchSearch(""); setShowSwitch(true) }}
                      disabled={saving}
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5 mr-1" /> Switch
                    </Button>
                  </CardContent>
                </Card>

                <EmployeeManagementCard industry={currentTemplate.industry} />

                {/* Feature groups */}
                {!modules ? (
                  <Card>
                    <CardContent className="p-6 text-center text-slate-500">
                      Feature settings could not be loaded.
                    </CardContent>
                  </Card>
                ) : (
                  <div className="space-y-4">
                    {groups.map(({ group, features }) => {
                      const onCount = features.filter((f) => Boolean(modules[f.key])).length
                      return (
                        <Card key={group}>
                          <CardHeader className="pb-3 flex flex-row items-center justify-between space-y-0">
                            <CardTitle className="text-base">{group}</CardTitle>
                            <span className="text-xs text-slate-500">
                              {onCount} of {features.length} enabled
                            </span>
                          </CardHeader>
                          <CardContent>
                            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                              {features.map((f) => {
                                const isEnabled = Boolean(modules[f.key])
                                const isCore = CORE_FEATURES.has(f.key)
                                const isRecommended = f.key === "enableProjects" || f.key === "enablePartnerships" || f.key === "enableTax" || f.key === "enableCropProduction" ? null : (recommended?.[f.key] ?? null)
                                return (
                                  <div
                                    key={f.key}
                                    role={isCore ? undefined : "button"}
                                    tabIndex={isCore ? undefined : 0}
                                    onClick={isCore ? undefined : () => toggle(f.key)}
                                    onKeyDown={isCore ? undefined : (e) => {
                                      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(f.key) }
                                    }}
                                    className={`flex h-full flex-col rounded-lg border p-4 transition-colors ${
                                      isCore
                                        ? "border-indigo-200 bg-indigo-50/40 cursor-default"
                                        : isEnabled
                                          ? "border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50 cursor-pointer"
                                          : "border-slate-200 bg-white hover:bg-slate-50 cursor-pointer"
                                    } ${saving ? "pointer-events-none opacity-70" : ""}`}
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <span className="text-sm font-medium text-slate-900">{f.label}</span>
                                      <Switch
                                        checked={isEnabled}
                                        onCheckedChange={isCore ? undefined : () => toggle(f.key)}
                                        onClick={(e) => e.stopPropagation()}
                                        disabled={saving || isCore}
                                        className="shrink-0"
                                      />
                                    </div>
                                    <p className="mt-1 flex-1 text-xs text-slate-500">{f.description}</p>
                                    <div className="mt-3 flex items-center gap-2">
                                      <span className={`text-xs font-medium ${isEnabled ? "text-emerald-600" : "text-slate-400"}`}>
                                        {isEnabled ? "Enabled" : "Disabled"}
                                      </span>
                                      {isCore && (
                                        <Badge variant="secondary" className="text-xs bg-slate-100 text-slate-600 border-slate-300">
                                          Core — always on
                                        </Badge>
                                      )}
                                      {!isCore && isRecommended === true && (
                                        <Badge variant="secondary" className="text-xs bg-indigo-50 text-indigo-700 border-indigo-200">
                                          Recommended
                                        </Badge>
                                      )}
                                    </div>
                                  </div>
                                )
                              })}
                            </div>
                          </CardContent>
                        </Card>
                      )
                    })}
                    {/* Info note */}
                    <div className="rounded-lg border border-slate-200 bg-white p-4 flex gap-3">
                      <Info className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                      <div className="text-sm text-slate-600">
                        <p className="font-medium">Disabling a feature hides it from menus</p>
                        <p className="mt-1">
                          All your data is preserved. If you re-enable a feature later,
                          everything — transactions, reports, history — will still be there.
                        </p>
                      </div>
                    </div>

                    {/* Bottom actions */}
                    <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2">
                      {recommended && (
                        <Button
                          variant="outline"
                          onClick={() => setShowRestore(true)}
                          disabled={loading || !hasChangesToRestore}
                        >
                          <RotateCcw className="h-4 w-4 mr-1" /> Restore Recommended
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Restore Recommended Features dialog */}
      <Dialog open={showRestore} onOpenChange={setShowRestore}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restore Recommended Features</DialogTitle>
            <DialogDescription>
              This will reset your features to the recommended configuration for{" "}
              <strong>{industryLabel}</strong>. Your data is never deleted.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            {toEnable.length > 0 && (
              <div>
                <p className="text-sm font-medium text-emerald-700 mb-1">Features to enable:</p>
                <ul className="space-y-1">
                  {toEnable.map((key) => (
                    <li key={key} className="text-sm text-slate-600 flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                      {featureLabel(key)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {toDisable.length > 0 && (
              <div>
                <p className="text-sm font-medium text-amber-700 mb-1">Features to disable:</p>
                <ul className="space-y-1">
                  {toDisable.map((key) => (
                    <li key={key} className="text-sm text-slate-600 flex items-center gap-2">
                      <span className="h-3.5 w-3.5 flex items-center justify-center text-amber-500">—</span>
                      {featureLabel(key)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-lg bg-slate-50 p-3">
              <p className="text-xs text-slate-500">
                All existing data, transactions, reports and history will be preserved.
                No records are deleted when features are enabled or disabled.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setShowRestore(false)} disabled={restoring}>
                Cancel
              </Button>
              <Button onClick={doRestore} disabled={restoring}>
                {restoring ? (
                  <><Loader2 className="h-4 w-4 animate-spin mr-1" /> Restoring…</>
                ) : (
                  <><RotateCcw className="h-4 w-4 mr-1" /> Restore Recommended Features</>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Switch Business Type dialog */}
      <Dialog open={showSwitch} onOpenChange={setShowSwitch}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Switch Business Type</DialogTitle>
            <DialogDescription>
              Change your business type to get the right labels, recommended features and starter configuration.
              Your existing data is never deleted.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            {/* Current type */}
            {industryLabel && (
              <div className="rounded-lg bg-slate-50 p-3 text-sm">
                <span className="text-slate-500">Current type:</span>{" "}
                <span className="font-medium text-slate-900">{industryLabel}</span>
              </div>
            )}

            {/* Search */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input
                className="pl-9 bg-white"
                placeholder="Search business types…"
                value={switchSearch}
                onChange={(e) => setSwitchSearch(e.target.value)}
              />
            </div>

            {/* Business type list */}
            <div className="max-h-[320px] overflow-y-auto space-y-1 rounded-lg border p-1">
              {filteredTypes.length === 0 ? (
                <div className="p-4 text-center text-sm text-slate-500">No matching business types found.</div>
              ) : (
                filteredTypes.map((t) => {
                  const isCurrent = t.industryTemplate === currentTemplate.industry
                  const isSelected = selectedType?.id === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedType(isCurrent ? null : t)}
                      disabled={isCurrent}
                      className={`w-full text-left rounded-md px-3 py-2.5 transition-colors ${
                        isSelected
                          ? "bg-indigo-50 border border-indigo-300"
                          : isCurrent
                            ? "bg-emerald-50/50 border border-emerald-200 opacity-70"
                            : "hover:bg-slate-50 border border-transparent"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-slate-900">{t.label}</span>
                        {isCurrent && (
                          <Badge variant="outline" className="text-xs border-emerald-300 bg-emerald-50 text-emerald-700 shrink-0">
                            Current
                          </Badge>
                        )}
                        {isSelected && !isCurrent && (
                          <Check className="h-4 w-4 text-indigo-600 shrink-0" />
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{t.description}</p>
                    </button>
                  )
                })
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setShowSwitch(false)} disabled={switching}>
                Cancel
              </Button>
              <Button onClick={doSwitch} disabled={switching || !selectedType}>
                {switching ? (
                  <><Loader2 className="h-4 w-4 animate-spin mr-1" /> Switching…</>
                ) : (
                  <><ArrowRightLeft className="h-4 w-4 mr-1" /> Switch to {selectedType?.label ?? "…"}</>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
