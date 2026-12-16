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
  KanbanSquare, ClipboardPlus, Calculator,
  ScanSearch,
} from "lucide-react"
import type { MegaMenuGroup, MegaMenuItem, NavItem as RailItem } from "./nav-model"
import { quickLinkCatalogue, resolveQuickLinks, type CustomisableNav } from "./quick-links"
import type { GenericModulesResult } from "@/hooks/use-generic-modules"
import type { UserPermissions } from "@/hooks/use-permissions"
import { isFinancialNavItemVisible } from "@/lib/utils/financial-nav-access"
import { applyPageAccess, legacyGate } from "@/lib/iam/nav-access"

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

function buildGenericNavConfigUnfiltered(modules: GenericModulesResult, permissions?: UserPermissions): GenericNavConfig {
  const { showNew, showExisting, labels, isSubscriptionBusiness: isSub, industry } = modules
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
  // ---- Car dealership (553) ----
  if (industry === "CarDealership") {
    catalog.push({
      key: "catalog-cars",
      label: "Cars",
      items: [
        item("/generic-cars/sell",     "Car sales counter",   ShoppingCart),
        item("/generic-cars",          "Vehicle stock",       Car),
        item("/generic-cars/buy",      "Buy / receive a car", PackagePlus),
        item("/generic-cars/reports",  "Car reports",         BarChart3),
        item("/generic-cars/settings", "Dealership settings", Cog),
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
    item("/generic-vehicle-loadings", "Vehicle Loadings", PackagePlus),
    item("/generic-driver-returns", "Driver Returns", ClipboardCheck),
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
  const hasStaff = Boolean(modules.settings?.enableStaffPayments) || isSchool
  const people: MegaMenuGroup[] = hasStaff ? [
    {
      key: "people-team",
      label: isSchool ? "Staff" : "Team",
      items: gated([
        item("/generic-staff",      "Staff",  Users2),
        item("/generic-attendance", "Attendance", Activity),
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
  // Its own top-level section, matching the poultry Reports menu.
  const reports: MegaMenuGroup[] = [
    {
      key: "reports-financial",
      label: "Financial",
      items: gated([
        item("/generic-reports",                          "All Reports",        BarChart3, canSee("/generic-reports")),
        item("/generic-reports/period-pnl",               "Profit & Loss",      DollarSign, canSee("/generic-reports")),
        item("/generic-reports/daily-summary",            "Daily Business Summary", BarChart3, canSee("/generic-reports")),
        item("/generic-reports/cash-summary",             "Cash Flow",          Wallet, canSee("/generic-reports")),
        item("/generic-reports/expenses-by-category",     "Expense Report",     PieChart, canSee("/generic-reports")),
        item("/generic-reports/cash-accounts",            "Cash Account Report", Landmark, canSee("/generic-reports")),
        item("/generic-reports/cash-movement",            "Cash Movement",      Wallet, canSee("/generic-reports")),
        item("/generic-reports/money-movement",           "Money Movement",     ArrowUpDown, canSee("/generic-reports")),
        item("/generic-reports/closing-report",           "Closing Report",     FileText, canSee("/generic-reports")),
        item("/generic-reports/closing-by-category",      "Closing by Category", BarChart3, canSee("/generic-reports")),
        item("/generic-reports/customer-balance",         "Customer Balance",   Users, canSee("/generic-reports")),
        item("/generic-reports/supplier-balance",         "Supplier Balance",   Truck, canSee("/generic-reports")),
        item("/generic-reports/staff-cost",               "Staff & Contractor Cost", Users2, canSee("/generic-reports")),
        ...(showNew("enablePartnerships")
          ? [item("/generic-reports/partnership", "Partnership Reports", Handshake, canSee("/generic-reports/partnership"))] : []),
      ]),
    },
    ...(showNew("enableInvoices") ? [{
      key: "reports-invoicing",
      label: "Invoicing",
      items: gated([
        item("/generic-reports/invoice-aging", "Invoice Aging",   FileText, canSee("/generic-reports")),
        item("/generic-reports/collections",   "Collections",     HandCoins, canSee("/generic-reports")),
      ]),
    }] : []),
    {
      key: "reports-sales",
      label: "Sales & Stock",
      items: gated([
        ...(showExisting("enableProducts") ? [
          item("/generic-reports/sales-by-product",        "Sales by Product",        ShoppingCart, canSee("/generic-reports")),
          item("/generic-reports/sales-by-customer",       "Sales by Customer",       Users, canSee("/generic-reports")),
          item("/generic-reports/inventory-value",         "Inventory Value",         Boxes, canSee("/generic-reports")),
          item("/generic-reports/inventory-balance",       "Inventory Balance",       Boxes, canSee("/generic-reports")),
          item("/generic-reports/internal-consumption",    "Internal Consumption",    PackageMinus, canSee("/generic-reports")),
          item("/generic-reports/restock-forecast",        "Restock Forecast",        TrendingUp, canSee("/generic-reports")),
          item("/generic-reports/inventory-reconciliation","Inventory Reconciliation",CheckCircle2, canSee("/generic-reports")),
          item("/generic-reports/delivery-report",         "Delivery Report",         Truck, canSee("/generic-reports")),
          item("/generic-reports/customer-orders",         "Customer Orders Report",  ClipboardList, canSee("/generic-reports")),
          item("/generic-reports/order-aging",             "Order Aging",             Clock, canSee("/generic-reports")),
        ] : []),
      ]),
    },
    ...(showNew("enableTax") ? [{
      key: "reports-tax",
      label: "Tax",
      items: gated([
        item("/generic-reports/tax-summary",    "Tax Summary",       Calculator, canSee("/generic-reports")),
        item("/generic-reports/tax-collected",   "Tax Collected",     Receipt, canSee("/generic-reports")),
        item("/generic-reports/tax-paid",        "Tax Paid on Purchases", Receipt, canSee("/generic-reports")),
      ]),
    }] : []),
    ...(isSub ? [{
      key: "reports-subscription",
      label: "Subscription",
      items: gated([
        item("/generic-reports/subscription-revenue", `${labels.subscription} Revenue`, Repeat, canSee("/generic-reports")),
        item("/generic-reports/mrr",                  "Monthly Recurring Revenue",      TrendingUp, canSee("/generic-reports")),
        item("/generic-reports/customer-payments",    `${labels.customer} Payments`,    CreditCard, canSee("/generic-reports")),
        item("/generic-reports/unpaid-customers",     `Unpaid ${labels.customerPlural}`, AlertTriangle, canSee("/generic-reports")),
        item("/generic-reports/break-even",           "Break-even",                     Scale, canSee("/generic-reports")),
      ]),
    }] : []),
  ]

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
