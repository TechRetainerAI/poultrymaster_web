/**
 * Livestock nav contents (ducks, guinea fowl, rabbits, goats, sheep, pigs,
 * cattle...).
 *
 * Livestock is the Poultry module tree cloned for other animals, so the config
 * has exactly the PoultryNavConfig shape: the sidebar, top nav and mobile nav
 * render it with the same layout as Poultry, only tinted amber.
 *
 * Rows are added here as each /livestock-* page lands. A row is never listed
 * before its page exists.
 *
 * Species gating: the egg, milk and breeding pages only mean something when the
 * company keeps a species with that output. Same rule as Poultry's broiler-only
 * egg hiding: hidden from the menus, but the route still opens.
 */

import { DollarSign, HandCoins, Building2 as CompanyIcon, BarChart3, CalendarDays, Pill as PillIcon, ShoppingBag as SalesIcon, Skull, Wheat, CalendarCheck, CalendarX, Route as RouteIcon, Activity, ArrowLeftRight, Banknote, Building2, Calculator, Landmark, PiggyBank, TrendingUp, Users2, Waves, Baby, Bell, Boxes, ShoppingBag, Users, Receipt, Scale as BalanceIcon, Layers as LayersIcon, ListChecks, PackageMinus, ShoppingCart, Wallet, Scale as ScaleIcon, ClipboardList, CreditCard, Factory, FlaskConical, HeartPulse, HelpCircle, Hourglass, Layers, ListTodo, Package, PawPrint, Pill, Scale, Syringe, Tag, Truck, User, Warehouse , ScanSearch } from "lucide-react"
import type { UserPermissions } from "@/hooks/use-permissions"
import { isFinancialNavItemVisible } from "@/lib/utils/financial-nav-access"
import type { MegaMenuGroup } from "./nav-model"
import type { PoultryNavConfig } from "./poultry-nav-config"
import { resolveQuickLinks } from "./quick-links"
import { LIVESTOCK_REPORT_GROUPS } from "@/lib/reports/livestock-reports-config"
import { isSetupAdminRoute } from "@/lib/nav/setup-admin-routes"
import { applyPageAccess, legacyGate } from "@/lib/iam/nav-access"

export interface LivestockNavDeps {
  permissions: UserPermissions
  onOpenAlerts: () => void
  alertCount?: number
  /** The user's own Quick Links; see PoultryNavDeps.quickLinkHrefs. */
  quickLinkHrefs?: string[] | null
  /** False when no enabled species lays eggs. Undefined = true. */
  showEggFeatures?: boolean
  /** False when no enabled species is milked. Undefined = true. */
  showMilkFeatures?: boolean
  /** False when no enabled species is bred on the farm (births/litters). Undefined = true. */
  showBreedingFeatures?: boolean
}

/** Poultry's shape, plus the Reports menu (poultry keeps its own in
 *  POULTRY_REPORT_NAV_GROUPS). */
export type LivestockNavConfig = PoultryNavConfig & { reports: MegaMenuGroup[] }

/** Pages that only mean something when an egg-laying species is kept. */
export const LIVESTOCK_EGG_ONLY_HREFS: ReadonlySet<string> = new Set<string>(["/livestock-egg-tracker"])
/** Pages that only mean something when a dairy species is kept. */
export const LIVESTOCK_MILK_ONLY_HREFS: ReadonlySet<string> = new Set<string>(["/livestock-milk-tracker"])
/** Pages that only mean something when animals are bred on the farm. */
export const LIVESTOCK_BREEDING_ONLY_HREFS: ReadonlySet<string> = new Set<string>(["/livestock-breeding", "/livestock/reports/breeding"])

