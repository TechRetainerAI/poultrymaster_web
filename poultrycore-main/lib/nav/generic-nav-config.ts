/**
 * Generic Company desktop nav contents.
 *
 * Mirrors the pattern of water-nav-config.ts: a builder that returns grouped
 * nav items for the top-nav mega menus and the sidebar. The groups adapt based
 * on business type (subscription vs retail) and industry (school, gym, etc.).
 *
 * Items use the MegaMenuItem shape (id + title) for the top-nav mega menus.
 * The sidebar flattens them back to { href, label, icon } via the flat() helper.
 */

import {
  Activity, AlertTriangle, ArrowUpDown, Banknote, BarChart3, Boxes, Building2, CalendarClock, CalendarDays,
  CheckCircle2, ClipboardCheck, Coins, CreditCard, DollarSign, Factory, FileText, Gift, GraduationCap, HandCoins, History, Landmark,
  Hourglass, MapPin, PiggyBank, Package, PackageMinus, Receipt, Repeat, Scale, Settings, Timer, TrendingUp,
  PieChart, ShoppingBag, ShoppingCart, Truck, User, Users, Users2, Wallet, Zap, Cog,
  Briefcase, Columns3, Link2, FolderPlus, Tag, Pill, ClipboardList, Shirt, PackageOpen, Car, PackagePlus, Handshake,
  Smartphone, Wrench, Shield, ArrowLeftRight, UserPlus, ArrowDownCircle, ArrowUpCircle, FileSignature,
  BookOpen, Cake, Scissors, Sparkles, Hammer, Apple, CarFront, Ruler, WashingMachine, Laptop,
  Clock, CalendarCheck, Armchair, Palette, HardHat, Sprout, FileSearch, Droplets, Milestone,
  KanbanSquare, ClipboardPlus, Calculator, Sun,
  ScanSearch,
  Layers, Gauge, Ship, ListTodo,
} from "lucide-react"
import type { MegaMenuGroup, MegaMenuItem, NavItem as RailItem } from "./nav-model"
import { SOFTWARE_PAGES } from "./software-pages"

/** Phase 4: which Car Dealership pages this company uses (cache written by useCarSettings). */
function readCarUses(): { enabled?: boolean; import?: boolean; reservations?: boolean; consignment?: boolean } {
  if (typeof window === "undefined") return {}
  try {
    const farmId = window.localStorage.getItem("farmId")
    const raw = farmId ? window.localStorage.getItem(`vc_car_uses:${farmId}`) : null
    return raw ? JSON.parse(raw) : {}
  } catch { return {} }
}
import { quickLinkCatalogue, resolveQuickLinks, type CustomisableNav } from "./quick-links"
import type { GenericModulesResult } from "@/hooks/use-generic-modules"
import type { UserPermissions } from "@/hooks/use-permissions"
import { isFinancialNavItemVisible } from "@/lib/utils/financial-nav-access"
import { applyPageAccess, legacyGate } from "@/lib/iam/nav-access"
import { REPORT_CATEGORIES, visibleReports, type ReportCategory } from "@/lib/generic/report-catalog"

export interface GenericNavConfig {
  billing: MegaMenuGroup[]
  salesOrStudents: MegaMenuGroup[]
  catalog: MegaMenuGroup[]
  expenses: MegaMenuGroup[]
  money: MegaMenuGroup[]
  people: MegaMenuGroup[]
  school: MegaMenuGroup[]
  reports: MegaMenuGroup[]
  setup: MegaMenuGroup[]
  admin: MegaMenuGroup[]
}

/** Shorthand to build a MegaMenuItem from an href and label. */
function item(href: string, title: string, icon: MegaMenuItem["icon"], visible?: boolean): MegaMenuItem {
  return { id: href, title, icon, href, ...(visible === false ? { visible: false } : {}) }
}

/** Filter out items where visible === false. */
function gated(items: MegaMenuItem[]): MegaMenuItem[] {
  return items.filter((i) => i.visible !== false)
}

