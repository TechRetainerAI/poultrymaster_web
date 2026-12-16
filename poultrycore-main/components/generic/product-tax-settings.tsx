"use client"

// Product/Service tax settings section for the create/edit form.
// Shows sales and purchase tax overrides independently.
// Uses the existing GenericProductTaxConfigs / GenericServiceTaxConfigs backend.
//
// 677: ALL hooks are declared unconditionally before any return statement.
// Conditional rendering is handled in the JSX, not by early returns.

import { useCallback, useEffect, useState } from "react"
import { Calculator, Loader2 } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAuthStore } from "@/lib/store/auth-store"
import {
  getCompanyTaxSettings, getProductTaxConfig, getTaxProfiles, saveProductTaxConfig, saveServiceTaxConfig,
  type CompanyTaxSettings, type TaxProfile,
} from "@/lib/api/generic-tax"

interface Props {
  itemType: "Product" | "Service"
  itemId: number | null
  showPurchase?: boolean
}

export function ProductTaxSettings({ itemType, itemId, showPurchase = true }: Props) {
  // === ALL HOOKS DECLARED UNCONDITIONALLY ===
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const [settings, setSettings] = useState<CompanyTaxSettings | null>(null)
  const [profiles, setProfiles] = useState<TaxProfile[]>([])
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  const [salesMode, setSalesMode] = useState("CompanyDefault")
  const [salesProfileId, setSalesProfileId] = useState("")
  const [salesCustomRate, setSalesCustomRate] = useState("")
  const [purchaseMode, setPurchaseMode] = useState("CompanyDefault")
  const [purchaseProfileId, setPurchaseProfileId] = useState("")
  const [purchaseCustomRate, setPurchaseCustomRate] = useState("")
  const [recoverability, setRecoverability] = useState("CompanyDefault")
  const [recoveryPct, setRecoveryPct] = useState("")

  // Load settings + config
  useEffect(() => {
    if (!farmId) { setLoaded(true); return }
    let alive = true
    setLoaded(false)
    Promise.all([
      getCompanyTaxSettings(farmId).catch(() => null),
      getTaxProfiles(farmId).catch(() => [] as TaxProfile[]),
      itemId ? getProductTaxConfig(farmId, itemId).catch(() => null) : Promise.resolve(null),
    ]).then(([s, p, c]) => {
      if (!alive) return
      setSettings(s ?? null)
      setProfiles(Array.isArray(p) ? p : [])
      if (c && typeof c === "object" && "salesTaxMode" in c) {
        setSalesMode(c.salesTaxMode ?? "CompanyDefault")
        setSalesProfileId(c.salesTaxProfileId ? String(c.salesTaxProfileId) : "")
        setSalesCustomRate(c.salesCustomRate != null ? String(c.salesCustomRate) : "")
        setPurchaseMode(c.purchaseTaxMode ?? "CompanyDefault")
        setPurchaseProfileId(c.purchaseTaxProfileId ? String(c.purchaseTaxProfileId) : "")
        setPurchaseCustomRate(c.purchaseCustomRate != null ? String(c.purchaseCustomRate) : "")
        setRecoverability(c.recoverabilityMode ?? "CompanyDefault")
        setRecoveryPct(c.recoveryPercent != null ? String(c.recoveryPercent) : "")
      }
      setLoaded(true)
    }).catch(() => { if (alive) setLoaded(true) })
    return () => { alive = false }
  }, [farmId, itemId])

  const save = useCallback(async () => {
    if (!itemId || !farmId) return
    setSaving(true)
    try {
      const data = {
        salesTaxMode: salesMode,
        salesTaxProfileId: salesMode === "Profile" && salesProfileId ? Number(salesProfileId) : null,
        salesCustomRate: salesMode === "CustomRate" && salesCustomRate ? Number(salesCustomRate) : null,
        salesTaxClassification: null,
        purchaseTaxMode: purchaseMode,
        purchaseTaxProfileId: purchaseMode === "Profile" && purchaseProfileId ? Number(purchaseProfileId) : null,
        purchaseCustomRate: purchaseMode === "CustomRate" && purchaseCustomRate ? Number(purchaseCustomRate) : null,
        recoverabilityMode: recoverability,
        recoveryPercent: recoverability === "PartiallyRecoverable" ? Number(recoveryPct) || 0 : null,
      }
      if (itemType === "Product") await saveProductTaxConfig(farmId, { genericProductId: itemId, ...data })
      else await saveServiceTaxConfig(farmId, { genericServiceId: itemId, ...data })
    } catch { /* silent */ }
    setSaving(false)
  }, [farmId, itemId, itemType, salesMode, salesProfileId, salesCustomRate, purchaseMode, purchaseProfileId, purchaseCustomRate, recoverability, recoveryPct])

  // Auto-save when dirty (debounced)
  useEffect(() => {
    if (!itemId || !dirty) return
    const t = setTimeout(() => { save(); setDirty(false) }, 600)
    return () => clearTimeout(t)
  }, [dirty, itemId, save])

  // === ALL HOOKS ARE ABOVE THIS LINE ===

  // Don't render until loaded, or if tax is not enabled
  if (!loaded || !settings?.taxEnabled) return null

  const markDirty = () => setDirty(true)
  const salesProfiles = profiles.filter((p) => p.salesApplicable && p.isActive)
  const purchaseProfiles = profiles.filter((p) => p.purchaseApplicable && p.isActive)
  const defaultSalesProfile = profiles.find((p) => p.genericTaxProfileId === settings?.defaultSalesTaxProfileId)
  const defaultPurchaseProfile = profiles.find((p) => p.genericTaxProfileId === settings?.defaultPurchaseTaxProfileId)
  const defaultSalesRate = defaultSalesProfile?.components?.reduce((s, c) => s + (c.isActive ? c.taxRate : 0), 0) ?? 0
  const defaultPurchaseRate = defaultPurchaseProfile?.components?.reduce((s, c) => s + (c.isActive ? c.taxRate : 0), 0) ?? 0

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-3 bg-slate-50/50">
      <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
        <Calculator className="h-4 w-4 text-emerald-600" />
        Tax Settings
        {saving && <Loader2 className="h-3 w-3 animate-spin text-slate-400" />}
        {!itemId && <span className="text-xs text-slate-400 font-normal">(save the {itemType.toLowerCase()} first to configure tax)</span>}
      </div>

      {/* Sales Tax Override */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div>
          <Label className="text-xs text-slate-500">Sales Tax</Label>
          <Select value={salesMode} onValueChange={(v) => { setSalesMode(v); markDirty() }} disabled={!itemId}>
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="CompanyDefault">Company default ({defaultSalesRate}%)</SelectItem>
              <SelectItem value="CustomRate">Custom rate</SelectItem>
              {salesProfiles.length > 0 && <SelectItem value="Profile">Tax profile</SelectItem>}
              <SelectItem value="ZeroRated">Zero-rated (0%)</SelectItem>
              <SelectItem value="Exempt">Exempt</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {salesMode === "CustomRate" && (
          <div>
            <Label className="text-xs text-slate-500">Sales tax rate %</Label>
            <Input type="number" step="0.01" min="0" max="100" className="h-8 text-xs" value={salesCustomRate} onChange={(e) => { setSalesCustomRate(e.target.value); markDirty() }} disabled={!itemId} />
          </div>
        )}
        {salesMode === "Profile" && salesProfiles.length > 0 && (
          <div>
            <Label className="text-xs text-slate-500">Sales tax profile</Label>
            <Select value={salesProfileId} onValueChange={(v) => { setSalesProfileId(v); markDirty() }} disabled={!itemId}>
              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select profile" /></SelectTrigger>
              <SelectContent>{salesProfiles.map((p) => <SelectItem key={p.genericTaxProfileId} value={String(p.genericTaxProfileId)}>{p.profileName}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
      </div>

      {/* Purchase Tax Override */}
      {showPurchase && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <Label className="text-xs text-slate-500">Purchase Tax</Label>
            <Select value={purchaseMode} onValueChange={(v) => { setPurchaseMode(v); markDirty() }} disabled={!itemId}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="CompanyDefault">Company default ({defaultPurchaseRate}%)</SelectItem>
                <SelectItem value="CustomRate">Custom rate</SelectItem>
                {purchaseProfiles.length > 0 && <SelectItem value="Profile">Tax profile</SelectItem>}
                <SelectItem value="ZeroRated">Zero-rated (0%)</SelectItem>
                <SelectItem value="Exempt">Exempt</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {purchaseMode === "CustomRate" && (
            <div>
              <Label className="text-xs text-slate-500">Purchase tax rate %</Label>
              <Input type="number" step="0.01" min="0" max="100" className="h-8 text-xs" value={purchaseCustomRate} onChange={(e) => { setPurchaseCustomRate(e.target.value); markDirty() }} disabled={!itemId} />
            </div>
          )}
          {purchaseMode === "Profile" && purchaseProfiles.length > 0 && (
            <div>
              <Label className="text-xs text-slate-500">Purchase tax profile</Label>
              <Select value={purchaseProfileId} onValueChange={(v) => { setPurchaseProfileId(v); markDirty() }} disabled={!itemId}>
                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select profile" /></SelectTrigger>
                <SelectContent>{purchaseProfiles.map((p) => <SelectItem key={p.genericTaxProfileId} value={String(p.genericTaxProfileId)}>{p.profileName}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {purchaseMode !== "CompanyDefault" && purchaseMode !== "Exempt" && purchaseMode !== "ZeroRated" && (
            <div>
              <Label className="text-xs text-slate-500">Recoverability</Label>
              <Select value={recoverability} onValueChange={(v) => { setRecoverability(v); markDirty() }} disabled={!itemId}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="CompanyDefault">Company default</SelectItem>
                  <SelectItem value="FullyRecoverable">Fully recoverable</SelectItem>
                  <SelectItem value="NonRecoverable">Non-recoverable</SelectItem>
                  <SelectItem value="PartiallyRecoverable">Partially recoverable</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {recoverability === "PartiallyRecoverable" && (
            <div>
              <Label className="text-xs text-slate-500">Recovery %</Label>
              <Input type="number" step="0.01" min="0" max="100" className="h-8 text-xs" value={recoveryPct} onChange={(e) => { setRecoveryPct(e.target.value); markDirty() }} disabled={!itemId} />
            </div>
          )}
        </div>
      )}

      {/* Summary */}
      <div className="text-[11px] text-slate-500">
        Sales: {salesMode === "CompanyDefault" ? `${defaultSalesRate}% (company default)` : salesMode === "CustomRate" ? `${salesCustomRate || 0}% (override)` : salesMode === "ZeroRated" ? "0% (zero-rated)" : salesMode === "Exempt" ? "Exempt" : salesMode === "Profile" ? "Profile (override)" : salesMode}
        {showPurchase && <> · Purchase: {purchaseMode === "CompanyDefault" ? `${defaultPurchaseRate}% (company default)` : purchaseMode === "CustomRate" ? `${purchaseCustomRate || 0}% (override)` : purchaseMode === "ZeroRated" ? "0% (zero-rated)" : purchaseMode === "Exempt" ? "Exempt" : purchaseMode === "Profile" ? "Profile (override)" : purchaseMode}</>}
      </div>
    </div>
  )
}