function buildLivestockNavConfigUnfiltered({
  permissions, onOpenAlerts, alertCount, quickLinkHrefs,
  showEggFeatures = true, showMilkFeatures = true, showBreedingFeatures = true,
}: LivestockNavDeps): LivestockNavConfig {
  const { featureAccess, isAdmin } = permissions
  const money = (href: string) =>
    isFinancialNavItemVisible(href, featureAccess, isAdmin, { tempShowPayments: true })

  const config: LivestockNavConfig = {
    quickLinks: {
      label: "Quick Links",
      // Pages a livestock farm opens most days. Grows with each module.
      items: [
        { href: "/livestock-production-records", label: "Daily records", icon: ClipboardList },
        { href: "/livestock-sales",   label: "Sales",           icon: ShoppingBag },
        { href: "/livestock-customer-balances", label: "Customer balances", icon: BalanceIcon },
        { href: "/livestock-daily-closing", label: "Daily closing", icon: CalendarCheck },
        { href: "/livestock-groups",  label: "Animal groups",   icon: Layers },
        { href: "/livestock-animals", label: "Animal register", icon: Tag },
      ],
    },
    // Same four groups as Poultry's Operations panel: the day's work only.
    // Things you maintain (pens, groups, the register, formulas) are in Setup,
    // and the many-group jobs (feed many groups, head count, campaigns,
    // alerts) are in Tools -- as on the poultry side.
    //
    // Group ORDER is load-bearing in the 2x2 grid: the two long groups
    // (Production, Inventory & Health) share row 1 and the two short ones
    // (Delivery, Purchase) row 2, so the panel stays short.
    operations: [
      {
        key: "production",
        label: "Production",
        items: [
          { id: "records",  title: "Daily records",      icon: ClipboardList, href: "/livestock-production-records" },
          { id: "breeding", title: "Breeding & births",  icon: Baby,          href: "/livestock-breeding" },
          { id: "weighins", title: "Weigh-ins & growth", icon: Scale,         href: "/livestock-weigh-ins" },
          // Making feed from ingredients is production, as Poultry's Feed Production.
          { id: "mixing",   title: "Feed mixing",        icon: Factory,       href: "/livestock-feed-production" },
        ],
      },
      {
        key: "inventory-health",
        label: "Inventory & Health",
        items: [
          { id: "items",        title: "Inventory & Supply Purchases", icon: Boxes,        href: "/livestock-items" },
          // Poultry's Stock movements: opening + in - out = closing per group.
          { id: "animalstock",  title: "Animal stock",             icon: LayersIcon,   href: "/livestock-animal-stock" },
          { id: "health",       title: "Health records",           icon: HeartPulse,   href: "/livestock-health" },
          { id: "vaccinations", title: "Vaccinations & deworming", icon: Syringe,      href: "/livestock-vaccinations" },
          { id: "losses",       title: "Loss & damage",            icon: PackageMinus, href: "/livestock-losses" },
        ],
      },
      {
        key: "delivery",
        label: "Delivery",
        items: [
          { id: "deliveries", title: "Deliveries", icon: Truck, href: "/livestock-deliveries" },
        ],
      },
      {
        key: "purchase",
        label: "Purchase",
        items: [
          // Poultry's "Flock Purchases (Batches)". Also in Setup > Farm, beside
          // the groups they are divided into.
          { id: "batches",         title: "Animal purchases", icon: Package,      href: "/livestock-batches" },
          // Opens the Record purchase dialog on Inventory & Supply Purchases straight away
          // (?purchase=1, handled in app/livestock-items/page.tsx).
          { id: "record-purchase", title: "Record purchase",            icon: ShoppingCart, href: "/livestock-items?purchase=1" },
          // Every purchase on record (stock, animals, bills). Was in the money
          // menu; poultry lists its purchases here, with the purchase itself.
          { id: "purchases",       title: "Purchases",        icon: ShoppingCart, href: "/livestock-purchases" },
        ],
      },
    ],
    // Keys MUST be sales / expenses / money: the sidebar builds its Sales,
    // Expenses and Money menus by these keys (renderSalesMoneyMenus) and drops
    // any other group -- the same three groups Poultry uses.
    // Poultry's three columns, same names and order. Rows are added as each
    // livestock page lands (see the file header). Customers, Suppliers and
    // Staff live in Setup (Finance / People) and the purchases list in
    // Operations > Purchase, exactly where poultry keeps them.
    salesMoney: [
      {
        key: "sales",
        label: "Sales",
        items: [
          { id: "sales",             title: "Sales",             icon: ShoppingCart, href: "/livestock-sales" },
          { id: "payments",          title: "Customer Payments", icon: Wallet,       href: "/livestock-customer-payments" },
          { id: "customer-balances", title: "Customer Balances", icon: Users,        href: "/livestock-customer-balances" },
          { id: "customer-credits",  title: "Customer Credits",  icon: PiggyBank,    href: "/livestock-customer-credits" },
        ],
      },
      {
        key: "expenses",
        label: "Expenses",
        items: [
          { id: "expenses",          title: "Expenses",          icon: DollarSign, href: "/livestock-expenses" },
          { id: "supplier-payments", title: "Supplier Payments", icon: Receipt,    href: "/livestock-supplier-payments" },
          { id: "supplier-balances", title: "Supplier Balances", icon: Truck,      href: "/livestock-supplier-balances" },
          { id: "supplier-credits",  title: "Supplier Credits & Advances", icon: Wallet, href: "/livestock-supplier-credits" },
          { id: "internal-use",      title: "Internal Use",      icon: PackageMinus, href: "/livestock-internal-use" },
          { id: "payroll",           title: "Payroll",           icon: Banknote,   href: "/livestock-payroll" },
          { id: "employee-loans",    title: "Employee Loans & Advances", icon: HandCoins, href: "/livestock-employee-loans" },
          { id: "employee-credit",   title: "Employee Credit",   icon: PiggyBank,  href: "/livestock-employee-credit" },
          { id: "deferred-inventory-costs", title: "Deferred inventory cost", icon: Hourglass, href: "/livestock-deferred-costs" },
          { id: "assets",            title: "Capital Investments/Assets", icon: Building2, href: "/livestock-assets" },
        ],
      },
      {
        key: "money",
        label: "Money",
        items: [
          { id: "cash-flow",           title: "Cash Flow",         icon: Wallet,         href: "/livestock-cash-flow" },
          { id: "financial-activity",  title: "Financial Activity", icon: Activity,      href: "/livestock-financial-activity" },
          // 628: Transaction Impact Explorer -- each record is gated server-side by its own permission.
          { id: "transaction-impact",  title: "Transaction Impact", icon: ScanSearch,    href: "/transaction-impact" },
          { id: "profit-loss",         title: "Profit & Loss",     icon: TrendingUp,     href: "/livestock-profit-loss" },
          { id: "owner-money",         title: "Owner Money",       icon: Banknote,       href: "/livestock-owner-money" },
          { id: "loans",               title: "Loans (Financing)", icon: HandCoins,      href: "/livestock-loans" },
          { id: "cash-accounts",       title: "Cash Account",      icon: Wallet,         href: "/livestock-cash-accounts" },
          { id: "cash-transfers",      title: "Cash Transfers",    icon: ArrowLeftRight, href: "/livestock-cash-transfers" },
          { id: "cash-reconciliation", title: "Reconciliation",    icon: Scale,          href: "/livestock-cash-reconciliation" },
        ],
      },
    ],
    // Poultry's Trackers menu: trackers only, one page each, in poultry's
    // order (produce, feed, the animals, then medication). Reports are their own menu.
    analytics: [
      {
        key: "trackers",
        label: "Trackers",
        items: [
          { id: "egg-tracker",          title: "Egg tracker",          icon: BarChart3, href: "/livestock-egg-tracker" },
          { id: "milk-tracker",         title: "Milk tracker",         icon: BarChart3, href: "/livestock-milk-tracker" },
          { id: "feed-tracker",         title: "Feed tracker",         icon: Wheat,     href: "/livestock-feed-tracker" },
          { id: "animals-tracker",      title: "Animals tracker",      icon: PawPrint,  href: "/livestock-animals-tracker" },
          { id: "dead-animals-tracker", title: "Dead animals tracker", icon: Skull,     href: "/livestock-dead-animals-tracker" },
          { id: "medication-tracker",   title: "Medication tracker",   icon: PillIcon,  href: "/livestock-medication-tracker" },
        ],
      },
    ],
    // Poultry's Reports menu (POULTRY_REPORT_NAV_GROUPS), from the one report
    // list the All reports page also reads (lib/reports/livestock-reports-config).
    reports: LIVESTOCK_REPORT_GROUPS.map((g) => ({
      key: g.key,
      label: g.label,
      items: g.entries.map((e) => ({ id: e.id, title: e.title, icon: e.icon, href: e.href })),
    })),
    // Group ORDER is load-bearing: poultry's 3-column grid, filled row by row --
    //   Farm    | Finance  | Production
    //   Company | Delivery | People
    // Keep columns={3} on the livestock Setup menu in top-nav.tsx and
    // sidebar.tsx in step with it.
    setup: [
      {
        // Poultry's Setup > Farm (Houses, Flock Groups, Batches).
        key: "farm",
        label: "Farm",
        items: [
          { id: "pens",          title: "Pens",                       icon: Warehouse, href: "/livestock-pens" },
          { id: "groups",        title: "Animal groups",              icon: Layers,    href: "/livestock-groups" },
          { id: "animals",       title: "Animal register",            icon: Tag,       href: "/livestock-animals" },
          { id: "batches-setup", title: "Animal purchases", icon: Package,   href: "/livestock-batches" },
        ],
      },
      {
        // Poultry's Setup > Finance: the two trading parties every
        // receivable and payable hangs off.
        key: "finance",
        label: "Finance",
        items: [
          { id: "customers", title: "Customers", icon: Users, href: "/livestock-customers" },
          { id: "suppliers", title: "Suppliers", icon: Truck, href: "/livestock-suppliers" },
        ],
      },
      {
        key: "production-setup",
        label: "Production",
        items: [
          { id: "formulas", title: "Feed formulas", icon: FlaskConical, href: "/livestock-feed-formulas" },
        ],
      },
      {
        key: "company",
        label: "Company",
        items: [
          { id: "company-settings", title: "Company settings", icon: CompanyIcon, href: "/livestock-company-settings" },
          { id: "species",          title: "Animals kept",     icon: PawPrint,    href: "/livestock-animals-kept" },
        ],
      },
      {
        key: "delivery-setup",
        label: "Delivery",
        items: [
          { id: "delivery-setup", title: "Delivery setup", icon: RouteIcon, href: "/livestock-delivery-setup" },
        ],
      },
      {
        key: "people",
        label: "People",
        items: [
          { id: "staff", title: "Staff", icon: Users2, href: "/livestock-staff" },
        ],
      },
    ],
    // Poultry's Tools: jobs across many groups at once, and the farm checks.
    tools: [
      {
        key: "tools",
        label: "Tools",
        items: [
          { id: "missing",      title: "Missing records",     icon: CalendarX,  href: "/livestock-missing-records" },
          { id: "daily-closing", title: "Daily closing",      icon: CalendarCheck, href: "/livestock-daily-closing" },
          { id: "distribution", title: "Feed many groups",    icon: Wheat,      href: "/livestock-feed-distribution" },
          { id: "headcount",    title: "Head count",          icon: ListChecks, href: "/livestock-head-count" },
          { id: "treatments",   title: "Treatment campaigns", icon: Pill,       href: "/livestock-treatments" },
          { id: "supply",       title: "Days of supply",      icon: Hourglass,  href: "/livestock-feed-supply" },
          { id: "alerts",       title: "Farm alerts",         icon: Bell,       href: "/livestock-alerts" },
        ],
      },
    ],
    system: [
      {
        key: "system",
        label: "Your account",
        items: [
          { id: "profile",    title: "Account",            icon: User,       href: "/profile", visible: false },
          { id: "alerts",     title: "Alerts",             icon: Bell,       onClick: onOpenAlerts, badge: alertCount },
          { id: "billing",    title: "Billing",            icon: CreditCard, href: "/business-office/billing", visible: money("/billing") },
          { id: "audit-logs", title: "Activity Log",       icon: Activity,   href: "/audit-logs", visible: featureAccess.canViewActivityLog },
          { id: "help",       title: "Help",               icon: HelpCircle, href: "/livestock-help" },
          { id: "terms",      title: "Terms & Conditions", icon: ListTodo,   href: "/terms" },
        ],
      },
    ],
  }

  const hide = (pred: (href: string) => boolean) => {
    for (const section of Object.values(config)) {
      if (!Array.isArray(section)) continue
      for (const group of section as MegaMenuGroup[]) {
        group.items = group.items.map((i) => (i.href && pred(i.href) ? { ...i, visible: false } : i))
      }
    }
  }

  // Setup pages are admin-only whatever the toggles say (setup-admin-routes.ts).
  if (!isAdmin) hide(isSetupAdminRoute)
  if (!showEggFeatures) hide((h) => LIVESTOCK_EGG_ONLY_HREFS.has(h))
  if (!showMilkFeatures) hide((h) => LIVESTOCK_MILK_ONLY_HREFS.has(h))
  if (!showBreedingFeatures) hide((h) => LIVESTOCK_BREEDING_ONLY_HREFS.has(h))

  // LAST, over the gated config (see poultry-nav-config.ts). The menus a
  // pinned page can come from, in rail order -- Reports included.
  const menus: [string, MegaMenuGroup[]][] = [
    ["Operations", config.operations], ["Sales, Expenses & Money", config.salesMoney], ["Trackers", config.analytics],
    ["Reports", config.reports], ["Tools", config.tools], ["Setup", config.setup],
  ]
  return {
    ...config,
    quickLinks: { ...config.quickLinks, items: resolveQuickLinks({ ...config, menus }, quickLinkHrefs) },
  }
}

/** True when a section has at least one row a user can see. */
export function navSectionHasRows(groups: MegaMenuGroup[]): boolean {
  return groups.some((g) => g.items.some((i) => i.visible !== false))
}

/**
 * Page access: the old flag rules stand aside (legacyGate) and every row is
 * then kept only if the person may open it (applyPageAccess). No-ops until
 * per-company page access is live. See lib/iam/nav-access.ts.
 */
export function buildLivestockNavConfig(deps: LivestockNavDeps): ReturnType<typeof buildLivestockNavConfigUnfiltered> {
  return applyPageAccess(buildLivestockNavConfigUnfiltered({ ...deps, permissions: legacyGate(deps.permissions) }), deps.permissions)
}
