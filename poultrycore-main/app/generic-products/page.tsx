"use client"

import { useEffect, useMemo, useState, useCallback } from "react"
import { useRouter } from "next/navigation"
import { useGlobalSearchPrefill } from "@/hooks/use-global-search-prefill"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { FormSection, FormField } from "@/components/ui/form-section"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Loader2, Package, Plus, Pencil, Trash2, ArrowLeft, ShoppingCart,
  Factory, Users, Eye, ChevronDown, ChevronUp, X, ImageIcon, Upload,
  Wrench, Search,
  Copy, Layers,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getProducts, createGenericProduct, updateGenericProduct, deleteGenericProduct,
  getProductCategories, createProductCategory,
  getUomConversions, upsertUomConversion, deleteUomConversion,
  getUnitsOfMeasure, upsertUnitOfMeasure,
  getStockMovementsForProduct, getSales, getPurchases,
  getItemCostReconciliation,
  type GenericProduct, type GenericProductInput, type GenericProductCategory, type GenericUomConversion,
  type GenericUnitOfMeasure,
  type GenericStockMovement, type GenericSale, type GenericPurchase,
  type GenericItemCostReconciliation,
} from "@/lib/api/generic"
import { getProductionRecords, type GenericProductionRecord } from "@/lib/api/generic-production"
import { RAW_MATERIAL_UNITS, unitOptions } from "@/lib/units"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { filterByDateAndSearch } from "@/components/ui/list-filters"
import { GenericServicesTab } from "@/components/generic/services-tab"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { getMedicines, getPharmacySettings, saveMedicine, type PharmacyShopType } from "@/lib/api/generic-pharmacy"
import { ProductTaxSettings } from "@/components/generic/product-tax-settings"
import {
  EMPTY_MEDICINE_FORM, PHARMACY_CATEGORIES, PHARMACY_UNITS, PharmacyProductFields,
  medicineFormFrom, medicineFormProblems, medicineInputFrom, type MedicineForm,
} from "@/components/generic/pharmacy/product-fields"
import { getClothingItems, getClothingSettings, saveClothingDetails, type ClothingStockMode } from "@/lib/api/generic-clothing"
import { ClothingAddGuide } from "@/components/generic/clothing/add-guide"
import { CAR_PART_CATEGORIES, CAR_PART_UNITS, CarAddGuide } from "@/components/generic/cars/add-guide"
import { getCars } from "@/lib/api/generic-cars"
import { usePermissions } from "@/hooks/use-permissions"
import { ProductVariantsTab } from "@/components/generic/variants/product-variants-tab"
import { useVariantMap } from "@/components/generic/variant-product-picker"
import { TrackingMethodSection } from "@/components/generic/tracking/tracking-method-section"
import {
  DEFAULT_TRACKING_SETTINGS, convertTracking, getProductTracking, saveProductTracking,
  type TrackingMethod, type TrackingSettings,
} from "@/lib/api/generic-inventory-tracking"
import { InventoryCostingSection, CostLayersDialog, CostingDefaultsDialog } from "@/components/generic/inventory-costing"
import {
  getCostingSettings, getProductCostingMethods, setProductCostingMethod, setProductRecognition,
  type CostingMethod, type RecognitionPolicy,
} from "@/lib/api/generic-costing"
import {
  CLOTHING_CATEGORIES, CLOTHING_UNITS, ClothingProductFields, EMPTY_CLOTHING_FORM,
  clothingDetailsFrom, clothingFormFrom, clothingFormWords, newClothingForm, type ClothingForm,
} from "@/components/generic/clothing/product-fields"

// The company's own currency and decimals (Generic regional settings, 587).
import { fmtMoney as formatCompanyMoney } from "@/lib/currency"
import { fmtBusinessDate } from "@/lib/regional/business-time"
// =============================================================================
// Helpers
// =============================================================================

function fmt(n: number) {
  return formatCompanyMoney(n)
}

function purposeLabels(p: GenericProduct): string {
  const parts: string[] = []
  if (p.canSell) parts.push("Sale")
  if (p.canUseInProduction) parts.push("Production")
  if (p.canUseInternally) parts.push("Internal Use")
  if (parts.length === 0) {
    // Fallback for pre-migration-441 items
    if (p.itemType === "SupplyItem") return "Internal Use"
    return "Sale"
  }
  return parts.join(" · ")
}

function purposeBadges(p: GenericProduct) {
  const badges: { label: string; className: string }[] = []
  if (p.canSell) badges.push({ label: "Sale", className: "bg-blue-100 text-blue-800" })
  if (p.canUseInProduction) badges.push({ label: "Production", className: "bg-amber-100 text-amber-800" })
  if (p.canUseInternally) badges.push({ label: "Internal", className: "bg-purple-100 text-purple-800" })
  if (badges.length === 0) {
    if (p.itemType === "SupplyItem") badges.push({ label: "Internal", className: "bg-purple-100 text-purple-800" })
    else badges.push({ label: "Sale", className: "bg-blue-100 text-blue-800" })
  }
  return badges
}

function stockStatus(p: GenericProduct) {
  if (!p.trackInventory) return { label: "Not tracked", className: "bg-slate-100 text-slate-600" }
  if (!p.isActive) return { label: "Inactive", className: "bg-slate-100 text-slate-600" }
  if (p.currentStock <= 0) return { label: "Out of stock", className: "bg-red-100 text-red-800" }
  if (p.currentStock <= p.minimumStockAlert) return { label: "Low stock", className: "bg-rose-100 text-rose-800" }
  return { label: "In stock", className: "bg-emerald-100 text-emerald-800" }
}

const STOCK_STATUS_OPTIONS = ["In stock", "Low stock", "Out of stock", "Not tracked", "Inactive"]

/** Expiry bucket for the Expiry filter; null when the item has no expiry date. */
function expiryState(p: GenericProduct): "expired" | "soon" | "ok" | null {
  if (!p.trackExpiry || !p.expiryDate) return null
  const days = (new Date(p.expiryDate).getTime() - Date.now()) / 86_400_000
  if (days < 0) return "expired"
  if (days <= 30) return "soon"
  return "ok"
}

// =============================================================================
// Tabs config
// =============================================================================

type TabKey = "all" | "sellable" | "production" | "internal"
const TABS: { key: TabKey; label: string; icon: React.ElementType; filter: (p: GenericProduct) => boolean }[] = [
  { key: "all", label: "All Items", icon: Package, filter: () => true },
  { key: "sellable", label: "Products for Sale", icon: ShoppingCart, filter: (p) => p.canSell === true || (p.canSell == null && p.itemType !== "SupplyItem") },
  { key: "production", label: "Raw Materials (used in Production)", icon: Factory, filter: (p) => p.canUseInProduction === true },
  { key: "internal", label: "Internal Use", icon: Users, filter: (p) => p.canUseInternally === true || (p.canUseInternally == null && p.itemType === "SupplyItem") },
]

// =============================================================================
// Empty form
// =============================================================================

const EMPTY_FORM = {
  productName: "",
  sku: "",
  barcode: "",
  description: "",
  unitOfMeasure: "",
  purchaseUnit: "",
  salesUnit: "",
  costPrice: "0",
  sellingPrice: "0",
  wholesalePrice: "",
  retailPrice: "",
  openingStock: "0",
  minimumStockAlert: "0",
  trackInventory: true,
  trackExpiry: false,
  expiryDate: "",
  isActive: true,
  notes: "",
  categoryId: "",
  canSell: true,
  canUseInProduction: false,
  canUseInternally: false,
  imageUrl: "" as string,
}

// General categories offered in the Category picker. One is saved to the
// company's own list the first time it is picked; companies add their own too.
const DEFAULT_PRODUCT_CATEGORIES = [
  "Groceries", "Beverages", "Household Items", "Personal Care", "Cleaning Supplies",
  "Health & Pharmacy", "Cosmetics & Beauty", "Baby Products", "Clothing & Apparel",
  "Electronics", "Stationery & Office Supplies", "Hardware & Tools", "Building Materials",
  "Kitchenware", "Furniture", "Auto Parts", "Agricultural Inputs", "Raw Materials",
  "Packaging", "Spare Parts", "Other",
]
const HARDWARE_CATEGORIES = [
  "Building Materials", "Cement & Concrete", "Iron Rods & Steel", "Roofing & Ceiling",
  "Plumbing Supplies", "Electrical Supplies", "Paint & Finishes", "Tiles & Flooring",
  "Nails, Screws & Fasteners", "Tools & Equipment", "Doors & Windows", "Wood & Timber",
  "Glass & Mirrors", "Safety & Protective Gear", "Adhesives & Sealants", "Pipes & Fittings",
  "Sand, Gravel & Aggregates", "Other",
]
const DEFAULT_OPTION_PREFIX = "__default__:"


// =============================================================================
// Page component
// =============================================================================

