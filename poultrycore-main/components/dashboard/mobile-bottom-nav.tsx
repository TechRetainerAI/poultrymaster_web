"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"
import { usePermissions } from "@/hooks/use-permissions"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { isFinancialNavItemVisible } from "@/lib/utils/financial-nav-access"
import { filterWaterNavItems } from "@/lib/utils/water-nav-access"
import { useBillingNavVisible } from "@/hooks/use-billing-nav"
import { isSetupAdminRoute } from "@/lib/nav/setup-admin-routes"
import { useAuthStore } from "@/lib/store/auth-store"
import { useAlertsStore } from "@/lib/store/alerts-store"
import { buildPoultryNavConfig } from "@/lib/nav/poultry-nav-config"
import { buildGenericNavConfig, genericQuickLinksNav } from "@/lib/nav/generic-nav-config"
import { buildWaterNavConfig } from "@/lib/nav/water-nav-config"
import { buildHotelNavConfig } from "@/lib/nav/hotel-nav-config"
import { usePoultryBroilerFeatures, usePoultryEggFeatures } from "@/hooks/use-poultry-egg-features"
import { useQuickLinkHrefs } from "@/lib/store/quick-links-store"
import { QuickLinksDialog } from "@/components/dashboard/quick-links-dialog"
import { HOTEL_REPORT_NAV_GROUPS, POULTRY_REPORT_NAV_GROUPS, RESTAURANT_REPORT_NAV_GROUPS } from "@/lib/nav/report-nav-adapters"
import { buildRestaurantNavConfig } from "@/lib/nav/restaurant-nav-config"
import { buildLivestockNavConfig } from "@/lib/nav/livestock-nav-config"
import { useLivestockFeatures } from "@/hooks/use-livestock-species"
import { NAV_SURFACE } from "@/components/dashboard/nav/nav-surface"
import type { MegaMenuGroup } from "@/lib/nav/nav-model"
import {
  Home,
  Layers,
  Tag,
  Bird,
  FileText,
  ShoppingCart,
  MoreHorizontal,
  Package,
  PackageMinus,
  BookOpen,
  AlertTriangle,
  Wallet,
  DollarSign,
  Users,
  Egg,
  BarChart3,
  User,
  Settings,
  Activity,
  UserCog,
  CreditCard,
  LucideIcon,
  Wheat,
  Pill,
  Truck,
  Droplets,
  ShoppingBag,
  Boxes,
  Factory,
  Box,
  Cog,
  Users2,
  Wrench,
  Banknote,
  Receipt,
  CalendarDays,
  Building2,
  History,
  Scale,
  Clock,
  Search,
  ChevronDown,
  Repeat,
  CalendarClock,
  ArrowLeftRight,
  HandCoins, TrendingUp, Hourglass, PiggyBank
} from "lucide-react"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"

interface NavItem {
  href: string
  label: string
  icon: LucideIcon
  /**
   * Action row — renders a <button> instead of a <Link>, the way the desktop
   * mega-menu model already does. Quick Links uses it for "Customise", which
   * is not a page. `href` stays required and is the React key; it is never
   * navigated to when this is set.
   */
  onClick?: () => void
}

/**
 * "More" is a whole navigation tree, not an overflow bin. Forty-odd links in
 * one flat grid meant reading every label to find anything.
 *
 * It now mirrors the DESKTOP TOP NAV: the same sections in the same order
 * (Quick Links, Operations, Sales/Expenses/Money, Trackers, Reports, Setup,
 * System),
 * each holding the same column groups. For Poultry the contents are read
 * straight out of lib/nav/poultry-nav-config.ts — the very config the top nav
 * renders — so the two cannot drift apart.
 *
 * On a phone the sections are an accordion rather than seven mega-menus: one
 * section open at a time, exactly like tapping one dropdown on the rail.
 */
interface NavGroup {
  /** Column heading inside a section. Empty string renders no sub-heading. */
  title: string
  items: NavItem[]
}

interface NavSection {
  title: string
  groups: NavGroup[]
}

// Groups (and sections) that gate away to nothing must not leave a heading.
const compactGroups = (groups: NavGroup[]): NavGroup[] => groups.filter((g) => g.items.length > 0)
const compactSections = (sections: NavSection[]): NavSection[] =>
  sections
    .map((sec) => ({ ...sec, groups: compactGroups(sec.groups) }))
    .filter((sec) => sec.groups.length > 0)

/** A flat list of groups becomes one section per group (water / generic / hotel). */
const asSections = (groups: NavGroup[]): NavSection[] =>
  compactSections(groups.map((g) => ({ title: g.title, groups: [{ title: "", items: g.items }] })))

/**
 * The top nav's mega-menu rows carry `visible` gates, action rows with no href,
 * and `title` where the mobile rail uses `label`. Normalise to plain links.
 */
const fromMegaMenu = (groups: MegaMenuGroup[]): NavGroup[] =>
  compactGroups(groups.map((g) => ({
    title: g.label,
    items: g.items
      .filter((i) => i.visible !== false && !!i.href)
      .map((i) => ({ href: i.href as string, label: i.title, icon: i.icon })),
  })))