/** Report menu icons: by report where one says more, else by category. */
const REPORT_ICONS: Record<string, MegaMenuItem["icon"]> = {
  "/generic-reports/period-pnl": DollarSign,
  "/generic-reports/cash-summary": Wallet,
  "/generic-reports/expenses-by-category": PieChart,
  "/generic-reports/cash-accounts": Landmark,
  "/generic-reports/money-movement": ArrowUpDown,
  "/generic-reports/closing-report": FileText,
  "/generic-financial-activity": Activity,
  "/generic-reports/sales-by-product": ShoppingCart,
  "/generic-reports/sales-by-customer": Users,
  "/generic-reports/customer-balance": Scale,
  "/generic-reports/collections": HandCoins,
  "/generic-reports/invoice-aging": Hourglass,
  "/generic-reports/customer-orders": ClipboardList,
  "/generic-reports/order-aging": Clock,
  "/generic-reports/delivery-report": Truck,
  "/generic-reports/internal-consumption": PackageMinus,
  "/generic-reports/restock-forecast": TrendingUp,
  "/generic-reports/inventory-reconciliation": CheckCircle2,
  "/generic-projects/compare": Columns3,
  "/generic-reports/project-profitability": TrendingUp,
  "/generic-reports/budget-vs-actual": PiggyBank,
  "/generic-reports/contract-billing": FileText,
  "/generic-reports/project-cash-flow": Wallet,
  "/generic-reports/purchases-by-supplier": Truck,
  "/generic-reports/purchases-by-product": ShoppingCart,
  "/generic-reports/additional-inventory-costs": Package,
  "/generic-reports/product-variants": Layers,
  "/generic-reports/stock-ledger": History,
  "/generic-reports/stock-adjustments": PackageMinus,
  "/generic-reports/payroll-summary": Banknote,
  "/generic-reports/employee-loans": HandCoins,
  "/generic-reports/loans": Landmark,
  "/generic-reports/asset-register": Building2,
  "/generic-reports/supplier-payments": CreditCard,
  "/generic-reports/balance-sheet": Scale,
  "/generic-reports/sale-returns": ArrowLeftRight,
  "/generic-reports/discounts": Tag,
  "/generic-reports/tax-collected": Receipt,
  "/generic-reports/tax-paid": Receipt,
  "/generic-reports/mrr": TrendingUp,
  "/generic-reports/customer-payments": CreditCard,
  "/generic-reports/unpaid-customers": AlertTriangle,
  "/generic-reports/break-even": Scale,
  "/generic-crop-production/reports": Sprout,
}
const CATEGORY_ICONS: Record<ReportCategory, MegaMenuItem["icon"]> = {
  money: BarChart3, sales: ShoppingCart, purchases: Truck, stock: Boxes, projects: Briefcase,
  people: Users2, tax: Calculator, subscription: Repeat, partnership: Handshake, industry: BarChart3,
}