export default function GenericProductsPage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()
  const [topTab, setTopTab] = useState<"physical" | "services" | "variants">("physical")
  // 721: product families (variants)
  const variantMap = useVariantMap()
  const [convertRequest, setConvertRequest] = useState<number | null>(null)
  const [familyRequest, setFamilyRequest] = useState(0)
  /** Bumped by "New service": the Services tab opens its form (switching to it first if needed). */
  const [serviceRequest, setServiceRequest] = useState(0)
  const [rows, setRows] = useState<GenericProduct[]>([])
  const [search, setSearch] = useState("")
  useGlobalSearchPrefill(setSearch)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<TabKey>("all")
  // Extra list filters: stock status (same labels as the Stock Status column),
  // unit, and expiry ("" = any).
  const [filterStatus, setFilterStatus] = useState("")
  const [filterUnit, setFilterUnit] = useState("")
  const [filterExpiry, setFilterExpiry] = useState<"" | "expired" | "soon" | "ok">("")

  // Dialog state
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<GenericProduct | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [categories, setCategories] = useState<GenericProductCategory[]>([])
  const [newCategoryName, setNewCategoryName] = useState("")
  const [showAdvanced, setShowAdvanced] = useState(false)

  // 555: inventory costing (FIFO / LIFO / HIFO). Sensitive: its own permission.
  const permissions = usePermissions()
  const canViewCosting = permissions.isAdmin || permissions.can("generic.inventory-costing.view")
  const canEditCosting = permissions.isAdmin || permissions.can("generic.inventory-costing.edit")
  const canCreateProducts = permissions.isAdmin || permissions.can("generic.products.create")
  const canEditProducts = permissions.isAdmin || permissions.can("generic.products.edit")
  const canDeleteProducts = permissions.isAdmin || permissions.can("generic.products.delete")
  const [companyCostMethod, setCompanyCostMethod] = useState<CostingMethod>("FIFO")
  const [productCostMethods, setProductCostMethods] = useState<Record<number, CostingMethod | null>>({})
  const [formCostMethod, setFormCostMethod] = useState<CostingMethod | "">("")
  // 557: when the item's cost reaches the P&L
  const [companyRecognition, setCompanyRecognition] = useState<RecognitionPolicy>("EXPENSE_AT_PURCHASE")
  const [productRecognitions, setProductRecognitions] = useState<Record<number, RecognitionPolicy | null>>({})
  const [formRecognition, setFormRecognition] = useState<RecognitionPolicy | "">("")
  // 701: inventory tracking method (Quantity / Batch / Serial) and its settings
  const [trkMethod, setTrkMethod] = useState<TrackingMethod>("Quantity")
  const [trkSettings, setTrkSettings] = useState<TrackingSettings>(DEFAULT_TRACKING_SETTINGS)
  const [trkSaved, setTrkSaved] = useState<{ method: TrackingMethod; settings: TrackingSettings; hasStock: boolean; hasUnits: boolean } | null>(null)
  const [costingOpen, setCostingOpen] = useState(false)
  const [layersFor, setLayersFor] = useState<GenericProduct | null>(null)
  const loadCosting = useCallback(async () => {
    try {
      const [settings, methods] = await Promise.all([getCostingSettings(), getProductCostingMethods()])
      setCompanyCostMethod(settings.costingMethod)
      setProductCostMethods(Object.fromEntries(methods.map((m) => [m.genericProductId, m.costingMethod])))
      setCompanyRecognition(settings.recognitionPolicy ?? "EXPENSE_AT_PURCHASE")
      setProductRecognitions(Object.fromEntries(methods.map((m) => [m.genericProductId, m.recognitionPolicy ?? null])))
    } catch { /* costing not available (older API): the section simply shows the default */ }
  }, [])
  useEffect(() => { if (canViewCosting) void loadCosting() }, [canViewCosting, loadCosting])

  // Details panel
  const [detailItem, setDetailItem] = useState<GenericProduct | null>(null)
  const [detailMovements, setDetailMovements] = useState<GenericStockMovement[]>([])
  const [detailSales, setDetailSales] = useState<GenericSale[]>([])
  const [detailPurchases, setDetailPurchases] = useState<GenericPurchase[]>([])
  const [detailProduction, setDetailProduction] = useState<GenericProductionRecord[]>([])
  const [detailCostRecon, setDetailCostRecon] = useState<GenericItemCostReconciliation | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  // UOM conversions for the currently-editing product
  const [conversions, setConversions] = useState<GenericUomConversion[]>([])
  const [newConv, setNewConv] = useState({ fromUnit: "", toUnit: "", factor: "" })

  // Units of measure from DB
  const [units, setUnits] = useState<GenericUnitOfMeasure[]>([])
  const [unitSearch, setUnitSearch] = useState("")
  const [unitDropdownOpen, setUnitDropdownOpen] = useState(false)
  const [newSalesUnit, setNewSalesUnit] = useState("")

  // Dialog tab (two-tab form)
  const [formTab, setFormTab] = useState<"details" | "image">("details")

  // Category filter
  const [filterCategory, setFilterCategory] = useState<string>("")

  // 515 Pharmacy: a pharmacy's form adds medicine details, packs and the opening batch.
  const { industry } = useGenericModules()
  const isPharmacy = industry === "Pharmacy"
  const [medForm, setMedForm] = useState<MedicineForm>(EMPTY_MEDICINE_FORM)
  const [shopType, setShopType] = useState<PharmacyShopType>("Pharmacy")
  useEffect(() => {
    if (isPharmacy) getPharmacySettings().then((s) => setShopType(s.shopType)).catch(() => {})
  }, [isPharmacy])
  // Hardware: a hardware shop gets its own category list and default unit.
  const isHardware = industry === "HardwareShop"
  // 528 Clothing: a clothing shop's form adds department, grade, size, colour and the bale switch.
  const isClothing = industry === "Clothing"
  const [clothForm, setClothForm] = useState<ClothingForm>(EMPTY_CLOTHING_FORM)
  const [clothStyleName, setClothStyleName] = useState<string | null>(null)
  const [clothMode, setClothMode] = useState<ClothingStockMode>("Both")
  useEffect(() => {
    if (isClothing) getClothingSettings().then((s) => setClothMode(s.stockMode)).catch(() => {})
  }, [isClothing])
  // Styles & sizes → "New item" opens the New item form here (?new=item), once the business type is known.
  const [newItemAsked, setNewItemAsked] = useState(false)
  useEffect(() => {
    if (!newItemAsked && isClothing && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("new") === "item") {
      setNewItemAsked(true)
      openNew()
    }
  }, [isClothing, newItemAsked]) // eslint-disable-line react-hooks/exhaustive-deps
  // 553/554 Car dealership: cars are added through the car form; this form is for parts and accessories.
  // A car's own item opens its car page instead of this form.
  const isCar = industry === "CarDealership"
  const [carOfProduct, setCarOfProduct] = useState<Record<number, number>>({})
  useEffect(() => {
    if (!isCar) return
    getCars()
      .then((cs) => setCarOfProduct(Object.fromEntries(cs.filter((c) => c.genericProductId).map((c) => [c.genericProductId!, c.genericCarVehicleId]))))
      .catch(() => {})
  }, [isCar])
  const categoryDefaults = isPharmacy ? PHARMACY_CATEGORIES : isClothing ? CLOTHING_CATEGORIES : isHardware ? HARDWARE_CATEGORIES : isCar ? CAR_PART_CATEGORIES : DEFAULT_PRODUCT_CATEGORIES
  // 528 Clothing: the form's words and examples for clothes, shoes, kids' wear, accessories and bales.
  const cw = isClothing ? clothingFormWords(clothForm, form.unitOfMeasure) : null

  // Save a sales unit to the company's unit list (if not already there) so it is offered next time.
  const addSalesUnitToList = async (name: string) => {
    if (!name || units.some((u) => u.unitName.trim().toLowerCase() === name.toLowerCase())) return
    try {
      await upsertUnitOfMeasure({ unitName: name })
      setUnits(await getUnitsOfMeasure())
    } catch (e: any) { toast({ title: "Could not add unit", description: e?.message, variant: "destructive" }) }
  }

  const openNew = () => {
    setEditingId(null)
    // A pharmacy sells by the tablet and every medicine tracks expiry.
    setForm(isPharmacy ? { ...EMPTY_FORM, unitOfMeasure: "tablet", trackExpiry: true }
      : isClothing || isCar ? { ...EMPTY_FORM, unitOfMeasure: "piece" }
      : isHardware ? { ...EMPTY_FORM, unitOfMeasure: "Piece" } : EMPTY_FORM)
    setMedForm(EMPTY_MEDICINE_FORM)
    setClothForm(newClothingForm(clothMode))
    setClothStyleName(null)
    setConversions([])
    setShowAdvanced(false)
    setFormTab("details")
    setFormCostMethod("")
    setFormRecognition("")
    // 701: medicines are tracked by batch with an expiry; everything else starts as quantity
    setTrkMethod(isPharmacy ? "Batch" : "Quantity")
    setTrkSettings(isPharmacy ? { ...DEFAULT_TRACKING_SETTINGS, requireExpiry: true } : DEFAULT_TRACKING_SETTINGS)
    setTrkSaved(null)
    setOpen(true)
  }

  /**
   * Edit an item, or (copy = true) open the New item form filled in from it: same details, prices,
   * category and (pharmacy) medicine details, packs and who it is for, but a new name, no codes, no
   * stock and no batch. For a similar item (another strength or brand), NOT for a new delivery of
   * the same item (that is a new batch on a purchase).
   */
  const openEdit = (p: GenericProduct, copy = false) => {
    if (isCar && carOfProduct[p.genericProductId]) {
      router.push(copy ? "/generic-cars/buy" : `/generic-cars/${carOfProduct[p.genericProductId]}`)
      return
    }
    setEditingId(copy ? null : p.genericProductId)
    setForm({
      productName: copy ? `${p.productName} (copy)` : p.productName,
      sku: copy ? "" : p.sku ?? "",
      barcode: copy ? "" : p.barcode ?? "",
      description: p.description ?? "",
      unitOfMeasure: p.unitOfMeasure ?? "",
      purchaseUnit: p.purchaseUnit ?? "",
      salesUnit: p.salesUnit ?? "",
      costPrice: String(p.costPrice),
      sellingPrice: String(p.sellingPrice),
      wholesalePrice: p.wholesalePrice != null ? String(p.wholesalePrice) : "",
      retailPrice: p.retailPrice != null ? String(p.retailPrice) : "",
      openingStock: copy ? "0" : String(p.openingStock),
      minimumStockAlert: String(p.minimumStockAlert),
      trackInventory: p.trackInventory,
      trackExpiry: p.trackExpiry ?? false,
      expiryDate: !copy && p.expiryDate ? p.expiryDate.slice(0, 10) : "",
      isActive: copy ? true : p.isActive,
      notes: p.notes ?? "",
      categoryId: p.genericProductCategoryId ? String(p.genericProductCategoryId) : "",
      canSell: p.canSell ?? (p.itemType !== "SupplyItem"),
      canUseInProduction: p.canUseInProduction ?? false,
      canUseInternally: p.canUseInternally ?? (p.itemType === "SupplyItem"),
      imageUrl: p.imageUrl ?? "",
    })
    setFormCostMethod(productCostMethods[p.genericProductId] ?? "")
    setFormRecognition(productRecognitions[p.genericProductId] ?? "")
    // 701: the item's tracking (a copy takes the method and settings, never the stock or items)
    setTrkMethod(p.trackingMethod ?? "Quantity")
    setTrkSettings(DEFAULT_TRACKING_SETTINGS)
    setTrkSaved(null)
    if (p.trackInventory) {
      getProductTracking(p.genericProductId).then((t) => {
        const { productId: _p, method, hasStock, hasUnits, ...settings } = t
        setTrkMethod(method)
        setTrkSettings({ ...DEFAULT_TRACKING_SETTINGS, ...settings })
        if (!copy) setTrkSaved({ method, settings: { ...DEFAULT_TRACKING_SETTINGS, ...settings }, hasStock, hasUnits })
      }).catch(() => { /* the form still saves; tracking keeps its stored value */ })
    }
    setShowAdvanced(false)
    setFormTab("details")
    if (copy) setConversions([])
    else getUomConversions(p.genericProductId).then(setConversions).catch(() => setConversions([]))
    setMedForm(EMPTY_MEDICINE_FORM)
    if (isPharmacy) {
      getMedicines()
        .then((ms) => setMedForm(medicineFormFrom(ms.find((m) => m.genericProductId === p.genericProductId && m.isMedicine))))
        .catch(() => {})
    }
    setClothForm(EMPTY_CLOTHING_FORM)
    setClothStyleName(null)
    if (isClothing) {
      getClothingItems()
        .then((items) => {
          const it = items.find((x) => x.genericProductId === p.genericProductId)
          setClothForm(clothingFormFrom(it))
          setClothStyleName(copy ? null : it?.styleName ?? null)
        })
        .catch(() => {})
    }
    setOpen(true)
    if (copy) {
      toast({
        title: `Copy of “${p.productName}”`,
        description: "Change the name (and strength, prices…), then save. It starts with no stock. A new delivery of the same item is a new batch on a purchase, not a copy.",
      })
    }
  }

  const addConversion = async () => {
    if (!editingId || !newConv.fromUnit.trim() || !newConv.toUnit.trim() || !Number(newConv.factor)) return
    try {
      await upsertUomConversion({
        genericProductId: editingId,
        fromUnit: newConv.fromUnit.trim(),
        toUnit: newConv.toUnit.trim(),
        conversionFactor: Number(newConv.factor),
      })
      setNewConv({ fromUnit: "", toUnit: "", factor: "" })
      const updated = await getUomConversions(editingId)
      setConversions(updated)
    } catch (e: any) {
      toast({ title: "Could not save conversion", description: e?.message, variant: "destructive" })
    }
  }

  const removeConversion = async (id: number) => {
    try {
      await deleteUomConversion(id)
      setConversions((prev) => prev.filter((c) => c.genericUomConversionId !== id))
    } catch (e: any) {
      toast({ title: "Could not delete conversion", description: e?.message, variant: "destructive" })
    }
  }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [prods, cats, uoms] = await Promise.all([
        getProducts(),
        getProductCategories().catch(() => []),
        getUnitsOfMeasure().catch(() => []),
      ])
      setRows(prods)
      setCategories(cats)
      setUnits(uoms)
    } catch (e: any) {
      toast({ title: "Could not load products", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setLoading(false) }
  }, [toast])

  useEffect(() => {
    if (activeFarmType === null || activeFarmType === undefined) return
    if (activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    load()
  }, [activeFarmType, router, load])

  // Load detail data when an item is selected
  useEffect(() => {
    if (!detailItem) return
    setDetailLoading(true)
    setDetailMovements([]); setDetailSales([]); setDetailPurchases([]); setDetailProduction([]); setDetailCostRecon(null)
    const pid = detailItem.genericProductId
    Promise.allSettled([
      getStockMovementsForProduct(pid),
      getSales(),
      getPurchases(),
      getProductionRecords(),
      getItemCostReconciliation(pid),
    ]).then(([mvRes, slRes, puRes, prRes, crRes]) => {
      if (mvRes.status === "fulfilled") setDetailMovements(mvRes.value.slice(0, 50))
      if (slRes.status === "fulfilled") setDetailSales(slRes.value.filter((s) => s.items?.some((i) => i.genericProductId === pid)).slice(0, 20))
      if (puRes.status === "fulfilled") setDetailPurchases(puRes.value.slice(0, 20))
      if (prRes.status === "fulfilled") setDetailProduction(prRes.value.filter((r) => r.genericProductId === pid).slice(0, 20))
      if (crRes.status === "fulfilled") setDetailCostRecon(crRes.value)
      setDetailLoading(false)
    })
  }, [detailItem])

  // Filter by tab + search + category
  const visibleRows = useMemo(() => {
    const tabFilter = TABS.find((t) => t.key === activeTab)?.filter ?? (() => true)
    let filtered = rows.filter(tabFilter)
    if (filterCategory) {
      filtered = filtered.filter((p) =>
        p.genericProductCategoryId === Number(filterCategory)
      )
    }
    if (filterStatus) filtered = filtered.filter((p) => stockStatus(p).label === filterStatus)
    if (filterUnit) filtered = filtered.filter((p) => (p.unitOfMeasure ?? "").trim().toLowerCase() === filterUnit)
    if (filterExpiry) filtered = filtered.filter((p) => expiryState(p) === filterExpiry)
    return filterByDateAndSearch(filtered, {
      search,
      searchKeys: ["productName", "sku", "categoryName", "description"],
    })
  }, [rows, search, activeTab, filterCategory, filterStatus, filterUnit, filterExpiry])

  // Options for the Unit filter: the units the items actually use.
  const unitFilterOptions = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of rows) {
      const u = (p.unitOfMeasure ?? "").trim()
      if (u && !m.has(u.toLowerCase())) m.set(u.toLowerCase(), u)
    }
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [rows])
  const anyExpiry = useMemo(() => rows.some((p) => p.trackExpiry && p.expiryDate), [rows])
  const filtersOn = activeTab !== "all" || !!filterCategory || !!filterStatus || !!filterUnit || !!filterExpiry || !!search
  const clearFilters = () => {
    setActiveTab("all"); setFilterCategory(""); setFilterStatus(""); setFilterUnit(""); setFilterExpiry(""); setSearch("")
  }

  // Tab counts
  const tabCounts = useMemo(() => {
    const counts: Record<TabKey, number> = { all: 0, sellable: 0, production: 0, internal: 0 }
    for (const p of rows) {
      counts.all++
      if (p.canSell || (p.canSell == null && p.itemType !== "SupplyItem")) counts.sellable++
      if (p.canUseInProduction) counts.production++
      if (p.canUseInternally || (p.canUseInternally == null && p.itemType === "SupplyItem")) counts.internal++
    }
    return counts
  }, [rows])

  const onSave = async () => {
    if (!form.productName.trim()) {
      toast({ title: "Item name is required", variant: "destructive" }); return
    }
    if (!form.canSell && !form.canUseInProduction && !form.canUseInternally) {
      toast({ title: "Select at least one purpose", description: "An item must be used for at least one purpose.", variant: "destructive" }); return
    }
    // 559 bug-fix: "Expense when sold" (DEFERRED) requires Category, Base stock unit
    // and Sales unit so the cost-layer trigger can correctly defer the expense.
    const effectiveRec = formRecognition || companyRecognition
    if (effectiveRec === "DEFERRED") {
      if (!form.categoryId) {
        toast({ title: "Category is required", description: "Products with 'Expense when sold' cost recognition must have a category.", variant: "destructive" }); return
      }
      if (!form.unitOfMeasure.trim()) {
        toast({ title: "Base stock unit is required", description: "Products with 'Expense when sold' cost recognition must have a base stock unit.", variant: "destructive" }); return
      }
      if (form.canSell && !form.salesUnit.trim()) {
        toast({ title: "Sales unit is required", description: "Products with 'Expense when sold' cost recognition must have a sales unit.", variant: "destructive" }); return
      }
    }
    const cost = Number(form.costPrice)
    const sell = form.canSell ? Number(form.sellingPrice) : 0
    if (Number.isNaN(cost) || cost < 0) return toast({ title: "Cost price must be 0 or more", variant: "destructive" })
    if (form.canSell && (Number.isNaN(sell) || sell < 0)) return toast({ title: "Selling price must be 0 or more", variant: "destructive" })

    const opt = (s: string) => s.trim() === "" ? null : Number(s)
    const optStr = (s: string) => s.trim() === "" ? null : s.trim()

    // 515 Pharmacy: packs must make sense before anything is saved.
    const isMedicine = isPharmacy && form.canSell
    if (isMedicine) {
      const problems = medicineFormProblems(medForm, form.unitOfMeasure)
      if (problems.length) return toast({ title: "Check the packs", description: problems.join(" "), variant: "destructive" })
      if (editingId == null && (medForm.openingBatchNumber.trim() || medForm.openingExpiryDate) && !(Number(form.openingStock) > 0)) {
        return toast({ title: "Enter the opening stock", description: "The batch no. and expiry date are for the opening stock.", variant: "destructive" })
      }
    }

    // 701: batch / serialized stock is recorded with its batches or identifiers, not as a bare number
    const tracked = form.trackInventory && trkMethod !== "Quantity"
    if (tracked && editingId == null && Number(form.openingStock) > 0 && !(isMedicine && trkMethod === "Batch")) {
      return toast({
        title: "Leave opening stock at 0",
        description: "For batch or serialized items, record opening stock on Stock Movements after saving, with its batches or identifiers.",
        variant: "destructive",
      })
    }
    if (trkMethod === "Serial" && !trkSettings.identifierLabel.trim()) {
      return toast({ title: "Name the identifier", description: "For example Serial number, VIN or IMEI.", variant: "destructive" })
    }

    // Determine itemType from purposes for backward compatibility
    const itemType: "Product" | "SupplyItem" = form.canSell ? "Product" : "SupplyItem"

    setSaving(true)
    try {
      const input: GenericProductInput = {
        productName: form.productName.trim(),
        sku: optStr(form.sku),
        barcode: optStr(form.barcode),
        description: optStr(form.description),
        unitOfMeasure: optStr(form.unitOfMeasure),
        purchaseUnit: optStr(form.purchaseUnit),
        salesUnit: form.canSell ? optStr(form.salesUnit) : null,
        itemType,
        costPrice: cost,
        sellingPrice: sell,
        wholesalePrice: form.canSell ? opt(form.wholesalePrice) : null,
        retailPrice: form.canSell ? opt(form.retailPrice) : null,
        openingStock: Number(form.openingStock) || 0,
        minimumStockAlert: Number(form.minimumStockAlert) || 0,
        trackInventory: form.trackInventory,
        trackExpiry: isMedicine ? true : form.trackExpiry,
        // A medicine's expiry lives on its batches; the product keeps the opening batch's date
        // so the Inventory page's expiry badge still works.
        expiryDate: (isMedicine && editingId == null ? medForm.openingExpiryDate : form.expiryDate) || null,
        isActive: form.isActive,
        notes: optStr(form.notes),
        genericProductCategoryId: form.categoryId ? Number(form.categoryId) : null,
        canSell: form.canSell,
        canUseInProduction: form.canUseInProduction,
        canUseInternally: form.canUseInternally,
        imageUrl: form.imageUrl || null,
      }
      let productId: number | null = editingId
      if (editingId != null) {
        await updateGenericProduct(editingId, input)
        toast({ title: `Item updated.` })
      } else {
        const created = await createGenericProduct(input)
        productId = created?.genericProductId ?? null
        if (created) toast({ title: `"${created.productName}" created.` })
      }
      // 515 Pharmacy: medicine details + packs, then the opening stock's batch.
      if (isMedicine && productId != null) {
        try {
          await saveMedicine(productId, medicineInputFrom(medForm))
          const qty = Number(form.openingStock) || 0
          // 701: the opening stock was posted as a plain quantity; giving it its batch converts the item
          if (editingId == null && qty > 0 && trkMethod === "Batch") {
            await convertTracking(productId, "Batch", (medForm.openingBatchNumber.trim() || medForm.openingExpiryDate) ? [{
              lotNumber: medForm.openingBatchNumber.trim() || null, expiryDate: medForm.openingExpiryDate || null, quantity: qty,
            }] : [], "Opening stock batch")
          }
        } catch (e: any) {
          toast({ title: "Item saved, but its medicine details were not", description: `${e?.message ?? e}. Open it again, or use Pharmacy → Medicines.`, variant: "destructive" })
        }
      }
      // 528 Clothing: the clothing details (department, grade, size, colour, bale).
      if (isClothing && productId != null) {
        try {
          await saveClothingDetails(productId, clothingDetailsFrom(clothForm))
        } catch (e: any) {
          toast({ title: "Item saved, but its clothing details were not", description: `${e?.message ?? e}. Open it again to retry.`, variant: "destructive" })
        }
      }
      // 701: tracking method + settings (the method only changes while the item holds no stock)
      if (productId != null && form.trackInventory) {
        const changed = !trkSaved || trkSaved.method !== trkMethod || JSON.stringify(trkSaved.settings) !== JSON.stringify(trkSettings)
        if (changed && (trkMethod !== "Quantity" || (trkSaved && trkSaved.method !== "Quantity"))) {
          try {
            await saveProductTracking(productId, trkMethod, trkSettings)
          } catch (e: any) {
            toast({ title: "Item saved, but its tracking method was not", description: e?.message ?? String(e), variant: "destructive" })
          }
        }
      }
      // 555: the item's own costing method (only when it changed).
      if (canEditCosting && canViewCosting && productId != null && form.trackInventory) {
        const before = editingId != null ? (productCostMethods[editingId] ?? null) : null
        const after = formCostMethod || null
        const recBefore = editingId != null ? (productRecognitions[editingId] ?? null) : null
        const recAfter = formRecognition || null
        if (before !== after || recBefore !== recAfter) {
          try {
            if (before !== after) await setProductCostingMethod(productId, after)
            if (recBefore !== recAfter) await setProductRecognition(productId, recAfter)
            await loadCosting()
          } catch (e: any) {
            toast({ title: "Item saved, but its inventory & costing settings were not", description: e?.message ?? String(e), variant: "destructive" })
          }
        }
      }
      setOpen(false)
      setForm(EMPTY_FORM)
      setEditingId(null)
      await load()
    } catch (e: any) {
      toast({ title: editingId != null ? "Could not save changes" : "Could not create item", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setSaving(false) }
  }

  // =========================================================================
  // Render
  // =========================================================================
  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          {/* Page header */}
          <div className="mb-4 flex items-center justify-between flex-wrap gap-2">
            <div>
              <button onClick={() => router.back()} className="rounded-full p-1 hover:bg-slate-200 transition" title="Go back">
                <ArrowLeft className="w-5 h-5 text-slate-600" />
              </button>
              <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
                <Package className="h-6 w-6 text-blue-600" /> {isCar ? "Products" : "Products & Services"}
              </h1>
              <p className="text-sm text-slate-500">{isCar ? "Manage the cars, parts and accessories your dealership sells or uses." : "Manage the products, materials, supplies, and services your business sells or uses."}</p>
            </div>
            {/* Both "new" buttons sit together and show on either tab: a service
                can be added without switching to Services first. */}
            <div className="flex w-full gap-2 sm:w-auto">
              <Button onClick={() => { setTopTab("physical"); openNew() }} className="flex-1 sm:flex-none h-11 sm:h-10">
                <Plus className="h-4 w-4 mr-1" /> {isPharmacy ? "New medicine / product" : isClothing ? "New single item" : isCar ? "New part / accessory" : "New item"}
              </Button>
              {/* 553 Car dealership: a car goes through the car form (chassis number, papers, purchase). */}
              {isCar && (
                <Button onClick={() => router.push("/generic-cars/buy")}
                  className="flex-1 sm:flex-none h-11 sm:h-10 bg-indigo-600 hover:bg-indigo-700">
                  <Plus className="h-4 w-4 mr-1" /> Add a car
                </Button>
              )}
              {/* 528 Clothing: one style in many sizes and colours at once. */}
              {isClothing && (
                <Button variant="outline" onClick={() => router.push("/generic-clothing-styles?new=1")}
                  className="flex-1 sm:flex-none h-11 sm:h-10 border-indigo-300 text-indigo-700">
                  <Plus className="h-4 w-4 mr-1" /> New style (sizes × colours)
                </Button>
              )}
              {!isCar && (
                <Button variant="outline" onClick={() => { setTopTab("variants"); setFamilyRequest((n) => n + 1) }}
                  className="flex-1 sm:flex-none h-11 sm:h-10">
                  <Layers className="h-4 w-4 mr-1" /> New with variants
                </Button>
              )}
              {/* A car dealership sells cars, not services: no Services here. */}
              {!isCar && (
                <Button variant="outline" onClick={() => { setTopTab("services"); setServiceRequest((n) => n + 1) }}
                  className="flex-1 sm:flex-none h-11 sm:h-10">
                  <Wrench className="h-4 w-4 mr-1" /> New service
                </Button>
              )}
              {canViewCosting && (
                <Button variant="outline" onClick={() => setCostingOpen(true)} className="flex-1 sm:flex-none h-11 sm:h-10">
                  <Layers className="h-4 w-4 mr-1" /> Inventory costing
                </Button>
              )}
            </div>
          </div>

          {/* 553 Car dealership: Add a car vs New part / accessory, explained once. */}
          {isCar && (
            <div className="mb-4">
              <CarAddGuide onNewCar={() => router.push("/generic-cars/buy")} onNewPart={() => { setTopTab("physical"); openNew() }} />
            </div>
          )}

          {/* 528 Clothing: New style vs New item, explained once. */}
          {isClothing && (
            <div className="mb-4">
              <ClothingAddGuide onNewStyle={() => router.push("/generic-clothing-styles?new=1")}
                onNewItem={() => { setTopTab("physical"); openNew() }} />
            </div>
          )}

          {/* Top-level tabs: Product | Services | Product With variants (not for a car dealership) */}
          {!isCar && <div className="flex gap-2 mb-4">
            <button
              onClick={() => setTopTab("physical")}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                topTab === "physical"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
              }`}
            >
              <Package className="h-4 w-4" /> Product
            </button>
            <button
              onClick={() => setTopTab("services")}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                topTab === "services"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
              }`}
            >
              <Wrench className="h-4 w-4" /> Services
            </button>
            <button
              onClick={() => setTopTab("variants")}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                topTab === "variants"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
              }`}
            >
              <Layers className="h-4 w-4" /> Product With variants
            </button>
          </div>}

          {topTab === "services" && !isCar ? (
            <GenericServicesTab hideNewButton newRequest={serviceRequest} onNewHandled={() => setServiceRequest(0)} />
          ) : topTab === "variants" && !isCar ? (
            <ProductVariantsTab products={rows} categories={categories} units={units}
              canCreate={canCreateProducts} canEdit={canEditProducts} canDelete={canDeleteProducts}
              onProductsChanged={load}
              onEditProduct={(id) => { const p = rows.find((x) => x.genericProductId === id); if (p) openEdit(p) }}
              convertRequest={convertRequest} onConvertHandled={() => setConvertRequest(null)}
              newRequest={familyRequest} onNewHandled={() => setFamilyRequest(0)} />
          ) : (
          <>
          {/* Physical Item filter, search and category: one strip, one background.
              The item-type filter is a dropdown (icon + label + count per option). */}
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-2 shadow-sm">
            <Select value={activeTab} onValueChange={(v) => setActiveTab(v as TabKey)}>
              <SelectTrigger className="h-9 w-full bg-white sm:w-80 sm:shrink-0" aria-label="Show items">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TABS.map((tab) => {
                  const Icon = tab.icon
                  return (
                    <SelectItem key={tab.key} value={tab.key}>
                      <span className="flex items-center gap-2">
                        <Icon className="h-4 w-4 text-slate-500" />
                        <span>{tab.label}</span>
                        <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                          {tabCounts[tab.key]}
                        </span>
                      </span>
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
          {!loading && rows.length > 0 && (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <div className="relative min-w-[12rem] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search items" title="Search by name, SKU, category or description" className="h-9 bg-white pl-8" />
              </div>
              {categories.length > 0 && (
                <Select value={filterCategory || "__all__"} onValueChange={(v) => setFilterCategory(v === "__all__" ? "" : v)}>
                  <SelectTrigger className="h-9 w-36 shrink-0 bg-white">
                    <SelectValue placeholder="All categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">All categories</SelectItem>
                    {categories.filter((c) => c.isActive).map((c) => (
                      <SelectItem key={c.genericProductCategoryId} value={String(c.genericProductCategoryId)}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Select value={filterStatus || "__all__"} onValueChange={(v) => setFilterStatus(v === "__all__" ? "" : v)}>
                <SelectTrigger className="h-9 w-36 shrink-0 bg-white" aria-label="Stock status">
                  <SelectValue placeholder="All stock status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All stock status</SelectItem>
                  {STOCK_STATUS_OPTIONS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
              {unitFilterOptions.length > 1 && (
                <Select value={filterUnit || "__all__"} onValueChange={(v) => setFilterUnit(v === "__all__" ? "" : v)}>
                  <SelectTrigger className="h-9 w-32 shrink-0 bg-white" aria-label="Unit">
                    <SelectValue placeholder="All units" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">All units</SelectItem>
                    {unitFilterOptions.map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
              {anyExpiry && (
                <Select value={filterExpiry || "__all__"} onValueChange={(v) => setFilterExpiry(v === "__all__" ? "" : v as "expired" | "soon" | "ok")}>
                  <SelectTrigger className="h-9 w-40 shrink-0 bg-white" aria-label="Expiry">
                    <SelectValue placeholder="Any expiry" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">Any expiry</SelectItem>
                    <SelectItem value="expired">Expired</SelectItem>
                    <SelectItem value="soon">Expires within 30 days</SelectItem>
                    <SelectItem value="ok">Not expiring soon</SelectItem>
                  </SelectContent>
                </Select>
              )}
              {filtersOn && (
                <Button variant="ghost" size="sm" className="h-9 shrink-0 text-slate-600" onClick={clearFilters}>
                  Clear
                </Button>
              )}
            </div>
          )}
          </div>

          {/* Content */}
          {loading ? (
            <div className="flex items-center gap-2 text-slate-500 py-8"><Loader2 className="h-4 w-4 animate-spin" /> Loading items…</div>
          ) : rows.length === 0 ? (
            <Card><CardContent className="py-12 text-center text-slate-500">
              <Package className="h-12 w-12 mx-auto text-slate-300 mb-3" />
              <p className="font-medium text-slate-700">No items yet</p>
              <p className="text-sm mt-1">Create your first product, raw material, or supply item.</p>
              {isCar && <Button onClick={() => router.push("/generic-cars/buy")} className="mt-4 mr-2 bg-indigo-600 hover:bg-indigo-700"><Plus className="h-4 w-4 mr-1" /> Add a car</Button>}
              <Button onClick={openNew} className="mt-4" variant={isCar ? "outline" : "default"}><Plus className="h-4 w-4 mr-1" /> {isPharmacy ? "New medicine / product" : isCar ? "New part / accessory" : "New item"}</Button>
            </CardContent></Card>
          ) : visibleRows.length === 0 ? (
            <Card><CardContent className="py-8 text-center text-slate-500">
              No items match the current filters.
            </CardContent></Card>
          ) : (
            <Card>
              <CardContent className="p-0">
                <MobileCardList
                  items={visibleRows}
                  getKey={(p) => p.genericProductId}
                  primary={(p) => p.productName}
                  secondary={(p) => (
                    <div className="flex flex-wrap gap-1">
                      {purposeBadges(p).map((b, i) => (
                        <span key={i} className={`inline-flex text-[10px] font-medium px-1.5 py-0.5 rounded ${b.className}`}>{b.label}</span>
                      ))}
                    </div>
                  )}
                  trailing={(p) => {
                    const s = stockStatus(p)
                    return <Badge className={`${s.className} hover:${s.className}`}>{s.label}</Badge>
                  }}
                  details={(p) => [
                    { label: "Category", value: p.categoryName ?? "—" },
                    { label: "Unit", value: p.unitOfMeasure ?? "—" },
                    { label: "Cost", value: fmt(p.costPrice) },
                    { label: "Selling", value: p.canSell ? fmt(p.sellingPrice) : "—" },
                    { label: "Stock", value: p.trackInventory ? p.currentStock.toLocaleString(undefined, { maximumFractionDigits: 3 }) : "n/a" },
                  ]}
                  actions={(p) => (
                    <>
                      <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => setDetailItem(p)}>
                        <Eye className="h-4 w-4 mr-1" /> View
                      </Button>
                      <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => openEdit(p)}>
                        <Pencil className="h-4 w-4 mr-1" /> Edit
                      </Button>
                      <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => openEdit(p, true)}>
                        <Copy className="h-4 w-4 mr-1" /> Copy
                      </Button>
                      <Button size="sm" variant="outline" className="flex-1 h-10 text-red-600 border-red-200" onClick={() => setDeleteTarget(p)}>
                        <Trash2 className="h-4 w-4 mr-1" /> Delete
                      </Button>
                    </>
                  )}
                  desktopTable={
                    <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Item Name</TableHead>
                          <TableHead>Category</TableHead>
                          <TableHead>Purpose</TableHead>
                          <TableHead>Unit</TableHead>
                          <TableHead className="text-right">Current Stock</TableHead>
                          <TableHead>Stock Status</TableHead>
                          <TableHead className="text-right"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visibleRows.map((p) => {
                          const s = stockStatus(p)
                          return (
                            <TableRow key={p.genericProductId} className="cursor-pointer hover:bg-slate-50" onClick={() => setDetailItem(p)}>
                              <TableCell>
                                <div className="font-medium">{p.productName}</div>
                                {p.sku && <div className="text-xs text-slate-500 font-mono">{p.sku}</div>}
                                {variantMap.get(p.genericProductId) ? (
                                  <div className="text-[11px] text-blue-700">Variant of {variantMap.get(p.genericProductId)!.familyName} · {variantMap.get(p.genericProductId)!.label}</div>
                                ) : null}
                              </TableCell>
                              <TableCell className="text-sm">{p.categoryName ?? "—"}</TableCell>
                              <TableCell>
                                <div className="flex flex-wrap gap-1">
                                  {purposeBadges(p).map((b, i) => (
                                    <span key={i} className={`inline-flex text-[10px] font-medium px-1.5 py-0.5 rounded ${b.className}`}>{b.label}</span>
                                  ))}
                                </div>
                              </TableCell>
                              <TableCell className="text-sm">{p.unitOfMeasure ?? "—"}</TableCell>
                              <TableCell className="text-right">
                                {p.trackInventory
                                  ? p.currentStock.toLocaleString(undefined, { maximumFractionDigits: 3 })
                                  : <span className="text-slate-400">n/a</span>}
                              </TableCell>
                              <TableCell>
                                <Badge className={`${s.className} hover:${s.className}`}>{s.label}</Badge>
                              </TableCell>
                              <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                                <Button size="sm" variant="ghost" onClick={() => openEdit(p)} title="Edit"><Pencil className="h-4 w-4" /></Button>
                                <Button size="sm" variant="ghost" onClick={() => openEdit(p, true)} title="Copy: a new item filled in from this one (no stock)"><Copy className="h-4 w-4" /></Button>
                                {!isCar && canEditProducts && !variantMap.has(p.genericProductId) ? (
                                  <Button size="sm" variant="ghost" onClick={() => { setTopTab("variants"); setConvertRequest(p.genericProductId) }} title="Give this product variants (sizes, colours…): it becomes the first variant, keeping its stock and history"><Layers className="h-4 w-4" /></Button>
                                ) : null}
                                <Button size="sm" variant="ghost" onClick={() => setDeleteTarget(p)} title="Delete"><Trash2 className="h-4 w-4 text-red-500" /></Button>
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
          )}
          </>
          )}
        </main>
      </div>

      {/* ================================================================= */}
      {/* Add / Edit Dialog                                                  */}
      {/* ================================================================= */}
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setEditingId(null) }}>
        <DialogContent className="w-[95vw] max-w-[1600px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {editingId != null
                ? <><Pencil className="w-5 h-5 text-blue-600" /> {isPharmacy ? "Edit medicine / product" : cw ? `Edit ${cw.title}` : "Edit item"}</>
                : <><Package className="w-5 h-5 text-blue-600" /> {isPharmacy ? "New medicine / product" : cw ? `New ${cw.title}` : isCar ? "New part / accessory" : "New item"}</>}
            </DialogTitle>
            <DialogDescription>
              {isPharmacy
                ? "Name it as it appears on the pack, set the price of one tablet (or bottle, tube…), its class and packs, and the batch and expiry of the stock you have."
                : isClothing && editingId == null
                  ? "One single item: one size and colour (or no size, like a belt), or a bale you buy whole (switch on “This is a bale” below). For one design in several sizes or colours, use “New style” instead."
                : editingId != null
                  ? "Update item details and purposes."
                  : "Create a product, raw material, or supply item. Select what it will be used for."}
            </DialogDescription>
          </DialogHeader>

          {/* Two-tab layout */}
          <div className="flex gap-1 border-b mb-3">
            <button type="button" onClick={() => setFormTab("details")}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${formTab === "details" ? "border-blue-600 text-blue-600" : "border-transparent text-slate-500 hover:text-slate-700"}`}>
              Details
            </button>
            <button type="button" onClick={() => setFormTab("image")}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-1.5 ${formTab === "image" ? "border-blue-600 text-blue-600" : "border-transparent text-slate-500 hover:text-slate-700"}`}>
              <ImageIcon className="h-3.5 w-3.5" /> Image {form.imageUrl && <span className="h-2 w-2 rounded-full bg-emerald-500" />}
            </button>
          </div>

          {formTab === "image" ? (
            <div className="space-y-4">
              <div className="flex flex-col items-center gap-4 py-6">
                {form.imageUrl ? (
                  <div className="relative group">
                    <img src={form.imageUrl} alt="Product" className="h-48 w-48 rounded-lg object-cover border shadow-sm" />
                    <button type="button" onClick={() => setForm((f) => ({ ...f, imageUrl: "" }))}
                      className="absolute -top-2 -right-2 rounded-full bg-red-500 text-white p-1 opacity-0 group-hover:opacity-100 transition-opacity"
                      title="Remove image">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="h-48 w-48 rounded-lg border-2 border-dashed border-slate-300 flex flex-col items-center justify-center text-slate-400">
                    <ImageIcon className="h-10 w-10 mb-2" />
                    <span className="text-xs">No image</span>
                  </div>
                )}
                <label className="cursor-pointer">
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    if (file.size > 2 * 1024 * 1024) {
                      toast({ title: "Image too large", description: "Max 2 MB", variant: "destructive" }); return
                    }
                    const reader = new FileReader()
                    reader.onload = () => setForm((f) => ({ ...f, imageUrl: reader.result as string }))
                    reader.readAsDataURL(file)
                  }} />
                  <span className="inline-flex items-center gap-1.5 rounded-lg border px-4 py-2 text-sm font-medium hover:bg-slate-50 transition-colors">
                    <Upload className="h-4 w-4" /> {form.imageUrl ? "Change Image" : "Upload Image"}
                  </span>
                </label>
                <p className="text-xs text-slate-500">JPG, PNG or WebP. Max 2 MB.</p>
              </div>
              {/* Preview card */}
              {form.productName && (
                <div className="rounded-lg border p-4 bg-white">
                  <h4 className="text-sm font-medium text-slate-500 mb-2">Preview</h4>
                  <div className="flex items-center gap-3">
                    {form.imageUrl
                      ? <img src={form.imageUrl} alt="" className="h-12 w-12 rounded-lg object-cover border" />
                      : <div className="h-12 w-12 rounded-lg bg-slate-100 flex items-center justify-center"><Package className="h-6 w-6 text-slate-400" /></div>}
                    <div>
                      <div className="font-medium text-slate-900">{form.productName || "Product name"}</div>
                      <div className="text-xs text-slate-500">{form.unitOfMeasure || "unit"} · {form.canSell ? "Sale" : ""}{form.canUseInProduction ? " · Production" : ""}{form.canUseInternally ? " · Internal" : ""}</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
          <div className="space-y-4">
            {/* Item Purpose — compact inline chips */}
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1.5 block">What will this item be used for?</label>
              <div className="flex flex-wrap gap-2">
                <label className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${form.canSell ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                  <input type="checkbox" checked={form.canSell} onChange={(e) => setForm((f) => ({ ...f, canSell: e.target.checked }))} className="h-3 w-3 rounded border-slate-300 text-blue-600" />
                  <ShoppingCart className="h-3 w-3" /> Sell to Customers
                </label>
                {!isClothing && (
                <label className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${form.canUseInProduction ? "border-amber-300 bg-amber-50 text-amber-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                  <input type="checkbox" checked={form.canUseInProduction} onChange={(e) => setForm((f) => ({ ...f, canUseInProduction: e.target.checked }))} className="h-3 w-3 rounded border-slate-300 text-amber-600" />
                  <Factory className="h-3 w-3" /> Raw Materials (used in Production)
                </label>
                )}
                <label className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${form.canUseInternally ? "border-purple-300 bg-purple-50 text-purple-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                  <input type="checkbox" checked={form.canUseInternally} onChange={(e) => setForm((f) => ({ ...f, canUseInternally: e.target.checked }))} className="h-3 w-3 rounded border-slate-300 text-purple-600" />
                  <Users className="h-3 w-3" /> Use Internally
                </label>
              </div>
              {!form.canSell && !form.canUseInProduction && !form.canUseInternally && (
                <p className="text-xs text-red-500 mt-1">Select at least one purpose.</p>
              )}
            </div>

            {/* Basic Details */}
            <FormSection title="Basic Details" color="indigo">
              <FormField label={isPharmacy ? "Medicine / product name (as on the pack) *" : cw ? cw.nameLabel : "Item name *"} full={true}
                hint={isPharmacy ? "Brand name and strength, so staff pick the right one at the till" : cw ? cw.nameHint : undefined}>
                <Input value={form.productName} onChange={(e) => setForm((f) => ({ ...f, productName: e.target.value }))} maxLength={200}
                  placeholder={isPharmacy ? "e.g. Panadol Extra 500mg Tablets, Amoksiklav 625mg, Coartem 20/120mg" : cw ? cw.namePlaceholder : isCar ? "e.g. Corolla front brake pads, Engine oil 5W-30 (4 L), Floor mats (set)" : "e.g. Maize, Packaging Bags, Rice"} />
              </FormField>
              <FormField label={isPharmacy ? "Item code (your own shelf code)" : cw ? cw.skuLabel : "SKU / Item code"}
                hint={isPharmacy ? "Optional short code you use in the shop, e.g. PAN-500" : cw ? cw.skuHint : "Your own code for this item (optional)"}>
                <Input value={form.sku} onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))} maxLength={60}
                  placeholder={isPharmacy ? "e.g. PAN-500" : cw ? cw.skuPlaceholder : undefined} />
              </FormField>
              <FormField label="Barcode" hint={isPharmacy ? "Scan the barcode on the pack; the till finds the medicine by it" : cw ? cw.barcodeHint : undefined}>
                <Input value={form.barcode} onChange={(e) => setForm((f) => ({ ...f, barcode: e.target.value }))} maxLength={60}
                  placeholder={isPharmacy ? "Scan or type the pack barcode" : cw ? cw.barcodePlaceholder : undefined} />
              </FormField>
              <FormField label={isPharmacy ? "What it is for / notes for staff" : cw ? cw.descLabel : "Description"} full>
                <Textarea rows={2} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder={isPharmacy ? "e.g. For pain and fever. Adults: 2 tablets every 6 hours. Not for children under 12." : cw ? cw.descPlaceholder : "Describe this item (optional)"} />
              </FormField>
              <FormField label={`Category${(formRecognition || companyRecognition) === "DEFERRED" ? " *" : ""}`}>
                <Select value={form.categoryId || "__none__"} onValueChange={async (v) => {
                  if (!v.startsWith(DEFAULT_OPTION_PREFIX)) {
                    setForm((f) => ({ ...f, categoryId: v === "__none__" ? "" : v }))
                    return
                  }
                  // A general category not yet in this company's list: save it, then select it.
                  const name = v.slice(DEFAULT_OPTION_PREFIX.length)
                  try {
                    const created = await createProductCategory({ name })
                    if (created) {
                      setCategories((prev) => [...prev, created])
                      setForm((f) => ({ ...f, categoryId: String(created.genericProductCategoryId) }))
                    }
                  } catch (e: any) { toast({ title: "Could not add category", description: e?.message, variant: "destructive" }) }
                }}>
                  <SelectTrigger><SelectValue placeholder="-- none --" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">-- No category --</SelectItem>
                    {categories.filter((c) => c.isActive).map((c) => (
                      <SelectItem key={c.genericProductCategoryId} value={String(c.genericProductCategoryId)}>{c.name}</SelectItem>
                    ))}
                    {categoryDefaults
                      .filter((name) => !categories.some((c) => c.name.trim().toLowerCase() === name.toLowerCase()))
                      .map((name) => (
                        <SelectItem key={`default-${name}`} value={`${DEFAULT_OPTION_PREFIX}${name}`}>{name}</SelectItem>
                      ))}
                  </SelectContent>
                </Select>
                <div className="flex gap-1.5 mt-1.5">
                  <Input className="h-8 text-xs" placeholder="New category name" value={newCategoryName} onChange={(e) => setNewCategoryName(e.target.value)} />
                  <Button type="button" size="sm" variant="outline" className="h-8 shrink-0 text-xs" disabled={!newCategoryName.trim()} onClick={async () => {
                    try {
                      const created = await createProductCategory({ name: newCategoryName.trim() })
                      if (created) {
                        setCategories((prev) => [...prev, created])
                        setForm((f) => ({ ...f, categoryId: String(created.genericProductCategoryId) }))
                        setNewCategoryName("")
                        toast({ title: `Category "${created.name}" created` })
                      }
                    } catch (e: any) { toast({ title: "Could not create category", description: e?.message, variant: "destructive" }) }
                  }}>
                    <Plus className="h-3 w-3 mr-1" /> Add
                  </Button>
                </div>
              </FormField>
              <FormField label={isPharmacy ? "Smallest unit you sell *" : cw ? cw.unitLabel : `Base stock unit${(formRecognition || companyRecognition) === "DEFERRED" ? " *" : ""}`}
                hint={isPharmacy ? "Tablet, capsule, bottle, tube, sachet… Stock is counted in this unit" : cw ? cw.unitHint : "Pick from the list or type a custom unit below"}>
                <Select value={form.unitOfMeasure || "__none__"} onValueChange={(v) => { setForm((f) => ({ ...f, unitOfMeasure: v === "__none__" ? "" : v })); setUnitSearch("") }}>
                  <SelectTrigger><SelectValue placeholder={isPharmacy ? "e.g. tablet" : cw ? cw.unitPlaceholder : "e.g. kg, piece, litre"} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">— None —</SelectItem>
                    {/* The same unit list as the poultry side (lib/units.ts); a pharmacy's units first. */}
                    {(isPharmacy
                      ? [...PHARMACY_UNITS, ...unitOptions(form.unitOfMeasure).filter((u) => !PHARMACY_UNITS.includes(u.toLowerCase()))]
                      : isClothing
                        ? [...CLOTHING_UNITS, ...unitOptions(form.unitOfMeasure).filter((u) => !CLOTHING_UNITS.includes(u.toLowerCase()))]
                        : isCar
                          ? [...CAR_PART_UNITS, ...unitOptions(form.unitOfMeasure).filter((u) => !CAR_PART_UNITS.includes(u.toLowerCase()))]
                          : unitOptions(form.unitOfMeasure)
                    ).map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                  </SelectContent>
                </Select>
                <div className="flex gap-2 mt-1.5">
                  <Input
                    value={unitSearch}
                    onChange={(e) => setUnitSearch(e.target.value)}
                    placeholder="Or type a custom unit…"
                    maxLength={30}
                    className="text-sm h-8"
                  />
                  {unitSearch.trim() && (
                    <Button type="button" size="sm" className="h-8 shrink-0"
                      onClick={() => {
                        setForm((f) => ({ ...f, unitOfMeasure: unitSearch.trim() }))
                        setUnitSearch("")
                      }}>
                      Use &quot;{unitSearch.trim()}&quot;
                    </Button>
                  )}
                </div>
                {form.unitOfMeasure && !RAW_MATERIAL_UNITS.some((u) => u.toLowerCase() === form.unitOfMeasure.toLowerCase()) && (
                  <p className="text-[11px] text-blue-600 mt-1">Custom unit &quot;{form.unitOfMeasure}&quot; will be added automatically when you save.</p>
                )}
              </FormField>
            </FormSection>

            {/* 528 Clothing: department, grade, size, colour, lowest price, bale switch */}
            {isClothing && form.canSell && (
              <ClothingProductFields
                value={clothForm}
                onChange={(patch) => setClothForm((c) => ({ ...c, ...patch }))}
                onUnit={(u) => setForm((f) => ({ ...f, unitOfMeasure: u }))}
                stockMode={clothMode}
                editingStyleName={clothStyleName}
              />
            )}

            {/* Dynamic: Sale settings */}
            {form.canSell && (
              <FormSection title="Sale Settings" color="blue">
                <FormField label={isPharmacy ? `Price of one ${form.unitOfMeasure || "unit"} *` : cw ? cw.priceLabel : "Selling price *"}>
                  <NumberInput step="0.01" min="0" value={form.sellingPrice} onChange={(e) => setForm((f) => ({ ...f, sellingPrice: e.target.value }))} />
                </FormField>
                <FormField label={`Sales unit${(formRecognition || companyRecognition) === "DEFERRED" ? " *" : ""}`} hint={(formRecognition || companyRecognition) === "DEFERRED" ? "Required for 'Expense when sold' products" : "Unit used when selling (optional, defaults to base unit)"}>
                  <Select value={form.salesUnit || "__none__"} onValueChange={(v) => {
                    setForm((f) => ({ ...f, salesUnit: v === "__none__" ? "" : v }))
                  }}>
                    <SelectTrigger><SelectValue placeholder="e.g. piece" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">— Same as base unit —</SelectItem>
                      {/* The same unit list as the poultry side (lib/units.ts). */}
                      {unitOptions(form.salesUnit).map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <div className="flex gap-1.5 mt-1.5">
                    <Input className="h-8 text-xs" placeholder="New sales unit" maxLength={50} value={newSalesUnit} onChange={(e) => setNewSalesUnit(e.target.value)} />
                    <Button type="button" size="sm" variant="outline" className="h-8 shrink-0 text-xs" disabled={!newSalesUnit.trim()} onClick={async () => {
                      const name = newSalesUnit.trim()
                      setForm((f) => ({ ...f, salesUnit: name }))
                      setNewSalesUnit("")
                      await addSalesUnitToList(name)
                    }}>
                      <Plus className="h-3 w-3 mr-1" /> Add
                    </Button>
                  </div>
                </FormField>
                <FormField label="Wholesale price (optional)">
                  <NumberInput step="0.01" min="0" value={form.wholesalePrice} onChange={(e) => setForm((f) => ({ ...f, wholesalePrice: e.target.value }))} />
                </FormField>
                <FormField label="Retail price (optional)">
                  <NumberInput step="0.01" min="0" value={form.retailPrice} onChange={(e) => setForm((f) => ({ ...f, retailPrice: e.target.value }))} />
                </FormField>
              </FormSection>
            )}

            {/* Dynamic: Production settings */}
            {form.canUseInProduction && (
              <FormSection title="Production Settings" color="amber">
                <FormField label="Purchase / consumption unit" hint="Unit used when purchasing or consuming in production (optional)">
                  <Input value={form.purchaseUnit} onChange={(e) => setForm((f) => ({ ...f, purchaseUnit: e.target.value }))} maxLength={50} placeholder={cw ? cw.purchaseUnitPlaceholder : "e.g. bag"} />
                </FormField>
                <p className="text-xs text-slate-500 col-span-full">Production workflows will be configured in later phases.</p>
              </FormSection>
            )}

            {/* Dynamic: Internal use settings */}
            {form.canUseInternally && !form.canUseInProduction && (
              <FormSection title="Internal Use Settings" color="purple">
                <FormField label="Purchase / consumption unit" hint="Unit used when purchasing or consuming internally (optional)">
                  <Input value={form.purchaseUnit} onChange={(e) => setForm((f) => ({ ...f, purchaseUnit: e.target.value }))} maxLength={50} placeholder={cw ? cw.purchaseUnitPlaceholder : "e.g. bag"} />
                </FormField>
              </FormSection>
            )}

            {/* Pricing (cost always shown) */}
            <FormSection title="Cost & Inventory" color="amber">
              <FormField label={cw ? cw.costLabel : "Cost price *"}>
                <NumberInput step="0.01" min="0" value={form.costPrice} onChange={(e) => setForm((f) => ({ ...f, costPrice: e.target.value }))} />
              </FormField>
              {/* Opening stock is set once, when the item is created (it posts the
                  "Opening stock" movement); the update call has no opening-stock
                  field. So on edit it is shown as saved, read-only. */}
              <FormField
                label={cw ? cw.openingLabel : "Opening stock"}
                hint={editingId ? "Set when the item was created. To change the stock, use Adjust Stock on Inventory." : cw ? cw.openingHint : undefined}
              >
                <NumberInput
                  step="0.01" min="0" value={form.openingStock}
                  disabled={editingId != null}
                  onChange={(e) => setForm((f) => ({ ...f, openingStock: e.target.value }))}
                />
              </FormField>
              <FormField label={cw ? cw.alertLabel : "Low-stock alert at"} hint={cw ? cw.alertHint : undefined}>
                <NumberInput step="0.01" min="0" value={form.minimumStockAlert} onChange={(e) => setForm((f) => ({ ...f, minimumStockAlert: e.target.value }))} />
              </FormField>
            </FormSection>

            {/* 555: costing method -- physical, stocked items only (services never). */}
            {canViewCosting && form.trackInventory && (
              <InventoryCostingSection
                value={formCostMethod}
                onChange={setFormCostMethod}
                companyMethod={companyCostMethod}
                canEdit={canEditCosting}
                isNew={editingId == null}
                recognition={formRecognition}
                onRecognitionChange={setFormRecognition}
                companyRecognition={companyRecognition}
                purposes={{ canSell: form.canSell, canUseInternally: form.canUseInternally, canUseInProduction: form.canUseInProduction }}
              />
            )}

            {/* 701: how this item's stock is identified (stocked items only) */}
            {form.trackInventory && (
              <TrackingMethodSection
                method={trkMethod}
                onMethodChange={setTrkMethod}
                settings={trkSettings}
                onSettingsChange={(patch) => setTrkSettings((t) => ({ ...t, ...patch }))}
                lockedReason={trkSaved?.hasStock
                  ? "This item holds stock, so its tracking method cannot simply be switched. Convert it to give the stock on hand its batches or identifiers."
                  : null}
                identifierLocked={!!trkSaved?.hasUnits}
                onConvert={editingId != null ? () => router.push(`/generic-inventory-units/convert?productId=${editingId}`) : undefined}
              />
            )}

            {/* 515 Pharmacy: medicine details, packs and the opening stock's batch + expiry */}
            {isPharmacy && form.canSell && (
              <PharmacyProductFields
                value={medForm}
                onChange={(patch) => setMedForm((m) => ({ ...m, ...patch }))}
                baseUnit={form.unitOfMeasure}
                isNew={editingId == null}
                productId={editingId}
                openingStock={Number(form.openingStock) || 0}
                shopType={shopType}
              />
            )}


            {/* 676: Product-level tax overrides */}
            <ProductTaxSettings itemType="Product" itemId={editingId} showPurchase={!form.canSell || form.canUseInProduction || form.canUseInternally || true} />

            {/* Advanced (collapsible) */}
            <div>
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors"
              >
                {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                Advanced settings
              </button>
              {showAdvanced && (
                <div className="mt-2 space-y-4">
                  <FormSection title="Status & Tracking" color="slate" columns={1}>
                    <FormField label="Track inventory">
                      <div className="flex items-center gap-3">
                        <Switch checked={form.trackInventory} onCheckedChange={(v) => setForm((f) => ({ ...f, trackInventory: v }))} id="track" />
                        <Label htmlFor="track" className="cursor-pointer text-sm text-slate-600">Uncheck for services or non-stocked items</Label>
                      </div>
                    </FormField>
                    <FormField label="Track expiry date">
                      <div className="flex items-center gap-3">
                        <Switch checked={form.trackExpiry} onCheckedChange={(v) => setForm((f) => ({ ...f, trackExpiry: v, expiryDate: v ? form.expiryDate : "" }))} id="expiry-toggle" />
                        <Label htmlFor="expiry-toggle" className="cursor-pointer text-sm text-slate-600">For perishable items (food, medicine)</Label>
                      </div>
                    </FormField>
                    {form.trackExpiry && (
                      <FormField label="Expiry date">
                        <Input type="date" value={form.expiryDate} onChange={(e) => setForm((f) => ({ ...f, expiryDate: e.target.value }))} />
                      </FormField>
                    )}
                    <FormField label="Active">
                      <div className="flex items-center gap-3">
                        <Switch checked={form.isActive} onCheckedChange={(v) => setForm((f) => ({ ...f, isActive: v }))} id="active" />
                        <Label htmlFor="active" className="cursor-pointer text-sm text-slate-600">Uncheck to hide from lists without deleting</Label>
                      </div>
                    </FormField>
                    <FormField label="Notes">
                      <Textarea rows={2} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
                    </FormField>
                  </FormSection>

                  {editingId && (
                    <FormSection title="Unit conversions" color="teal" columns={1}>
                      {conversions.length > 0 && (
                        <div className="space-y-1.5">
                          {conversions.map((c) => (
                            <div key={c.genericUomConversionId} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm">
                              <span>1 <strong>{c.fromUnit}</strong> = {c.conversionFactor} <strong>{c.toUnit}</strong></span>
                              <button type="button" onClick={() => removeConversion(c.genericUomConversionId)} className="text-slate-400 hover:text-red-500">
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex gap-2 items-end">
                        <div className="flex-1">
                          <Label className="text-xs">From</Label>
                          <Input value={newConv.fromUnit} maxLength={50} onChange={(e) => setNewConv((p) => ({ ...p, fromUnit: e.target.value }))} placeholder={cw ? cw.convFrom : "e.g. basket"} />
                        </div>
                        <div className="flex-1">
                          <Label className="text-xs">To</Label>
                          <Input value={newConv.toUnit} maxLength={50} onChange={(e) => setNewConv((p) => ({ ...p, toUnit: e.target.value }))} placeholder={cw ? cw.convTo : "e.g. tuber"} />
                        </div>
                        <div className="w-24">
                          <Label className="text-xs">Factor</Label>
                          <NumberInput step="0.01" min="0" value={newConv.factor} onChange={(e) => setNewConv((p) => ({ ...p, factor: e.target.value }))} placeholder={cw ? cw.convFactor : "20"} />
                        </div>
                        <Button type="button" variant="outline" size="sm" onClick={addConversion} className="shrink-0">
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      <p className="text-xs text-slate-500">Example: 1 basket = 20 tubers</p>
                    </FormSection>
                  )}
                </div>
              )}
            </div>

          </div>
          )}

          {/* Footer — shared by both tabs */}
          <div className="flex gap-3 justify-end pt-2">
            <Button type="button" onClick={() => setOpen(false)} className="bg-red-600 hover:bg-red-700 text-white">Cancel</Button>
            <Button onClick={onSave} disabled={saving}>
              {saving ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving…</>) : (editingId != null ? "Save changes" : "Create item")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ================================================================= */}
      {/* Item Details Dialog                                                */}
      {/* ================================================================= */}
      <Dialog open={!!detailItem} onOpenChange={(o) => { if (!o) setDetailItem(null) }}>
        <DialogContent className="w-[95vw] max-w-[900px] max-h-[90vh] overflow-y-auto">
          {detailItem && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Package className="w-5 h-5 text-blue-600" /> {detailItem.productName}
                </DialogTitle>
                <DialogDescription>
                  Item #{detailItem.genericProductId} {detailItem.sku ? `· ${detailItem.sku}` : ""}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                {/* Identity & Purposes */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-3">
                    <div>
                      <div className="text-xs text-slate-500 uppercase font-medium">Category</div>
                      <div className="text-sm font-medium">{detailItem.categoryName ?? "—"}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 uppercase font-medium">Description</div>
                      <div className="text-sm">{detailItem.description || "—"}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 uppercase font-medium">Purposes</div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {purposeBadges(detailItem).map((b, i) => (
                          <span key={i} className={`inline-flex text-xs font-medium px-2 py-1 rounded ${b.className}`}>{b.label}</span>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div>
                      <div className="text-xs text-slate-500 uppercase font-medium">Units</div>
                      <div className="text-sm">
                        Base: <strong>{detailItem.unitOfMeasure || "—"}</strong>
                        {detailItem.purchaseUnit && <> · Purchase: <strong>{detailItem.purchaseUnit}</strong></>}
                        {detailItem.salesUnit && <> · Sales: <strong>{detailItem.salesUnit}</strong></>}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 uppercase font-medium">Stock Status</div>
                      <div className="flex items-center gap-2 mt-1">
                        {(() => { const s = stockStatus(detailItem); return <Badge className={`${s.className} hover:${s.className}`}>{s.label}</Badge> })()}
                        {detailItem.trackInventory && (
                          <span className="text-sm font-medium">{detailItem.currentStock.toLocaleString(undefined, { maximumFractionDigits: 3 })} {detailItem.unitOfMeasure}</span>
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 uppercase font-medium">Pricing</div>
                      <div className="text-sm space-y-0.5">
                        <div>Cost: <strong>{fmt(detailItem.costPrice)}</strong></div>
                        {detailItem.canSell && <div>Selling: <strong>{fmt(detailItem.sellingPrice)}</strong></div>}
                        {detailItem.wholesalePrice != null && <div>Wholesale: {fmt(detailItem.wholesalePrice)}</div>}
                        {detailItem.retailPrice != null && <div>Retail: {fmt(detailItem.retailPrice)}</div>}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Activity History */}
                <div className="border-t pt-4 space-y-4">
                  <h3 className="text-sm font-semibold text-slate-700">Activity History</h3>

                  {detailLoading ? (
                    <div className="flex items-center gap-2 text-slate-500 text-sm py-4"><Loader2 className="h-4 w-4 animate-spin" /> Loading history…</div>
                  ) : (
                    <>
                      {/* Stock Movements */}
                      <div>
                        <h4 className="text-xs font-semibold text-slate-600 uppercase mb-2 flex items-center gap-1.5">
                          <Package className="h-3.5 w-3.5" /> Stock Movements ({detailMovements.length})
                        </h4>
                        {detailMovements.length === 0 ? (
                          <p className="text-xs text-slate-400">No stock movements recorded.</p>
                        ) : (
                          <div className="max-h-48 overflow-y-auto border rounded-lg">
                            <table className="w-full text-xs">
                              <thead className="bg-slate-50 sticky top-0">
                                <tr>
                                  <th className="text-left p-2 font-medium text-slate-600">Date</th>
                                  <th className="text-left p-2 font-medium text-slate-600">Type</th>
                                  <th className="text-right p-2 font-medium text-slate-600">Qty</th>
                                  <th className="text-left p-2 font-medium text-slate-600">Reason</th>
                                </tr>
                              </thead>
                              <tbody>
                                {detailMovements.map((m) => (
                                  <tr key={m.genericStockMovementId} className="border-t">
                                    <td className="p-2 whitespace-nowrap">{fmtBusinessDate(m.movementDate)}</td>
                                    <td className="p-2">
                                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                        m.quantity > 0 ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"
                                      }`}>{m.movementType}</span>
                                    </td>
                                    <td className={`p-2 text-right font-mono ${m.quantity > 0 ? "text-emerald-700" : "text-rose-700"}`}>
                                      {m.quantity > 0 ? "+" : ""}{m.quantity.toLocaleString(undefined, { maximumFractionDigits: 3 })}
                                    </td>
                                    <td className="p-2 text-slate-500 truncate max-w-[150px]">{m.reason ?? "—"}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Sales */}
                      {detailItem.canSell && (
                        <div>
                          <h4 className="text-xs font-semibold text-slate-600 uppercase mb-2 flex items-center gap-1.5">
                            <ShoppingCart className="h-3.5 w-3.5" /> Sales ({detailSales.length})
                          </h4>
                          {detailSales.length === 0 ? (
                            <p className="text-xs text-slate-400">No sales found for this item.</p>
                          ) : (
                            <div className="max-h-36 overflow-y-auto border rounded-lg">
                              <table className="w-full text-xs">
                                <thead className="bg-slate-50 sticky top-0">
                                  <tr>
                                    <th className="text-left p-2 font-medium text-slate-600">Date</th>
                                    <th className="text-left p-2 font-medium text-slate-600">Receipt</th>
                                    <th className="text-left p-2 font-medium text-slate-600">Customer</th>
                                    <th className="text-right p-2 font-medium text-slate-600">Total</th>
                                    <th className="text-left p-2 font-medium text-slate-600">Status</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {detailSales.map((s) => (
                                    <tr key={s.genericSaleId} className="border-t">
                                      <td className="p-2 whitespace-nowrap">{fmtBusinessDate(s.saleDate)}</td>
                                      <td className="p-2 font-mono">{s.receiptNumber ?? "—"}</td>
                                      <td className="p-2">{s.customerName ?? "Walk-in"}</td>
                                      <td className="p-2 text-right">{fmt(s.totalAmount)}</td>
                                      <td className="p-2"><Badge variant={s.status === "Approved" ? "default" : "secondary"} className="text-[10px]">{s.status}</Badge></td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Production Records */}
                      {detailItem.canUseInProduction && (
                        <div>
                          <h4 className="text-xs font-semibold text-slate-600 uppercase mb-2 flex items-center gap-1.5">
                            <Factory className="h-3.5 w-3.5" /> Production Records ({detailProduction.length})
                          </h4>
                          {detailProduction.length === 0 ? (
                            <p className="text-xs text-slate-400">No production records found for this item.</p>
                          ) : (
                            <div className="max-h-36 overflow-y-auto border rounded-lg">
                              <table className="w-full text-xs">
                                <thead className="bg-slate-50 sticky top-0">
                                  <tr>
                                    <th className="text-left p-2 font-medium text-slate-600">Date</th>
                                    <th className="text-left p-2 font-medium text-slate-600">Batch</th>
                                    <th className="text-right p-2 font-medium text-slate-600">Qty Produced</th>
                                    <th className="text-right p-2 font-medium text-slate-600">Total Cost</th>
                                    <th className="text-left p-2 font-medium text-slate-600">Status</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {detailProduction.map((r) => (
                                    <tr key={r.genericProductionRecordId} className="border-t">
                                      <td className="p-2 whitespace-nowrap">{fmtBusinessDate(r.productionDate)}</td>
                                      <td className="p-2 font-mono">{r.batchNumber ?? "—"}</td>
                                      <td className="p-2 text-right">{r.quantityProduced.toLocaleString(undefined, { maximumFractionDigits: 3 })}</td>
                                      <td className="p-2 text-right">{fmt(r.totalCost)}</td>
                                      <td className="p-2"><Badge variant={r.status === "Posted" ? "default" : "secondary"} className="text-[10px]">{r.status}</Badge></td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Cost Reconciliation */}
                {detailCostRecon && (detailCostRecon.totalPurchasedCost > 0 || detailCostRecon.totalProducedCost > 0) && (
                  <div className="border-t pt-4">
                    <h3 className="text-sm font-semibold text-slate-700 mb-2">Cost Reconciliation</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div className="rounded-lg bg-blue-50 p-3">
                        <div className="text-blue-600 font-medium">Purchased</div>
                        <div className="text-lg font-bold text-blue-800">{fmt(detailCostRecon.totalPurchasedCost)}</div>
                        <div className="text-blue-600">{detailCostRecon.totalPurchasedQty.toLocaleString()} units</div>
                      </div>
                      <div className="rounded-lg bg-rose-50 p-3">
                        <div className="text-rose-600 font-medium">Sold (COGS)</div>
                        <div className="text-lg font-bold text-rose-800">{fmt(detailCostRecon.soldCost)}</div>
                        <div className="text-rose-600">{detailCostRecon.soldQty.toLocaleString()} units</div>
                      </div>
                      <div className="rounded-lg bg-purple-50 p-3">
                        <div className="text-purple-600 font-medium">Internal Use</div>
                        <div className="text-lg font-bold text-purple-800">{fmt(detailCostRecon.internalUseCost)}</div>
                        <div className="text-purple-600">{detailCostRecon.internalUseQty.toLocaleString()} units</div>
                      </div>
                      <div className="rounded-lg bg-emerald-50 p-3">
                        <div className="text-emerald-600 font-medium">Remaining</div>
                        <div className="text-lg font-bold text-emerald-800">{fmt(detailCostRecon.remainingCostBasis)}</div>
                        <div className="text-emerald-600">{detailCostRecon.remainingQty.toLocaleString()} units</div>
                      </div>
                    </div>
                    {!detailCostRecon.costReconciled && (
                      <p className="text-xs text-amber-600 mt-2">Cost reconciliation drift detected. Run stock reconciliation to resolve.</p>
                    )}
                  </div>
                )}

                {/* Actions */}
                <div className="flex gap-3 justify-end pt-2 border-t">
                  {canViewCosting && detailItem.trackInventory && (
                    <Button variant="outline" onClick={() => setLayersFor(detailItem)}>
                      <Layers className="h-4 w-4 mr-1" /> Cost layers
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => { setDetailItem(null); openEdit(detailItem) }}>
                    <Pencil className="h-4 w-4 mr-1" /> Edit
                  </Button>
                  <Button variant="outline" onClick={() => setDetailItem(null)}>Close</Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      {/* 555: inventory costing dialogs */}
      <CostLayersDialog
        productId={layersFor?.genericProductId ?? null}
        productName={layersFor?.productName}
        unit={layersFor?.unitOfMeasure}
        open={!!layersFor}
        onOpenChange={(v) => { if (!v) setLayersFor(null) }}
      />
      <CostingDefaultsDialog
        open={costingOpen}
        onOpenChange={setCostingOpen}
        canEdit={canEditCosting}
        onSaved={() => { void loadCosting() }}
      />

      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}
        title="Delete item?"
        itemLabel={deleteTarget?.productName}
        description={deleteTarget?.trackInventory && deleteTarget.currentStock > 0
          ? `"${deleteTarget.productName}" has ${deleteTarget.currentStock} units in stock. Backend will refuse if it's tied to sales or purchases — deactivate from the edit form to hide instead.`
          : undefined}
        successTitle="Item deleted"
        errorTitle="Delete failed"
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteGenericProduct(deleteTarget.genericProductId)
            await load()
          }
        }}
      />
    </div>
  )
}