function TabLink({
  item, isActive, palette,
}: {
  item: NavItem
  isActive: boolean
  palette: { inactive: string; activeText: string }
}) {
  const Icon = item.icon
  return (
    <Link
      href={item.href}
      prefetch={true}
      className={cn(
        "flex flex-col items-center justify-center gap-1 min-h-[44px] min-w-[44px] flex-1 py-1.5 px-1 transition-colors",
        isActive ? palette.activeText : palette.inactive,
      )}
      aria-label={item.label}
      aria-current={isActive ? "page" : undefined}
    >
      {/* Material-style active pill behind the icon for a clearer, more premium
          active state than colour-only. */}
      <span
        className={cn(
          "flex items-center justify-center h-7 w-12 rounded-full transition-colors",
          isActive ? "bg-white/20" : "bg-transparent",
        )}
      >
        <Icon className="h-[22px] w-[22px] shrink-0" strokeWidth={isActive ? 2.5 : 2} />
      </span>
      <span className="text-[10px] font-medium truncate max-w-full leading-none">{item.label}</span>
    </Link>
  )
}

export function MobileBottomNav() {
  const pathname = usePathname()
  const permissions = usePermissions()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  // Only the NEW Generic items are gated on this; everything already in the
  // sheet stays where it is.
  const genericModules = useGenericModules()
  // buildPoultryNavConfig wants these for its Alerts action row. That row has
  // no href so it is filtered out of the sheet, but the config still asks.
  const openAlerts = useAlertsStore((st) => st.open)
  const alertCount = useAlertsStore((st) => st.alerts.length)
  const [sheetOpen, setSheetOpen] = useState(false)
  // 318. null = never customised = each config's own defaults.
  const quickLinkHrefs = useQuickLinkHrefs()
  const livestockFeatures = useLivestockFeatures()
  const showEggFeatures = usePoultryEggFeatures()
  const showBroilerFeatures = usePoultryBroilerFeatures()
  const [customiseOpen, setCustomiseOpen] = useState(false)
  /**
   * The row that opens the picker, appended to whichever Quick Links section
   * this company type renders. It is an action, so it carries onClick and its
   * href is only a key.
   */
  const customiseRow: NavItem = {
    href: "#customise-quick-links",
    label: "Customise Quick Links",
    icon: Settings,
    onClick: () => setCustomiseOpen(true),
  }
  // Forty-odd destinations is more than anyone scans. Typing filters across
  // every group at once; clearing it restores the grouped view.
  const [moreQuery, setMoreQuery] = useState("")
  // Which accordion sections the user has toggled. Anything not in here falls
  // back to "open if it holds the current page".
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({})
  // The tabs are built from the persisted (localStorage) auth store, which is
  // empty during SSR and populated on the client — rendering before mount makes
  // the tree (and Radix useId ids) differ, causing a hydration mismatch. Render
  // only after mount so SSR and the first client paint agree.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  // Admin-controlled "billing_nav" flag: hide the Billing button when off.
  const billingVisible = useBillingNavVisible()

  // The water rail's own config, for its Quick Links section. Only that
  // section reads it -- the rest of the water tree in here is still
  // hand-written -- but the bar has to come from the same place the desktop
  // gets it or a customised one never reaches the phone.
  const waterNavForQuickLinks = buildWaterNavConfig({
    permissions, onOpenAlerts: openAlerts, alertCount, quickLinkHrefs,
  })
  // The poultry bar is the FALLBACK branch below, not a named farm type, so it
  // is spelled out here once rather than inferred twice.
  const isPoultry = !["Water", "Generic", "Hotel", "Restaurant", "Livestock"].includes(activeFarmType ?? "")
  const poultryNavForQuickLinks = buildPoultryNavConfig({
    permissions, onOpenAlerts: openAlerts, alertCount, quickLinkHrefs, showEggFeatures, showBroilerFeatures,
  })

  const genericNavForQuickLinks = activeFarmType === "Generic"
    ? genericQuickLinksNav(buildGenericNavConfig(genericModules, permissions), quickLinkHrefs, genericModules.industry === "School")
    : null

  // Per-company-type bar config. The 4 main tabs are the most-used daily flow
  // pages for each company; everything else goes into "More". Colours match
  // the desktop top-nav so the company-type identity is consistent.
  const builtConfig = (() => {
    if (activeFarmType === "Water") {
      // Staff Page Access gate, same route -> flag map the sidebar and top nav
      // use (lib/utils/water-nav-access) so all three surfaces agree.
      const gateWater = (items: NavItem[]) =>
        filterWaterNavItems(items, permissions.featureAccess, permissions.isAdmin)

      return {
        bg: "bg-sky-600",
        borderTop: "border-sky-700",
        palette: { inactive: "text-sky-100/90 hover:text-white", activeText: "text-white" },
        activeBg: "bg-sky-100 text-sky-800",
        accent: "sky" as const,
        mainTabs: gateWater([
          { href: "/water-dashboard",          label: "Home",       icon: Droplets },
          { href: "/water-production-batches", label: "Production", icon: Factory },
          { href: "/water-driver-returns",     label: "Deliveries", icon: Truck },
          { href: "/water-sales",              label: "Sales",      icon: ShoppingCart },
        ] as NavItem[]),
        // Same groups, same order as the desktop water sidebar.
        moreGroups: compactSections([
          ...asSections([
          // From the RAIL's config, not a hand-written pair: it is the only
          // way a customised bar (318) reaches the phone, and it ends a drift
          // in which this sheet showed two shortcuts the desktop did not.
          // buildWaterNavConfig applies its own Staff Page Access gate, so
          // gateWater would only be doing it twice.
          { title: "Quick Links", items: [...waterNavForQuickLinks.quickLinks.items, customiseRow] },
          { title: "Delivery", items: gateWater([
            { href: "/water-drivers",       label: "Drivers",       icon: Users2 },
            { href: "/water-vehicles",      label: "Vehicles",      icon: Truck },
            { href: "/water-routes",        label: "Routes",        icon: Activity },
            { href: "/water-driver-report", label: "Driver report", icon: BarChart3 },
          ] as NavItem[]) },
          { title: "Production", items: gateWater([
            { href: "/water-daily-production", label: "Batch Production", icon: CalendarDays },
            { href: "/water-products",         label: "Products",         icon: ShoppingBag },
            { href: "/water-machines",         label: "Machines",         icon: Cog },
            { href: "/water-boreholes",        label: "Boreholes",        icon: Droplets },
            { href: "/water-maintenance",      label: "Maintenance",      icon: Wrench },
          ] as NavItem[]) },
          { title: "Inventory", items: gateWater([
            { href: "/water-stock",             label: "Stock movement",           icon: Boxes },
            { href: "/water-inventory",         label: "Inventory",                icon: Boxes },
            { href: "/water-supply-purchases",     label: "Inventory & supply purchases", icon: Box },
            { href: "/water-internal-use",      label: "Internal Use",             icon: PackageMinus },
            { href: "/water-loss-records",      label: "Damages & loss",           icon: AlertTriangle },
            { href: "/water-production-losses", label: "Production losses",        icon: AlertTriangle },
          ] as NavItem[]) },
          ]),
          // Sales & Money is the one section with sub-headings: the same three
          // columns the desktop rail shows (Sales / Expenses / Money), split by
          // direction of the money. `asSections` flattens a group into one
          // unnamed list, so this section is spelled out as its own NavSection.
          { title: "Sales, Expenses & Money", groups: compactGroups([
            { title: "Sales", items: gateWater([
              { href: "/water-sales",             label: "Sales",             icon: ShoppingCart },
              { href: "/water-payments",          label: "Payments",          icon: CreditCard },
              { href: "/water-customer-balances", label: "Customer Balances", icon: Users },
              { href: "/water-customer-credits",  label: "Customer Credits",  icon: PiggyBank },
            ] as NavItem[]) },
            { title: "Expenses", items: gateWater([
              { href: "/water-expenses",          label: "Expenses",          icon: Receipt },
              { href: "/water-payroll",           label: "Payroll",           icon: Banknote },
              { href: "/water-supplier-payments", label: "Supplier Payments", icon: Receipt },
              { href: "/water-supplier-balances", label: "Supplier Balances", icon: Truck },
              { href: "/water-supplier-credits",  label: "Supplier Credits",  icon: PiggyBank },
              // Stock cost that has not become an expense yet — filed beside
              // the expenses it explains, matching the sidebar and top nav.
              { href: "/water-deferred-costs",    label: "Deferred inventory cost", icon: Hourglass },
              // 283-286. Present in the top nav and sidebar but never here, so
              // a phone user could not reach it at all.
              { href: "/water-assets",            label: "Capital Investments/Assets", icon: Building2 },
            ] as NavItem[]) },
            { title: "Money", items: gateWater([
              { href: "/water-cash-flow",           label: "Cash Flow",      icon: Wallet },
              { href: "/water-profit-loss",         label: "Profit & Loss",  icon: TrendingUp },
              { href: "/water-owner-money",         label: "Owner Money",    icon: HandCoins },
              { href: "/water-loans",               label: "Loans",          icon: HandCoins },
              { href: "/water-cash-accounts",       label: "Cash accounts",  icon: Wallet },
              { href: "/water-cash-transfers",      label: "Cash Transfers", icon: ArrowLeftRight },
              { href: "/water-cash-reconciliation", label: "Reconciliation", icon: Scale },
            ] as NavItem[]) },
          ]) },
          ...asSections([
          { title: "Finance", items: gateWater([
            { href: "/water-customers", label: "Customers", icon: Users },
            { href: "/water-suppliers", label: "Suppliers", icon: Truck },
          ] as NavItem[]) },
          // Payroll moved to Sales & Money > Expenses with the other outflows,
          // so People is staff master data only.
          { title: "People", items: gateWater([
            { href: "/water-staff",   label: "Staff",   icon: Users2 },
          ] as NavItem[]) },
          { title: "Trackers & Reports", items: gateWater([
            { href: "/water-inventory-tracker", label: "Inventory tracker", icon: History },
            { href: "/water-reports",           label: "Reports",           icon: BarChart3 },
          ] as NavItem[]) },
          { title: "System", items: [
            ...gateWater([
              { href: "/water-setup",         label: "Setup",         icon: Settings },
              { href: "/water-company-setup", label: "Company Setup", icon: Settings },
            ] as NavItem[]),
            ...(permissions.isAdmin || permissions.featureAccess.canSeeEmployees
              ? [{ href: "/employees", label: "Users & Permissions", icon: UserCog }] : []),
            { href: "/profile",   label: "Account",   icon: User },
            { href: "/companies", label: "Companies", icon: Building2 },
            // The account's own subscription, matching the sidebar and top nav.
            { href: "/business-office/billing",   label: "Billing",   icon: CreditCard },
            ...(permissions.featureAccess.canViewActivityLog
              ? [{ href: "/audit-logs", label: "Activity Log", icon: Activity }] : []),
            { href: "/terms", label: "Terms & Conditions", icon: FileText },
          ] as NavItem[] },
          ]),
        ]),
      }
    }

    if (activeFarmType === "Generic") {
      return {
        bg: "bg-emerald-600",
        borderTop: "border-emerald-700",
        palette: { inactive: "text-emerald-100/90 hover:text-white", activeText: "text-white" },
        activeBg: "bg-emerald-100 text-emerald-800",
        accent: "emerald" as const,
        // Four tabs, and which four depends on the business. A gym owner's
        // thumb should not land on Products and Purchases -- they have no
        // stock. A shop's should.
        mainTabs: (genericModules.showExisting("enableProducts")
          ? [
              { href: "/generic-dashboard", label: "Home",      icon: Home },
              { href: "/generic-products",  label: "Products",  icon: ShoppingBag },
              { href: "/generic-sales",     label: "Sales",     icon: ShoppingCart },
              { href: "/generic-purchases", label: "Purchases", icon: Package },
            ]
          : [
              { href: "/generic-dashboard",     label: "Home",                                    icon: Home },
              { href: "/generic-subscriptions", label: genericModules.labels.subscriptionPlural,  icon: CalendarClock },
              { href: "/generic-customers",     label: genericModules.labels.customerPlural,      icon: Users },
              { href: "/generic-expenses",      label: "Expenses",                                icon: DollarSign },
            ]) as NavItem[],
        moreGroups: asSections([
          { title: "Quick Links", items: [...genericNavForQuickLinks!.quickLinks.items, customiseRow] },
          ...(genericModules.showNew("enableSubscriptions")
            ? [{ title: "Subscriptions", items: [
                { href: "/generic-service-plans", label: genericModules.labels.planPlural,         icon: Repeat },
                { href: "/generic-subscriptions", label: genericModules.labels.subscriptionPlural, icon: CalendarClock },
                { href: "/generic-billing-runs",  label: "Billing runs",                           icon: Receipt },
              ] as NavItem[] }]
            : []),
          // The optional stock modules (spec section 5). The whole section
          // disappears for a company that has none of them on.
          ...((): { title: string; items: NavItem[] }[] => {
            const items: NavItem[] = [
              ...(genericModules.showExisting("enableInventory")
                ? [{ href: "/generic-inventory", label: "Inventory", icon: Boxes }] : []),
              ...(genericModules.showExisting("enableStockAdjustments")
                ? [{ href: "/generic-stock-adjustments", label: "Stock adjustments", icon: Boxes }] : []),
            ]
            return items.length ? [{ title: "Inventory", items }] : []
          })(),
          { title: "Sales", items: [
            ...(genericModules.showNew("enableInvoices")
              ? [{ href: "/generic-invoices", label: genericModules.labels.invoicePlural, icon: FileText }]
              : []),
            ...(genericModules.showNew("enableCustomerBalances")
              ? [{ href: "/generic-customer-balances", label: genericModules.labels.customerBalance, icon: Scale }]
              : []),
            { href: "/generic-customer-payments", label: genericModules.labels.paymentPlural, icon: CreditCard },
          ] as NavItem[] },
          // Report 40 Part 3: the sidebar's Expenses column, same rows and order
          // as Poultry's (built once, in lib/nav/generic-nav-config.ts).
          { title: "Expenses", items: fromMegaMenu(
              buildGenericNavConfig(genericModules, permissions).expenses).flatMap((g) => g.items) },
          { title: "Money", items: [
            { href: "/generic-cash",              label: "Cash Accounts",   icon: Wallet },
            { href: "/generic-cash-transfers",    label: "Cash transfers",    icon: Activity },
            { href: "/generic-daily-closings",    label: "Daily Closing",     icon: FileText },
          ] as NavItem[] },
          { title: "Finance", items: [
            { href: "/generic-customers", label: genericModules.labels.customerPlural, icon: Users },
            { href: "/generic-suppliers", label: "Suppliers", icon: Truck },
          ] as NavItem[] },
          { title: "People", items: [
            { href: "/generic-staff",      label: "Staff",      icon: Users2 },
            { href: "/generic-attendance", label: "Attendance", icon: Activity },
          ] as NavItem[] },
          { title: "Reports", items: [
            { href: "/generic-reports", label: "Reports", icon: BarChart3 },
          ] as NavItem[] },
          { title: "System", items: [
            ...(permissions.isAdmin ? [{ href: "/generic-setup", label: "Setup", icon: Settings }] : []),   // admin-only
            ...(permissions.isAdmin || permissions.featureAccess.canSeeEmployees
              ? [{ href: "/employees", label: "Users & Permissions", icon: UserCog }] : []),
            { href: "/profile",   label: "Account",   icon: User },
            { href: "/companies", label: "Companies", icon: Building2 },
            // The account's own subscription, matching the sidebar and top nav.
            { href: "/business-office/billing",   label: "Billing",   icon: CreditCard },
            ...(permissions.featureAccess.canViewActivityLog
              ? [{ href: "/audit-logs", label: "Activity Log", icon: Activity }] : []),
            { href: "/terms", label: "Terms & Conditions", icon: FileText },
          ] as NavItem[] },
        ]),
      }
    }

    if (activeFarmType === "Hotel") {
      const hnav = buildHotelNavConfig({ permissions })
      return {
        bg: "bg-violet-600",
        borderTop: "border-violet-700",
        palette: { inactive: "text-violet-100/90 hover:text-white", activeText: "text-white" },
        activeBg: "bg-violet-100 text-violet-800",
        accent: "violet" as const,
        mainTabs: [
          { href: "/hotel-dashboard", label: "Home",     icon: Home },
          { href: "/hotel-bookings",  label: "Bookings", icon: FileText },
          { href: "/hotel-rooms",     label: "Rooms",    icon: Building2 },
          { href: "/hotel-guests",    label: "Guests",   icon: Users },
        ] as NavItem[],
        moreGroups: compactSections([
          ...asSections([
          { title: "Front Desk", items: [
            { href: "/hotel-check-in",     label: "Check-in",     icon: Activity },
            { href: "/hotel-check-out",    label: "Check-out",    icon: Activity },
            { href: "/hotel-availability", label: "Availability", icon: Activity },
            { href: "/hotel-guest-folio",  label: "Guest Folio",  icon: FileText },
            { href: "/hotel-stay-history", label: "Stay History", icon: FileText },
            { href: "/hotel-night-audit",  label: "Night Audit",  icon: FileText },
            // Both came from the old "Billing & Money" section. Invoices sits
            // beside the folio it is issued from (as in the desktop Front Desk);
            // Daily Closing beside Night Audit, the other end-of-day screen.
            { href: "/hotel-invoices",      label: "Invoices",      icon: FileText },
            { href: "/hotel-daily-closing", label: "Daily Closing", icon: FileText },
          ] as NavItem[] },
          { title: "Guest Services", items: [
            { href: "/hotel-communications", label: "Guest Log",    icon: FileText },
            { href: "/hotel-guest-requests", label: "Requests",     icon: Activity },
            { href: "/hotel-lost-found",     label: "Lost & Found", icon: Boxes },
          ] as NavItem[] },
          { title: "Rooms & Service", items: [
            { href: "/hotel-housekeeping", label: "Housekeeping", icon: Factory },
            { href: "/hotel-room-service", label: "Room Service", icon: ShoppingCart },
            { href: "/hotel-restaurant",   label: "Restaurant",   icon: ShoppingCart },
            { href: "/hotel-menu",         label: "Menu Items",   icon: ShoppingBag },
            { href: "/hotel-housekeeping-schedule", label: "HK Schedule", icon: Activity },
            { href: "/hotel-restaurant-tables",     label: "Tables",      icon: Boxes },
            { href: "/hotel-kitchen",               label: "Kitchen",     icon: Activity },
          ] as NavItem[] },
          ]),

          // Derived from buildHotelNavConfig -- the source the desktop rail and
          // the sidebar read -- instead of the hand-written "Billing & Money"
          // list, which had drifted to 6 of the 12 money pages (no Customers,
          // Suppliers, Supplier Payments, Assets, Cash Flow or P&L). Payroll and
          // Employee Loans & Advances moved into its Expenses column.
          { title: "Sales, Expenses & Money", groups: fromMegaMenu(hnav.salesMoney) },

          ...asSections([
          { title: "People", items: [
            { href: "/hotel-staff",   label: "Staff",   icon: Users2 },
          ] as NavItem[] },
          // Reports used to be one row inside "Inventory & Reports" and Setup one
          // row inside "System". Both are now top-level sections of their own —
          // the group here manages supplies and nothing else.
          { title: "Inventory", items: [
            { href: "/hotel-inventory",   label: "Supplies",    icon: Boxes },
            { href: "/hotel-maintenance", label: "Maintenance", icon: Wrench },
            { href: "/hotel-shift-handover", label: "Shift Handover", icon: FileText },
          ] as NavItem[] },
          ]),

          // Reports is a SECTION, not a row buried in "Inventory & Reports".
          // Opening it shows the six report categories as sub-headings — the
          // "umbrella you can navigate into" rather than one link to an index
          // page you then have to search. Derived from HOTEL_REPORT_NAV_GROUPS,
          // the same source the desktop rail reads, so the two cannot drift.
          {
            title: "Reports",
            groups: [
              { title: "", items: [{ href: "/hotel-reports", label: "All Reports", icon: BarChart3 }] },
              ...fromMegaMenu(HOTEL_REPORT_NAV_GROUPS),
            ],
          },

          // Setup likewise leaves "System", which now holds only the account's
          // own pages (profile, companies, subscription) — none of which are
          // hotel configuration.
          {
            title: "Setup",
            groups: [{ title: "", items: [
              { href: "/hotel-company-setup", label: "Company Setup", icon: Building2 },
              { href: "/hotel-setup",         label: "Hotel Setup",   icon: Settings },
            ] as NavItem[] },
            // Customers, Customer Payments and Suppliers, as in the desktop
            // Setup > Finance (and Poultry's).
            ...fromMegaMenu(hnav.setup.filter((g) => g.key === "finance"))],
          },

          ...asSections([
          { title: "System", items: [
            { href: "/profile",     label: "Account",   icon: User },
            { href: "/companies",   label: "Companies", icon: Building2 },
            // The account's own subscription, not a guest folio (/hotel-billing).
            { href: "/business-office/billing",     label: "Billing",   icon: CreditCard },
          ] as NavItem[] },
          ]),
        ]),
      }
    }

    if (activeFarmType === "Restaurant") {
      // The sheet used to carry a hand-written copy of the restaurant menu and had
      // drifted to 9 of the ~22 destinations the desktop nav shows (no Guest Orders,
      // QR ordering, Inventory, Reports, Expenses, CRM, Loyalty, Events, Gift Cards,
      // Notifications or Staff). Derive from buildRestaurantNavConfig — the same source
      // the top nav and sidebar read — so the surfaces cannot drift apart again.
      // Badges are deliberately not passed: useOnlineOrderCounts is a hook, this is an
      // IIFE, and hoisting it would make every non-Restaurant company poll too.
      // Permissions ARE passed now, so the sheet hides the same rows the desktop
      // rail and the sidebar hide.
      const rnav = buildRestaurantNavConfig({}, permissions)
      const restaurantMore = compactSections([
        { title: "Quick Links",         groups: [{ title: "", items: rnav.quickLinks.items }] },
        { title: "Orders & Kitchen",    groups: fromMegaMenu(rnav.ordersKitchen) },
        { title: "Dining",              groups: fromMegaMenu(rnav.dining) },
        { title: "Delivery & Online",   groups: fromMegaMenu(rnav.deliveryOnline) },
        { title: "Inventory",           groups: fromMegaMenu(rnav.inventoryReports) },
        { title: "Sales, Expenses & Money", groups: fromMegaMenu(rnav.salesMoney) },
        { title: "Reports",             groups: fromMegaMenu(RESTAURANT_REPORT_NAV_GROUPS) },
        { title: "Growth",              groups: fromMegaMenu(rnav.growth) },
        { title: "Setup",               groups: fromMegaMenu(rnav.setup) },
        { title: "System",              groups: fromMegaMenu(rnav.system) },
      ])
      return {
        bg: "bg-rose-600",
        borderTop: "border-rose-700",
        palette: { inactive: "text-rose-100/90 hover:text-white", activeText: "text-white" },
        activeBg: "bg-rose-100 text-rose-800",
        accent: "rose" as const,
        mainTabs: [
          { href: "/restaurant-dashboard", label: "Home",    icon: Home },
          { href: "/restaurant-pos",      label: "POS",     icon: ShoppingCart },
          { href: "/restaurant-orders",   label: "Orders",  icon: FileText },
          { href: "/restaurant-kds",      label: "Kitchen", icon: Factory },
        ] as NavItem[],
        moreGroups: restaurantMore,
      }
    }

    if (activeFarmType === "Livestock") {
      // Same source as the desktop rail and sidebar (buildLivestockNavConfig),
      // the poultry sheet's sections, tinted amber.
      const lnav = buildLivestockNavConfig({ permissions, onOpenAlerts: openAlerts, alertCount, quickLinkHrefs, showEggFeatures: livestockFeatures.eggs, showMilkFeatures: livestockFeatures.milk, showBreedingFeatures: livestockFeatures.breeding })
      const livestockMore = compactSections([
        { title: "Quick Links", groups: [{ title: "", items: lnav.quickLinks.items }] },
        { title: "Operations",  groups: fromMegaMenu(lnav.operations) },
        { title: "Sales, Expenses & Money", groups: fromMegaMenu(lnav.salesMoney) },
        { title: "Trackers",    groups: fromMegaMenu(lnav.analytics) },
        ...(permissions.featureAccess.canViewReports
          ? [{ title: "Reports", groups: [
              { title: "Overview", items: [{ href: "/livestock/reports", label: "All reports", icon: BarChart3 }] },
              ...fromMegaMenu(lnav.reports),
            ] }]
          : []),
        { title: "Tools",       groups: fromMegaMenu(lnav.tools) },
        { title: "Setup",       groups: fromMegaMenu(lnav.setup) },
        { title: "System",      groups: fromMegaMenu(lnav.system) },
      ])
      return {
        bg: "bg-amber-800",
        borderTop: "border-amber-900",
        palette: { inactive: "text-amber-100/90 hover:text-white", activeText: "text-white" },
        activeBg: "bg-amber-100 text-amber-900",
        accent: "amber" as const,
        mainTabs: [
          { href: "/livestock-dashboard", label: "Home", icon: Home },
          { href: "/livestock-production-records", label: "Records", icon: FileText },
          { href: "/livestock-groups",    label: "Groups",  icon: Layers },
          { href: "/livestock-sales",     label: "Sales",   icon: ShoppingCart },
        ] as NavItem[],
        moreGroups: livestockMore,
      }
    }

    // Default: Poultry (also used when activeFarmType is null/undefined during
    // hydration, since the dashboard route is /dashboard either way).
    const poultryMain: NavItem[] = [
      { href: "/dashboard",          label: "Home",       icon: Home },
      { href: "/flocks",             label: "Flocks",     icon: Bird },
      { href: "/production-records", label: "Production", icon: FileText },
      { href: "/sales",              label: "Sales",      icon: ShoppingCart },
    ]
    const visiblePoultryMain = poultryMain.filter((item) => {
      if (item.href === "/sales") return permissions.featureAccess.canEnterSales
      return true
    })
    // Read the DESKTOP TOP NAV's own config rather than keeping a third copy of
    // the poultry nav. Same sections, same order, same permission gates as the
    // rail: Quick Links | Operations | Sales, Expenses & Money | Trackers |
    // Reports | Setup, then System.
    const nav = poultryNavForQuickLinks
    const filteredPoultryMore = compactSections([
      { title: "Quick Links", groups: [{ title: "", items: [...nav.quickLinks.items, customiseRow] }] },
      { title: "Operations",    groups: fromMegaMenu(nav.operations) },
      { title: "Sales, Expenses & Money", groups: fromMegaMenu(nav.salesMoney) },
      { title: "Trackers",      groups: fromMegaMenu(nav.analytics) },
      // The rail hides the whole Reports menu behind canViewReports.
      ...(permissions.featureAccess.canViewReports
        ? [{ title: "Reports", groups: [
            // The rail reaches these two through its trigger and its
            // "View all reports" link, neither of which survives as a row.
            { title: "Overview", items: [
              { href: "/reports",         label: "Reports Dashboard", icon: BarChart3 },
              { href: "/poultry/reports", label: "All reports",       icon: BookOpen },
            ] },
            ...fromMegaMenu(POULTRY_REPORT_NAV_GROUPS),
          ] }]
        : []),
      { title: "Setup",  groups: fromMegaMenu(nav.setup) },
      { title: "System", groups: fromMegaMenu(nav.system) },
    ])
    return {
      bg: "bg-orange-500",
      borderTop: "border-orange-600",
      palette: { inactive: "text-orange-100/90 hover:text-white", activeText: "text-white" },
      activeBg: "bg-orange-100 text-orange-800",
        accent: "orange" as const,
      mainTabs: visiblePoultryMain,
      moreGroups: filteredPoultryMore,
    }
  })()

  // Setup pages are admin-only for every company type (lib/nav/setup-admin-
  // routes). One pass over whatever the per-type branches built, rather than a
  // gate in each of their hand-written lists.
  // Drop the Billing button first when the admin flag is off, then apply the
  // existing setup-admin gating on top.
  const isBilling = (href: string) => href === "/business-office/billing"
  const baseConfig = billingVisible ? builtConfig : {
    ...builtConfig,
    mainTabs: builtConfig.mainTabs.filter((t) => !isBilling(t.href)),
    moreGroups: compactSections(builtConfig.moreGroups.map((sec) => ({
      ...sec,
      groups: sec.groups.map((g) => ({ ...g, items: g.items.filter((i) => !isBilling(i.href)) })),
    }))),
  }
  // Page access (506/507): one rule for every row — the same canOpen the page
  // guard and the desktop menus use. Before that, the setup-admin gate as before.
  const keep = (href: string) =>
    permissions.pageAccess ? permissions.canOpen(href) : (permissions.isAdmin || !isSetupAdminRoute(href))
  const config = permissions.isAdmin && !permissions.pageAccess ? baseConfig : {
    ...baseConfig,
    mainTabs: baseConfig.mainTabs.filter((t) => keep(t.href)),
    moreGroups: compactSections(baseConfig.moreGroups.map((sec) => ({
      ...sec,
      groups: sec.groups.map((g) => ({ ...g, items: g.items.filter((i) => keep(i.href)) })),
    }))),
  }

  // The same panel colours the desktop dropdowns use, picked by the company's
  // accent. Defined here rather than inside the sheet so the lookup happens
  // once per render, not once per section.
  const surface = NAV_SURFACE[config.accent]

  if (!mounted) return null

  const itemActive = (href: string) =>
    pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`))

  // The top nav lists Production Records and Sales inside their sections AND as
  // Quick Links, and both are main tabs down here. Excluding the main tabs from
  // this test stops the bar lighting up two tabs at once on those routes.
  const mainHrefs = new Set(config.mainTabs.map((t) => t.href))
  const moreActive = config.moreGroups.some((sec) =>
    sec.groups.some((g) => g.items.some((i) => !mainHrefs.has(i.href) && itemActive(i.href))),
  )

  const q = moreQuery.trim().toLowerCase()
  const visibleMoreSections = q
    ? config.moreGroups
        .map((sec) => ({
          ...sec,
          groups: sec.groups
            .map((g) => ({ ...g, items: g.items.filter((i) => i.label.toLowerCase().includes(q)) }))
            .filter((g) => g.items.length > 0),
        }))
        .filter((sec) => sec.groups.length > 0)
    : config.moreGroups

  // The section holding the current page opens by default, so the sheet lands
  // you where you already are rather than on a wall of closed headings.
  const activeSectionTitle = config.moreGroups.find((sec) =>
    sec.groups.some((g) => g.items.some((i) => !mainHrefs.has(i.href) && itemActive(i.href))),
  )?.title
  // A search matches across every section, so they all open while typing.
  const sectionIsOpen = (title: string) =>
    q ? true : (openSections[title] ?? title === activeSectionTitle)
  const toggleSection = (title: string) =>
    setOpenSections((prev) => ({ ...prev, [title]: !sectionIsOpen(title) }))

  const isProductionActive =
    pathname === "/production-records" ||
    pathname.startsWith("/production-records/") ||
    pathname === "/egg-production" ||
    pathname.startsWith("/egg-production/") ||
    pathname === "/poultry-egg-sorting"

  return (
    <>
    <nav
      className={cn(
        "lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t pb-[env(safe-area-inset-bottom)] shadow-[0_-2px_10px_rgba(0,0,0,0.15)]",
        config.bg, config.borderTop,
      )}
      role="navigation"
      aria-label="Main navigation"
    >
      <div className="flex items-stretch justify-around px-2 py-2">
        {config.mainTabs.map((item) => {
          const isActive =
            item.href === "/production-records"
              ? isProductionActive
              : pathname === item.href || pathname.startsWith(`${item.href}/`)
          return <TabLink key={item.href} item={item} isActive={isActive} palette={config.palette} />
        })}

        <Sheet
          open={sheetOpen}
          onOpenChange={(o) => { setSheetOpen(o); if (!o) { setMoreQuery(""); setOpenSections({}) } }}
        >
          <SheetTrigger asChild>
            <button
              className={cn(
                "flex flex-col items-center justify-center gap-1 min-h-[44px] min-w-[44px] flex-1 py-1.5 px-1 transition-colors",
                moreActive ? config.palette.activeText : config.palette.inactive,
              )}
              aria-label="More"
            >
              <span className={cn("flex items-center justify-center h-7 w-12 rounded-full transition-colors", moreActive ? "bg-white/20" : "bg-transparent")}>
                <MoreHorizontal className="h-[22px] w-[22px] shrink-0" />
              </span>
              <span className="text-[10px] font-medium leading-none">More</span>
            </button>
          </SheetTrigger>
          {/* Taller than before (85vh): the grouped list is longer, and a short
              sheet meant scrolling a scroll. p-0 so the search bar can stick to
              the top edge while the list scrolls under it.

              THE SAME SURFACE AS THE DESKTOP NAV PANEL. This was a white sheet
              while every dropdown it mirrors is the slate-800 chassis from
              nav-surface.ts, so the same menu looked like two different
              components depending on the screen. Reading NAV_SURFACE rather
              than restating the colours means the two cannot drift, and it
              keeps that file's contrast reasoning: white on slate-800 is
              14.5:1, where white on a saturated fill of the bar's own colour
              would be 2.8:1. The close button inherits `text-white` from here.

              The accent — orange for Poultry, sky for Water — carries the
              section titles and the current page, exactly as it does on the
              desktop panels. */}
          <SheetContent
            side="bottom"
            /* Radix focuses the first focusable child when a sheet opens, which
               here is the search box — so tapping "More" put a keyboard over
               half the menu before anyone had asked to search. The menu is the
               point; searching it is the exception. Focus goes to the panel
               itself instead, which keeps the focus trap and the Escape key
               working and leaves the field one tap away. */
            /* -1 so the panel can take that focus programmatically without
               joining the tab order. */
            tabIndex={-1}
            onOpenAutoFocus={(e) => {
              e.preventDefault()
              ;(e.currentTarget as HTMLElement | null)?.focus()
            }}
            className={cn(
              "flex max-h-[85vh] flex-col gap-0 rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)] text-white",
              surface.panel,
            )}
          >
            <SheetHeader className="shrink-0 px-4 pt-4 pb-2 text-left">
              {/* SheetTitle defaults to text-foreground, which is dark — it
                  needs saying explicitly now the sheet is a dark panel. */}
              <SheetTitle className="text-white">All pages</SheetTitle>
              {/* Radix warns when a dialog has no description; it is only for
                  screen readers, so it is visually hidden. */}
              <SheetDescription className="sr-only">
                Every page available for this company, grouped as on the desktop menu.
              </SheetDescription>
            </SheetHeader>

            <div className="shrink-0 px-4 pb-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="search"
                  value={moreQuery}
                  onChange={(e) => setMoreQuery(e.target.value)}
                  placeholder="Search pages…"
                  aria-label="Search pages"
                  className="h-11 w-full rounded-xl border border-slate-700 bg-slate-900 pl-9 pr-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-slate-500"
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 divide-y divide-slate-700/60 overflow-y-auto px-4 pb-6">
              {visibleMoreSections.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">
                  No page matches “{moreQuery}”.
                </p>
              ) : visibleMoreSections.map((section) => {
                const expanded = sectionIsOpen(section.title)
                const count = section.groups.reduce((n, g) => n + g.items.length, 0)
                return (
                  <div key={section.title} className="py-1">
                    {/* One tap per section, like opening one menu on the rail. */}
                    <button
                      type="button"
                      onClick={() => toggleSection(section.title)}
                      aria-expanded={expanded}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2 py-2 text-left"
                    >
                      <span className={cn("text-xs font-semibold uppercase tracking-wide", surface.groupLabel)}>
                        {section.title}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="text-xs tabular-nums text-slate-500">{count}</span>
                        <ChevronDown
                          className={cn(
                            "h-4 w-4 shrink-0 text-slate-400 transition-transform",
                            expanded && "rotate-180",
                          )}
                        />
                      </span>
                    </button>

                    {expanded && (
                      <div className="space-y-3 pb-3">
                        {section.groups.map((group, gi) => (
                          <div key={group.title || `g${gi}`}>
                            {group.title && (
                              <h4 className={cn("mb-1.5 text-[11px] font-semibold uppercase tracking-wide", surface.groupLabel)}>
                                {group.title}
                              </h4>
                            )}
                            <div className="grid grid-cols-2 gap-2">
                              {group.items.map((item) => {
                                const Icon = item.icon
                                const isActive = itemActive(item.href)
                                const rowClass = cn(
                                  "flex min-h-[44px] items-center gap-2.5 rounded-xl p-3 transition-colors",
                                  isActive
                                    ? `${surface.rowActive} font-medium`
                                    : "bg-slate-700/60 text-slate-100 hover:bg-slate-700",
                                )
                                const body = (
                                  <>
                                    <Icon className="h-5 w-5 shrink-0" />
                                    <span className="truncate text-sm">{item.label}</span>
                                  </>
                                )
                                // An action row closes the sheet first: the
                                // dialog it opens would otherwise appear behind
                                // it.
                                return item.onClick ? (
                                  <button
                                    key={`${group.title}:${item.href}`}
                                    type="button"
                                    onClick={() => { setSheetOpen(false); item.onClick!() }}
                                    className={cn(rowClass, "text-left")}
                                  >
                                    {body}
                                  </button>
                                ) : (
                                  <Link
                                    key={`${group.title}:${item.href}`}
                                    href={item.href}
                                    onClick={() => setSheetOpen(false)}
                                    className={rowClass}
                                  >
                                    {body}
                                  </Link>
                                )
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </nav>

    {/* Outside the <nav>: the sheet closes before this opens, and a dialog
        inside a fixed, z-40 bar inherits its stacking context. Only the two
        company types with a customisable bar get one. */}
    {(activeFarmType === "Water" || isPoultry || genericNavForQuickLinks) && (
      <QuickLinksDialog
        open={customiseOpen}
        onOpenChange={setCustomiseOpen}
        nav={activeFarmType === "Water" ? waterNavForQuickLinks : genericNavForQuickLinks ?? poultryNavForQuickLinks}
      />
    )}
    </>
  )
}