function buildGenericNavConfigUnfiltered(modules: GenericModulesResult, permissions?: UserPermissions): GenericNavConfig {
  const { showNew, labels, isSubscriptionBusiness: isSub, industry } = modules
  // A Cleaning service company sits on the subscription template, which switches the stock
  // pages off when the company is created (migration 242). The cleaning jobs use them (service
  // menu, supplies, internal use), and the user wants the same Generic menus every other type
  // has (17 Dec), so for Cleaning service they always show. A software company is on the same template and
  // gets the same (25 Dec): its Catalog & Stock reads like Pharmacy's and Car dealership's.
  const ALWAYS_STOCK_KEYS = ["enableProducts", "enableInventory", "enableStockAdjustments", "enableInternalUse", "enablePurchases"]
  const showExisting: GenericModulesResult["showExisting"] = (key) =>
    ((industry === "CleaningService" || industry === "SaaS") && ALWAYS_STOCK_KEYS.includes(key as string)) || modules.showExisting(key)
  const isSchool = industry === "School"
  const { featureAccess, isAdmin } = permissions ?? { featureAccess: {} as any, isAdmin: true }
  /** Gate a nav item on financial permissions. Admins always pass. No permissions = show all. */
  const canSee = (href: string) => !permissions || isFinancialNavItemVisible(href, featureAccess, isAdmin)

  // ---- Billing / Subscriptions ----
  const billing: MegaMenuGroup[] = showNew("enableSubscriptions") ? [{
    key: "billing",
    label: isSchool ? "Fees & Billing" : isSub ? "Billing" : "Subscriptions",
    items: [
      item("/generic-service-plans", labels.planPlural,         Repeat),
      item("/generic-subscriptions", labels.subscriptionPlural, CalendarClock),
      item("/generic-billing-runs",  "Billing runs",            Receipt),
      item("/generic-coupons",       "Coupons",                 Tag),
      ...(showNew("enableInvoices")
        ? [item("/generic-invoices", labels.invoicePlural, FileText)]
        : []),
    ],
  }] : []

  // ---- Sales / Students & Payments ----
  const salesOrStudents: MegaMenuGroup[] = [{
    key: "sales",
    label: isSub ? `${labels.customerPlural} & Payments` : "Sales",
    items: gated([
      ...(!isSub ? [item("/generic-customer-orders", "Customer Orders", ClipboardList, canSee("/generic-customer-orders"))] : []),
      ...(!isSub ? [item("/generic-sales", "Sales", ShoppingCart, canSee("/generic-sales"))] : []),
      // Invoices appear here for all company types when enabled (independent of subscriptions).
      // Subscription businesses also see it under the Billing group for convenience.
      ...(showNew("enableInvoices") && !isSub
        ? [item("/generic-invoices", labels.invoicePlural, FileText, canSee("/generic-invoices"))]
        : []),
      // Customers live under Setup > Finance only.
      item("/generic-customer-payments", labels.paymentPlural,  CreditCard, canSee("/generic-customer-payments")),
      ...(showNew("enableCustomerBalances")
        ? [item("/generic-customer-balances", labels.customerBalance, Scale, canSee("/generic-customer-balances"))]
        : []),
      item("/generic-customer-credits", "Customer Credits", Gift, canSee("/generic-customer-credits")),
    ]),
  }]

  // ---- Catalog / Stock ----
  // Split into two groups so the mega-menu renders as two columns with headers,
  // matching the poultry Operations panel pattern.
  const catalog: MegaMenuGroup[] = []
  // ---- Pharmacy (515) ----
  // Only for a business whose industry template is Pharmacy, first in Operations.
  if (industry === "Pharmacy") {
    catalog.push({
      key: "catalog-pharmacy",
      label: "Pharmacy",
      items: [
        item("/generic-pharmacy-pos",     "Pharmacy till / counter", ShoppingCart),
        item("/generic-medicines",        "Medicines",        Pill),
        item("/generic-batches",          "Batches & expiry", Boxes),
        item("/generic-prescriptions",    "Prescriptions",    ClipboardList),
        item("/generic-pharmacy-reports", "Pharmacy reports", BarChart3),
      ],
    })
  }
  // ---- Clothing & shoes (528) ----
  // Only for a business whose industry template is Clothing, first in Operations.
  if (industry === "Clothing") {
    catalog.push({
      key: "catalog-clothing",
      label: "Clothing & shoes",
      items: [
        item("/generic-clothing-pos",     "Clothing till / counter", ShoppingCart),
        item("/generic-clothing-styles",  "Styles & sizes",   Shirt),
        item("/generic-clothing-bales",   "Bales (bills)",    PackageOpen),
        item("/generic-clothing-reports", "Clothing reports", BarChart3),
      ],
    })
  }
  // ---- Car Dealership Management (553, Phase 4) ----
  // Pages the dealership switched off in Dealership settings (importing, reservations, consignment) are
  // hidden; the cache is written by useCarSettings. Unknown = show them.
  const carUses = readCarUses()
  if (industry === "CarDealership" && carUses.enabled !== false) {
    catalog.push({
      key: "catalog-cars",
      label: "Car Dealership Management",
      items: [
        item("/generic-cars/overview",     "Dealership Overview",       Gauge),
        item("/generic-cars/sell",         "Car Sales Counter",         ShoppingCart),
        item("/generic-cars",              "Vehicle Stock",             Car),
        item("/generic-cars/buy",          "Buy / Receive Vehicles",    PackagePlus),
        ...(carUses.import !== false ? [item("/generic-cars/importation", "Importation & Preparation", Ship)] : []),
        ...(carUses.reservations !== false ? [item("/generic-cars/reservations", "Reservations & Deposits", CalendarClock)] : []),
        ...(carUses.consignment !== false ? [item("/generic-cars/consignment", "Consignment Management", Handshake)] : []),
        item("/generic-cars/reports",      "Car Reports",               BarChart3),
        item("/generic-cars/settings",     "Dealership Settings",       Cog),
      ],
    })
  }
  // ---- Phone & electronics shop (553) ----
  if (industry === "ElectronicsShop") {
    catalog.push({
      key: "catalog-electronics",
      label: "Phone & electronics",
      items: [
        item("/generic-electronics-devices",      "Device inventory",   Smartphone),
        item("/generic-electronics-repairs",      "Repairs",            Wrench),
        item("/generic-electronics-warranty",     "Warranty tracker",   Shield),
        item("/generic-electronics-trade-ins",    "Trade-ins",          ArrowLeftRight),
        item("/generic-electronics-installments", "Installments",       CreditCard),
        item("/generic-electronics-history",      "Customer history",   Users2),
        item("/generic-electronics-reports",      "Electronics reports", BarChart3),
      ],
    })
  }
  // ---- Wholesaler / distributor (555) ----
  if (industry === "Wholesaler") {
    catalog.push({
      key: "catalog-wholesaler",
      label: "Wholesale & distribution",
      items: [
        item("/generic-wholesaler-pricing",   "Price tiers",         Tag),
        item("/generic-wholesaler-returns",   "Goods returns",       Repeat),
        item("/generic-wholesaler-reps",      "Reps & territories",  Users2),
        item("/generic-wholesaler-loadouts",  "Van sales / load-outs", Truck),
        item("/generic-wholesaler-reorder",   "Reorder suggestions", Boxes),
        item("/generic-wholesaler-reports",   "Wholesaler reports",  BarChart3),
      ],
    })
  }
  // ---- Bakery (556) ----
  if (industry === "Bakery") {
    catalog.push({
      key: "catalog-bakery",
      label: "Bakery operations",
      items: [
        item("/generic-bakery-recipes",    "Recipes & costing",  BookOpen),
        item("/generic-bakery-production", "Daily production",   Factory),
        item("/generic-bakery-orders",     "Custom orders",      Cake),
        item("/generic-bakery-waste",      "Waste log",          AlertTriangle),
        item("/generic-bakery-reports",    "Bakery reports",     BarChart3),
      ],
    })
  }
  // ---- Grocery / mini-mart (557) ----
  if (industry === "Grocery") {
    catalog.push({
      key: "catalog-grocery",
      label: "Grocery operations",
      items: [
        item("/generic-grocery-expiry",     "Expiry tracker",     Timer),
        item("/generic-grocery-promotions", "Promotions & deals", Tag),
        item("/generic-grocery-stocktake",  "Stock take",         ClipboardCheck),
        item("/generic-grocery-shrinkage",  "Shrinkage log",      AlertTriangle),
        item("/generic-grocery-reorder",    "Quick reorder",      Repeat),
        item("/generic-grocery-reports",    "Grocery reports",    BarChart3),
      ],
    })
  }
  // ---- Barbershop (561) ----
  if (industry === "Barbershop") {
    catalog.push({
      key: "catalog-barbershop",
      label: "Barbershop",
      items: [
        item("/generic-barbershop-services",     "Services & Pricing",  Scissors),
        item("/generic-barbershop-appointments",  "Appointments",       CalendarCheck),
        item("/generic-barbershop-walkins",       "Walk-in Queue",      Armchair),
        item("/generic-barbershop-reports",       "Barbershop reports", BarChart3),
      ],
    })
  }
  // ---- Salon (561) ----
  if (industry === "Salon") {
    catalog.push({
      key: "catalog-salon",
      label: "Salon & beauty",
      items: [
        item("/generic-salon-treatments",   "Treatments & Pricing", Sparkles),
        item("/generic-salon-appointments",  "Appointments",        CalendarCheck),
        item("/generic-salon-stylists",      "Stylists",            Users2),
        item("/generic-salon-reports",       "Salon reports",       BarChart3),
      ],
    })
  }
  // ---- Garage workshop (616): job cards for cars and motorbikes, board first ----
  if (industry === "AutoRepair") {
    catalog.push({
      key: "catalog-garage",
      label: "Garage workshop",
      items: [
        item("/generic-garage",          "Job board",          KanbanSquare),
        item("/generic-garage/new",      "Check in a vehicle", ClipboardPlus),
        item("/generic-garage/vehicles", "Vehicles",           Car),
        item("/generic-garage/reports",  "Garage reports",     BarChart3),
        item("/generic-pos",             "Walk-in counter",    ShoppingCart),
        item("/generic-garage/settings", "Garage settings",    Cog),
      ],
    })
  }
  // ---- Cleaning service (678): bookings and jobs, schedule first ----
  if (industry === "CleaningService") {
    catalog.push({
      key: "catalog-cleaning",
      label: "Cleaning jobs",
      items: [
        item("/generic-cleaning",          "Schedule",          CalendarDays),
        item("/generic-cleaning/new",      "New booking",       ClipboardPlus),
        item("/generic-cleaning/sites",    "Clients' places",   MapPin),
        // What a cleaning job draws on: the services it sells, the supplies it uses.
        item("/generic-products",          "Service menu",      ShoppingBag),
        item("/generic-inventory",         "Cleaning supplies", Boxes),
        item("/generic-internal-use",      "Supplies used",     PackageMinus),
        item("/generic-cleaning/reports",  "Cleaning reports",  BarChart3),
        item("/generic-cleaning/settings", "Cleaning settings", Cog),
      ],
    })
  }
  // ---- Auto repair (562) ----
  if (industry === "AutoRepair") {
    catalog.push({
      key: "catalog-autorepair",
      label: "Auto repair",
      items: [
        item("/generic-autorepair-jobs",     "Job Cards",           Wrench),
        item("/generic-autorepair-parts",    "Parts Tracker",       Cog),
        item("/generic-autorepair-reports",  "Repair reports",      BarChart3),
      ],
    })
  }
  // ---- SaaS / software company (735) ----
  // One section, first in Operations, like Pharmacy and Car dealership (pages: lib/nav/software-pages.ts).
  if (industry === "SaaS") {
    catalog.push({
      key: "catalog-software",
      label: "SaaS / Software",
      items: SOFTWARE_PAGES.map((p) => item(p.href, p.label, p.icon)),
    })
  }
  // ---- Tailor: fashion studio (693), beside the 562 Tailoring group ----
  if (industry === "Tailor") {
    catalog.push({
      key: "catalog-fashion",
      label: "Fashion studio",
      items: [
        item("/generic-fashion",          "Workshop",               KanbanSquare),
        item("/generic-fashion/new",      "New order",              ClipboardPlus),
        item("/generic-fashion/fabrics",  "Fabrics",                Scissors),
        item("/generic-fashion/clients",  "Clients & measurements", Ruler),
        item("/generic-fashion/reports",  "Fashion reports",        BarChart3),
        item("/generic-fashion/settings", "Fashion settings",       Settings),
      ],
    })
  }
  // ---- Tailor (562) ----
  if (industry === "Tailor") {
    catalog.push({
      key: "catalog-tailor",
      label: "Tailoring",
      items: [
        item("/generic-tailor-orders",        "Custom Orders",      Ruler),
        item("/generic-tailor-measurements",  "Measurements",       ClipboardList),
        item("/generic-tailor-reports",       "Tailor reports",     BarChart3),
      ],
    })
  }
  // ---- Laundry (563) ----
  if (industry === "Laundry") {
    catalog.push({
      key: "catalog-laundry",
      label: "Laundry",
      items: [
        item("/generic-laundry-tickets",  "Tickets",           WashingMachine),
        item("/generic-laundry-pricing",  "Service Pricing",   Tag),
        item("/generic-laundry-reports",  "Laundry reports",   BarChart3),
      ],
    })
  }
  // ---- Freelancer (563) ----
  if (industry === "Freelancer") {
    catalog.push({
      key: "catalog-freelancer",
      label: "Freelance work",
      items: [
        item("/generic-freelancer-projects",    "Projects",       Laptop),
        item("/generic-freelancer-timelog",      "Time Tracking",  Clock),
        item("/generic-freelancer-milestones",   "Milestones",    Milestone),
        item("/generic-freelancer-reports",      "Freelance reports", BarChart3),
      ],
    })
  }
  // ---- Hardware shop (564) ----
  if (industry === "HardwareShop") {
    catalog.push({
      key: "catalog-hardware",
      label: "Hardware shop",
      items: [
        item("/generic-hardware-quotes",         "Project Quotes",    FileSearch),
        item("/generic-hardware-rentals",        "Tool Rental",       HardHat),
        item("/generic-hardware-specialorders",  "Special Orders",    Package),
        item("/generic-hardware-reports",        "Hardware reports",  BarChart3),
      ],
    })
  }
  // ---- Produce seller (564) ----
  if (industry === "ProduceSeller") {
    catalog.push({
      key: "catalog-produce",
      label: "Produce & farm",
      items: [
        item("/generic-produce-harvest",       "Harvest Log",        Sprout),
        item("/generic-produce-marketprices",   "Market Pricing",    TrendingUp),
        item("/generic-produce-spoilage",       "Spoilage Tracker",  AlertTriangle),
        item("/generic-produce-reports",        "Produce reports",   BarChart3),
      ],
    })
  }
  const catalogStockItems: MegaMenuItem[] = [
    ...(showExisting("enableProducts")
      ? [item("/generic-products", industry === "CarDealership" ? "Products" : "Products & Services", ShoppingBag)] : []),
    ...(showExisting("enableInventory")
      ? [item("/generic-inventory", "Inventory & Purchases", Boxes)] : []),
    ...(showExisting("enableStockAdjustments")
      ? [item("/generic-inventory?tab=adjustments", "Stock adjustments", Boxes)] : []),
    ...(showExisting("enableInventory")
      ? [item("/generic-stock-movements", "Stock Movements", ArrowUpDown)] : []),
    ...(showExisting("enableInventory")
      ? [item("/generic-inventory-units", "Batches & Individual Items", Boxes)] : []),
    ...(showExisting("enableProducts")
      ? [item("/generic-product-tracker", "Product Tracker", History)] : []),
    // Purchases sit with the stock they buy (Report 40, Part 3: they left the
    // Expenses column, which now lists exactly Poultry's Expenses rows).
    ...(showExisting("enablePurchases")
      ? [item("/generic-inventory?tab=purchases", "Purchases", Package)] : []),
    ...(showExisting("enablePurchases")
      ? [item("/generic-purchases/new", "Record Purchase", ShoppingCart)] : []),
    item("/generic-loss-records", "Loss & Damage", AlertTriangle),
  ]
  const catalogLogisticsItems: MegaMenuItem[] = [
    item("/generic-deliveries", "Deliveries", Truck),
    item("/generic-drivers", "Drivers", Users2),
    item("/generic-vehicles", "Vehicles", Car),
    item("/generic-routes", "Routes", MapPin),
  ]
  if (catalogStockItems.length > 0) {
    catalog.push({ key: "catalog-stock", label: "Catalog & Stock", items: catalogStockItems })
  }
  if (catalogLogisticsItems.length > 0) {
    catalog.push({ key: "catalog-logistics", label: "Logistics", items: catalogLogisticsItems })
  }
  // 482: Projects & Contracts -- Operations, only when the company turned it on.
  // A NEW item, so showNew: hidden while settings load and for every company
  // that has not chosen it.
  if (showNew("enableProjects")) {
    const projectItems = gated([
      item("/generic-projects",         "Projects & Contracts",      Briefcase, canSee("/generic-projects")),
      item("/generic-projects/new",     "New project / contract",    FolderPlus, canSee("/generic-projects/new")),
      item("/generic-projects/compare", "Compare projects",          Columns3, canSee("/generic-projects/compare")),
      item("/generic-projects/link",    "Link older transactions",   Link2, canSee("/generic-projects/link")),
    ])
    if (projectItems.length > 0) catalog.push({ key: "catalog-projects", label: "Projects & Contracts", items: projectItems })
  }
  // Crop Production (668) — production cycles, costs, harvests
  if (showNew("enableCropProduction")) {
    catalog.push({ key: "catalog-crop", label: "Crop Production", items: gated([
      item("/generic-crop-production",          "Production Overview", Sprout),
      item("/generic-crop-production/cycles",   "Production Cycles",  Milestone),
      item("/generic-crop-production/costs",    "Production Costs",   DollarSign),
      item("/generic-produce-harvest",          "Harvest Log",        Sprout),
      item("/generic-produce-marketprices",     "Market Prices",      TrendingUp),
      item("/generic-produce-spoilage",         "Spoilage & Losses",  AlertTriangle),
      item("/generic-crop-production/reports",  "Production Reports", BarChart3),
    ]) })
  }

  // Tax Management — in Operations so it's accessible alongside day-to-day work
  if (showNew("enableTax")) {
    catalog.push({ key: "catalog-tax", label: "Tax", items: gated([
      item("/generic-tax-management", "Tax Management", Calculator, canSee("/generic-financial-activity")),
      item("/generic-tax-settings",   "Tax Settings",   Settings, canSee("/generic-financial-settings")),
    ]) })
  }

  // ---- Expenses ----
  // Report 40, Part 3: the same rows, names and order as Poultry's Expenses
  // column (lib/nav/poultry-nav-config.ts salesMoney "expenses"). Suppliers live
  // in Setup > Finance and Purchases with the stock, as on Poultry.
  const expenses: MegaMenuGroup[] = [{
    key: "expenses",
    label: isSub ? "Expenses & Vendors" : "Expenses",
    items: gated([
      item("/generic-expenses",          "Expenses",          DollarSign, canSee("/generic-expenses")),
      item("/generic-supplier-payments", isSub ? "Vendor Payments" : "Supplier Payments", Receipt, canSee("/generic-supplier-payments")),
      ...(showExisting("enableSupplierBalances")
        ? [item("/generic-supplier-balances", isSub ? "Vendor Balances" : "Supplier Balances", Truck, canSee("/generic-supplier-balances"))]
        : []),
      item("/generic-supplier-credits",  isSub ? "Vendor Credits & Advances" : "Supplier Credits & Advances", Wallet, canSee("/generic-supplier-credits")),
      ...(showExisting("enableInternalUse")
        ? [item("/generic-internal-use", "Internal Use", PackageMinus)] : []),
      item("/generic-payroll",           "Payroll",           Banknote, canSee("/generic-payroll")),
      item("/generic-employee-loans",    "Employee Loans & Advances", HandCoins, canSee("/generic-employee-loans")),
      item("/generic-employee-credit",   "Employee Credit",   PiggyBank, canSee("/generic-employee-credit")),
      item("/generic-deferred-costs",    "Deferred inventory cost", Hourglass, canSee("/generic-deferred-costs")),
      item("/generic-assets",            "Capital Investments/Assets", Building2, canSee("/generic-assets")),
      // Poultry files Recurring Expenses under Tools; Generic has no Tools menu.
      ...(showExisting("enableRecurringExpenses")
        ? [item("/recurring-expenses", "Recurring Expenses", Repeat, canSee("/recurring-expenses"))]
        : []),
    ]),
  }]

  // ---- Money ----
  const money: MegaMenuGroup[] = [{
    key: "money",
    label: "Money",
    items: gated([
      item("/generic-cash-flow",             "Cash Flow",              Wallet, canSee("/generic-cash-flow")),
      item("/generic-financial-activity",    "Financial Activity",     Activity, canSee("/generic-financial-activity")),
      // 628: Transaction Impact Explorer -- each record is gated server-side by its own permission.
      item("/transaction-impact",            "Transaction Impact",     ScanSearch, true),
      item("/generic-profit-loss",           "Profit & Loss",          TrendingUp, canSee("/generic-profit-loss")),
      ...(showNew("enableTax") ? [item("/generic-tax-management", "Tax Management", Calculator, canSee("/generic-financial-activity"))] : []),
      ...(showExisting("enableCashAccounts") ? [
        item("/generic-cash",                "Cash Accounts",    Wallet, canSee("/generic-cash")),
        item("/generic-cash-transfers",      "Cash transfers",     Activity, canSee("/generic-cash-transfers")),
        item("/generic-cash-reconciliation", "Reconciliation",     Scale, canSee("/generic-cash-reconciliation")),
      ] : []),
      item("/generic-daily-closings", "Daily Closing",                       FileText, canSee("/generic-daily-closings")),
      item("/generic-owner-money",    isSub ? "Owner funds" : "Owner money", Wallet, canSee("/generic-owner-money")),
      item("/generic-loans",          "Loans (Financing)",                   Landmark, canSee("/generic-loans")),
    ]),
  }]
  // 545 + Phase 5: Partnership & Capital gets its own group (like Projects &
  // Contracts) -- a NEW module, so showNew (hidden while settings load and for
  // every company that has not chosen it). Every row opens the one Partners &
  // Capital page on a tab, or one of its existing dialogs: no duplicate pages.
  if (showNew("enablePartnerships")) {
    const p = canSee("/generic-partners")
    const partnerItems = gated([
      item("/generic-partners",                         "Partners & Capital",      Handshake, p),
      item("/generic-partners?tab=accounts",            "Partner accounts",        Users, p),
      item("/generic-partners?tab=partners&action=register", "Register partner",   UserPlus, p),
      item("/generic-partners?action=contribution",     "Record contribution",     ArrowDownCircle, p),
      item("/generic-partners?action=withdrawal",       "Record withdrawal",       ArrowUpCircle, p),
      item("/generic-partners?tab=agreements",          "Profit agreements",       FileSignature, p),
      item("/generic-partners?tab=sharing",             "Profit sharing",          PieChart, p),
      // 586: allocation runs are a Formal-sharing workflow; hidden under Automatic (and while unknown)
      item("/generic-partners?tab=allocations",         "Profit allocations",      ClipboardCheck, p && modules.partnerSharingMode === "FORMAL"),
      item("/generic-partners?tab=distributions",       "Profit distributions",    Banknote, p),
      item("/generic-partners/compare",                 "Compare partners",        Columns3, p),
      item("/generic-partners?tab=statements",          "Partner statements",      FileText, p),
      item("/generic-partners/link",                    "Link older transactions", Link2, p),
    ])
    if (partnerItems.length > 0) money.push({ key: "money-partners", label: "Partnership & Capital", items: partnerItems })
  }

  // ---- People / Staff ----
  // Only show when staff payments are explicitly enabled in module settings.
  // A solo yam seller can turn this off in Settings to hide the section.
  // Employee Management (757) brings the section too. Everything of it is in one group of its own (760), and only while
  // it is on: My day, the team's tasks, the board, the reports, attendance and its settings.
  const hasStaff = Boolean(modules.settings?.enableStaffPayments) || isSchool || Boolean(modules.workOn)
  // canSee only knows the money pages; this asks the page's own permission.
  const mayOpen = (href: string) => !permissions || permissions.canOpen(href)
  const management: MegaMenuGroup[] = modules.workOn ? [{
    key: "people-management",
    label: "Employee Management",
    items: gated([
      item("/generic-my-day", "My day", Sun),
      ...(modules.leadsTeam ? [item("/generic-team-tasks", "Team tasks", ListTodo)] : []),
      // 761: everybody's, with only their own tasks for an employee.
      ...(modules.workTasks ? [item("/generic-task-board", "Task board", KanbanSquare)] : []),
      // Without tasks only the owner and admins read other people's reports.
      item("/generic-team-reports", modules.leadsTeam || (!modules.workTasks && isAdmin) ? "Team reports" : "Reports", ClipboardCheck),
      item("/generic-attendance", "Attendance", Activity),
      ...(!permissions || isAdmin ? [item("/generic-business-features#employee-management", "Work settings", Settings)] : []),
    ]),
  }] : []
  const people: MegaMenuGroup[] = hasStaff ? [
    ...management,
    {
      key: "people-team",
      label: isSchool ? "Staff" : "Team",
      items: gated([
        item("/generic-staff",      "Staff",  Users2),
        ...(modules.workOn ? [] : [item("/generic-attendance", "Attendance", Activity)]),
      ]),
    },
    // Payroll and Employee Loans & Advances moved to Expenses (as on Poultry,
    // Report 40 Part 3); only the staff payments page is left here.
    ...(showExisting("enableStaffPayments") ? [{
      key: "people-payroll",
      label: "Payments",
      items: gated([
        item("/generic-staff-payments", isSchool ? "Staff payments" : "Employee payments", Banknote, canSee("/generic-staff-payments")),
      ]),
    }] : []),
  ] : []

  // ---- School ----
  const school: MegaMenuGroup[] = isSchool ? [{
    key: "school",
    label: "School",
    items: [
      item("/generic-classes",            "Classes",            GraduationCap),
      item("/generic-terms",              "Academic Terms",     CalendarDays),
      item("/generic-student-attendance", "Student Attendance", ClipboardCheck),
    ],
  }] : []

  // ---- Reports ----
  // Built from the same catalogue as the Reports home (lib/generic/report-catalog),
  // so the menu and the page list the same reports and cannot drift apart. One
  // group per category; the partner reports share one entry.
  const reportCtx = {
    showNew: (k: string) => showNew(k as any),
    showExisting: (k: string) => showExisting(k as any),
    isSubscriptionBusiness: isSub,
    industry,
  }
  const reportGate = (href: string) => {
    const path = href.split("?")[0]
    if (path.startsWith("/generic-reports/partnership")) return canSee("/generic-reports/partnership")
    return canSee(path.startsWith("/generic-reports") ? "/generic-reports" : path)
  }
  const visible = visibleReports(labels, reportCtx)
  const reports: MegaMenuGroup[] = REPORT_CATEGORIES.map((c) => {
    const entries = visible.filter((e) => e.category === c.key)
    // The fifteen partner reports share one entry; their own page switches between them.
    const items = c.key === "partnership"
      ? (entries.length ? [item("/generic-reports/partnership", "Partnership reports", Handshake, reportGate("/generic-reports/partnership"))] : [])
      : entries.map((e) => item(e.href, e.menuTitle ?? e.title, REPORT_ICONS[e.href] ?? CATEGORY_ICONS[c.key], reportGate(e.href)))
    return { key: `reports-${c.key}`, label: c.label, items: gated(items) }
  }).filter((g) => g.items.length > 0)

  // ---- Setup ----
  // Mirrors the poultry Setup menu: Company, Finance, Delivery, People.
  const setup: MegaMenuGroup[] = [
    {
      key: "setup-company",
      label: "Company",
      items: gated([
        item("/generic-setup",              "Business Profile",  Settings, canSee("/generic-setup")),
        item("/generic-business-features",  "Business Features", Zap, canSee("/generic-business-features")),
        item("/generic-settings",           "Settings",          Cog, canSee("/generic-settings")),
        // 554: a car dealership's own setup form.
        ...(industry === "CarDealership"
          ? [item("/generic-cars/settings", "Dealership settings", Car, canSee("/generic-cars/settings"))] : []),
        // 616: a garage's own setup form.
        ...(industry === "AutoRepair"
          ? [item("/generic-garage/settings", "Garage settings", Wrench, canSee("/generic-garage/settings"))] : []),
        // 678: a cleaning company's own setup form.
        ...(industry === "CleaningService"
          ? [item("/generic-cleaning/settings", "Cleaning settings", Sparkles, canSee("/generic-cleaning/settings"))] : []),
        // 735: a software company's own setup form.
        ...(industry === "SaaS"
          ? [item("/generic-software/settings", "Software settings", Laptop, canSee("/generic-software/settings"))] : []),
      ]),
    },
    {
      key: "setup-finance",
      label: "Finance",
      items: gated([
        item("/generic-customers",  labels.customerPlural, Users, canSee("/generic-customers")),
        item("/generic-suppliers",  isSub ? "Vendors" : "Suppliers", Truck, canSee("/generic-suppliers")),
        item("/generic-financial-settings", "Financial Settings", Coins, canSee("/generic-financial-settings")),
        ...(showNew("enableTax") ? [item("/generic-tax-settings", "Tax Settings", Calculator, canSee("/generic-financial-settings"))] : []),
        ...(showExisting("enableCashAccounts") ? [
          item("/generic-cash",     "Cash Accounts", Wallet, canSee("/generic-cash")),
        ] : []),
      ]),
    },
    ...(showExisting("enableProducts") ? [{
      key: "setup-production",
      label: "Production",
      items: gated([
        item("/generic-products",    "Products", ShoppingBag),
        item("/generic-production",  "Production Records", Factory),
      ]),
    }] : []),
    {
      key: "setup-delivery",
      label: "Delivery",
      items: gated([
        item("/generic-drivers",  "Drivers",  Users2),
        item("/generic-routes",   "Routes",   MapPin),
      ]),
    },
    {
      key: "setup-people",
      label: "People",
      items: gated([
        item("/generic-staff",  "Staff", Users2),
        item("/employees",      "Users & Permissions",            User),
      ]),
    },
  ]

  // ---- Admin ----
  const admin: MegaMenuGroup[] = [
    {
      key: "admin-account",
      label: "Account",
      items: gated([
        item("/profile", "Account", User),
      ]),
    },
  ]

  return { billing, salesOrStudents, catalog, expenses, money, people, school, reports, setup, admin }
}

/**
 * Generic's Quick Links (migration 318), built from an ALREADY GATED config so a
 * pinned page the user may not open is dropped, never shown (lib/nav/quick-links.ts).
 *
 * Kept apart from GenericNavConfig so that config stays "menu name -> groups".
 */
const GENERIC_DEFAULT_QUICK_LINKS = [
  "/generic-sales", "/generic-purchases/new", "/generic-expenses",
  "/generic-customer-payments", "/generic-cash", "/generic-daily-closings",
]

export function genericQuickLinksNav(
  config: GenericNavConfig,
  quickLinkHrefs?: string[] | null,
  isSchool = false,
): CustomisableNav {
  const menus: [string, MegaMenuGroup[]][] = [
    ["Setup", config.setup],
    ["Operations", config.catalog],
    ["Sales, Expenses & Money", [...config.salesOrStudents, ...config.expenses, ...config.money]],
    ...(config.billing.length ? [[config.billing[0]?.label ?? "Billing", config.billing] as [string, MegaMenuGroup[]]] : []),
    ...(config.school.length ? [["School", config.school] as [string, MegaMenuGroup[]]] : []),
    ...(config.people.length ? [[isSchool ? "Staff & Teachers" : "Employees", config.people] as [string, MegaMenuGroup[]]] : []),
    ["Reports", config.reports],
  ]
  // Defaults are looked up in the gated menus, so a default the user may not
  // see (or a module the company turned off) simply is not there.
  const all = quickLinkCatalogue({ quickLinks: { label: "Quick Links", items: [] }, menus })
  const defaults: RailItem[] = GENERIC_DEFAULT_QUICK_LINKS
    .map((h) => all.find((c) => c.href === h))
    .filter((c): c is NonNullable<typeof c> => !!c)
    .map(({ group, ...i }) => i)
  const nav: CustomisableNav = { quickLinks: { label: "Quick Links", items: defaults }, menus }
  return { ...nav, quickLinks: { ...nav.quickLinks, items: resolveQuickLinks(nav, quickLinkHrefs) } }
}

// Compatibility export for use-global-search.ts which expects flat NavItem arrays.
type NavItem = { href: string; label: string; icon: any }
export interface GenericNavGroups {
  catalog: NavItem[]; subscriptions: NavItem[]; sales: NavItem[]
  purchasing: NavItem[]; money: NavItem[]; people: NavItem[]
  reports: NavItem[]; setup: NavItem[]; admin: NavItem[]
}
function flattenGroup(groups: MegaMenuGroup[]): NavItem[] {
  return groups.flatMap((g) => g.items.filter((i) => i.visible !== false).map((i) => ({ href: i.href!, label: i.title, icon: i.icon })))
}
export function buildGenericNavGroups(
  modules: Pick<GenericModulesResult, "showNew" | "showExisting" | "labels">,
  isAdmin: boolean,
  permissions?: UserPermissions,
): GenericNavGroups {
  const full = buildGenericNavConfig(modules as GenericModulesResult, permissions)
  return {
    catalog: flattenGroup(full.catalog),
    subscriptions: flattenGroup(full.billing),
    sales: flattenGroup(full.salesOrStudents),
    purchasing: flattenGroup(full.expenses),
    money: flattenGroup(full.money),
    people: flattenGroup(full.people),
    reports: flattenGroup(full.reports),
    setup: flattenGroup(full.setup),
    admin: flattenGroup(full.admin),
  }
}

/**
 * Page access: the old flag rules stand aside (legacyGate) and every row is
 * then kept only if the person may open it (applyPageAccess). No-ops until
 * per-company page access is live. See lib/iam/nav-access.ts.
 */
export function buildGenericNavConfig(modules: GenericModulesResult, permissions?: UserPermissions): GenericNavConfig {
  return applyPageAccess(buildGenericNavConfigUnfiltered(modules, legacyGate(permissions)), permissions)
}
