"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"
import { usePermissions } from "@/hooks/use-permissions"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { useAuthStore } from "@/lib/store/auth-store"
import { useAlertsStore } from "@/lib/store/alerts-store"
import { Droplets, ShoppingBag, PackageMinus, PawPrint,
} from "lucide-react"
import { navPathActive, type NavAccent, type NavGroup, type NavItem } from "@/lib/nav/nav-model"
import { NAV_SURFACE } from "./nav/nav-surface"
import { WATER_REPORT_NAV_GROUPS, POULTRY_REPORT_NAV_GROUPS, HOTEL_REPORT_NAV_GROUPS, RESTAURANT_REPORT_NAV_GROUPS } from "@/lib/nav/report-nav-adapters"
import { applyPageAccess } from "@/lib/iam/nav-access"
import { buildWaterNavConfig } from "@/lib/nav/water-nav-config"
import { usePoultryBroilerFeatures, usePoultryEggFeatures } from "@/hooks/use-poultry-egg-features"
import { useQuickLinkHrefs } from "@/lib/store/quick-links-store"
import { QuickLinksDialog } from "@/components/dashboard/quick-links-dialog"
import { buildPoultryNavConfig } from "@/lib/nav/poultry-nav-config"
import { buildHotelNavConfig } from "@/lib/nav/hotel-nav-config"
import { buildRestaurantNavConfig } from "@/lib/nav/restaurant-nav-config"
import { buildGenericNavConfig, genericQuickLinksNav } from "@/lib/nav/generic-nav-config"
import { buildLivestockNavConfig, navSectionHasRows, type LivestockNavDeps } from "@/lib/nav/livestock-nav-config"
import { useLivestockFeatures } from "@/hooks/use-livestock-species"
import { useOnlineOrderCounts } from "@/lib/utils/online-order-alerts"
import { NavMegaMenu } from "./nav/nav-mega-menu"
import { useNavPopover, NAV_TRIGGER_CLASS, NAV_TRIGGER_ACTIVE } from "./nav/use-nav-popover"
import {
  Home,
  Building2,
  FileText,
  Package,
  ShoppingCart,
  DollarSign,
  Users,
  BarChart3,
  User,
  Settings,
  Activity,
  ChevronDown,
  Wallet,
  Boxes,
  CreditCard,
  Truck,
  Factory,
  Heart,
  LineChart,
  Repeat,
  CalendarClock,
  Receipt,
  Scale,
  Wrench,
  Zap,
  GraduationCap,
  CalendarDays,
  ClipboardCheck,
  Banknote,
  Users2,
} from "lucide-react"

/**
 * "Customise" at the foot of the Quick Links panel (318).
 *
 * A BUTTON, not a row: it goes nowhere. It sits under a rule rather than among
 * the shortcuts because a list of pages with one not-a-page in it is how a
 * reader ends up clicking the wrong thing in a hurry.
 */
function CustomiseQuickLinksButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
    >
      <Settings className="h-4 w-4 text-slate-400" />
      Customise…
    </button>
  )
}

function NavDropdown({ group, accent = "sky", footer }: {
  group: NavGroup
  accent?: NavAccent
  /**
   * Pinned under the rows, inside the panel. Quick Links uses it for
   * "Customise", which is not a destination and so is not a row.
   */
  footer?: React.ReactNode
}) {
  const pathname = usePathname()
  // Width passed so a dropdown opened near the right edge can't run off-screen
  // (the pre-extraction copy had no clamp at all).
  const pop = useNavPopover({ closeDelayMs: 150, menuWidthPx: 208 })
  // Same tinted surface as NavMegaMenu. This used to be a hardcoded bg-blue-600
  // that matched none of the three nav bars.
  const a = NAV_SURFACE[accent]

  const isGroupActive = group.items.some((item) => navPathActive(pathname, item.href))

  // After the hooks — bailing earlier would break the hook order. A group whose
  // rows were all permission-filtered would otherwise show as a trigger that
  // opens an empty panel.
  // Not `return null` any more when empty: a user who removed every link
  // would lose the only way back to the picker along with the last row.
  if (group.items.length === 0 && !footer) return null

  return (
    <div
      ref={pop.triggerRef}
      onMouseEnter={pop.handleMouseEnter}
      onMouseLeave={pop.handleMouseLeave}
    >
      <button
        onClick={pop.toggle}
        className={cn(NAV_TRIGGER_CLASS, isGroupActive ? NAV_TRIGGER_ACTIVE : a.triggerIdle)}
      >
        {group.label}
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 transition-transform",
            pop.open ? "rotate-180" : ""
          )}
        />
      </button>

      {pop.open && pop.mounted && createPortal(
        <div
          ref={pop.menuRef}
          style={{ position: "fixed", top: pop.position.top, left: pop.position.left }}
          className={cn("w-52 rounded-lg py-1 shadow-lg border z-[9999]", a.panel)}
          onMouseEnter={pop.handleMouseEnter}
          onMouseLeave={pop.handleMouseLeave}
        >
          {group.items.map((item) => {
            const Icon = item.icon
            const isActive = navPathActive(pathname, item.href)
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={true}
                onClick={pop.close}
                className={cn(
                  "flex items-center gap-2.5 px-3 py-2 text-sm transition-colors",
                  isActive ? cn(a.rowActive, "font-medium") : a.rowIdle,
                )}
              >
                <Icon className={cn("h-4 w-4", isActive ? a.iconActive : a.iconIdle)} />
                {item.label}
              </Link>
            )
          })}
          {footer && (
            <div className="mt-1 border-t border-slate-700 pt-1">
              {footer}
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  )
}

function NavLink({ item, accent = "sky" }: { item: NavItem; accent?: NavAccent }) {
  const pathname = usePathname()
  const isActive = navPathActive(pathname, item.href)
  const Icon = item.icon
  const a = NAV_SURFACE[accent]

  return (
    <Link
      href={item.href}
      prefetch={true}
      className={cn(NAV_TRIGGER_CLASS, isActive ? NAV_TRIGGER_ACTIVE : a.triggerIdle)}
    >
      <Icon className={cn("h-4 w-4", isActive ? "text-white" : a.triggerIcon)} />
      {item.label}
    </Link>
  )
}

function WaterTopNav({ permissions }: { permissions: ReturnType<typeof usePermissions> }) {
  // 2026-08-06: the rail used to carry nine near-identical narrow dropdowns
  // (Quick Links / Delivery / Production / Inventory / Sales & Money / People /
  // Reports / Admin · Setup), which made users hunt for items. Related groups
  // now share one wide panel each — the pattern Reports already used — so the
  // rail is Dashboard | Quick Links | Operations | Sales, Expenses & Money |
  // Reports | Setup. Contents live in lib/nav/water-nav-config.ts.
  //
  // The sidebar and mobile nav keep their own copies of the water nav and were
  // deliberately left alone in this pass.
  // Business Office is not in here — it's an icon in the header bar above,
  // beside the search box, since it leaves the current company entirely.
  const openAlerts = useAlertsStore((s) => s.open)
  const alertCount = useAlertsStore((s) => s.alerts.length)

  // The user's own Quick Links (318). null = never customised = the config's
  // defaults, which is also what renders while it loads.
  const quickLinkHrefs = useQuickLinkHrefs()
  const [customiseOpen, setCustomiseOpen] = useState(false)

  const nav = useMemo(
    () => buildWaterNavConfig({ permissions, onOpenAlerts: openAlerts, alertCount, quickLinkHrefs }),
    [permissions, openAlerts, alertCount, quickLinkHrefs],
  )

  return (
    <>
    <div className="hidden lg:block bg-sky-600 border-b border-sky-700">
      <div className="flex items-center gap-1 px-4 pt-1.5 pb-2.5 nav-rail-scroll">
        <NavLink item={{ href: "/water-dashboard", label: "Dashboard", icon: Droplets }} />
        <div className="h-5 w-px bg-white/30 mx-1" />

        <NavMegaMenu
          label="Setup" icon={Settings}
          title="Setup"
          blurb="Company configuration, products, delivery, customers and your team."
          groups={nav.setup}
          /* 6 groups over 3 columns = a 2x3 block: Company | Delivery |
             Production on the first row, Finance | Plant | People on the
             second. The order lives in lib/nav/water-nav-config.ts and the grid
             fills row by row, so the two must stay in step. Same layout as the
             poultry Setup panel.
             "Users & Permissions" is the longest label at 145px in Geist-Medium
             (the active row's weight), so a column needs 185px:
             64 + 3x185 + 2x16 = 651px. */
          columns={3} widthRem={41} layout="grid"
        />

        {/* Panel widths below are sized to the longest label each one carries,
            not picked by eye. NavMegaMenu's padding is shared with the poultry
            rail, so an oversized widthRem is the whole reason water's groups sat
            in dead space instead of filling the panel.

            32px panel padding (p-4)
          + 32px scrollbar gutter  <-- [scrollbar-gutter:stable_both-edges]
          + 16px per grid gap
          + per column: 16px px-2 + 16px icon + 8px gap + ~7.6px per character

            THE GUTTER TERM IS NOT OPTIONAL. `stable` reserves the space whether
            or not the panel actually scrolls, and `both-edges` reserves it
            twice. It was added in the same pass that first tightened these
            widths and left out of the arithmetic, which cost every panel 2rem
            and truncated the longest label in most of them. If you ever drop
            `both-edges`, drop 16px here; if you drop scrollbar-gutter entirely,
            drop all 32px -- and re-derive, do not eyeball.

            Rows use `truncate`, so being short does not reflow anything: it
            silently eats letters. Err wide. */}
        <NavMegaMenu
          label="Operations" icon={Factory}
          title="Operations"
          blurb="Delivery runs, production and stock — everything that moves water."
          groups={nav.operations}
          /* 3 columns, longest label "Inventory & supply purchases" (28
             chars ~= 212px): 64 + 3x(40+212) + 2x16 = 852px. */
          columns={3} widthRem={53.5} layout="grid"
        />

        <NavMegaMenu
          /* Named after all three columns now that Expenses is one of them —
             "Sales & Money" read as if the outflows lived somewhere else. */
          label="Sales, Expenses & Money" icon={Wallet}
          title="Sales, Expenses & Money"
          blurb="Orders, collections, expenses and cash."
          groups={nav.salesMoney}
          /* Same treatment as the poultry rail: three columns sized to their
             OWN content (fitColumns), not to an equal share -- equal columns
             would widen all three to the widest and hang the difference off the
             right edge as dead space.

             Derived with the formula at the top of this rail, INCLUDING its
             32px scrollbar gutter (the earlier version of this comment left the
             gutter out and was 2rem short):
               32 panel padding + 32 gutter + 2x16 grid gaps
               + per column: 16 px-2 + 16 icon + 8 gap + ~7.6px per character
             Sales "Customer Balances" 17ch=129 -> 169px; Expenses "Supplier
             Credits & Advances" 27ch=205 -> 245px; Money "Cash Transfers" /
             "Reconciliation" 14ch=106 -> 146px. 96 + 169 + 245 + 146 = 656px,
             so 42rem = 672px. Rows `truncate`, so err wide.
             (Was 35rem when Expenses topped out at "Supplier Payments", 41rem
             at "Capital Investments/Assets".) */
          columns={3} widthRem={42} layout="grid" fitColumns
        />

        {/* Trackers is a menu, not a destination — there is no landing page,
            so no viewAll. A report prints a period; an analytic is explored. */}
        <NavMegaMenu
          label="Trackers" icon={LineChart}
          title="Trackers"
          blurb="Explore where your stock actually moved."
          groups={nav.analytics}
          /* Longest label "Inventory tracker" (17 chars ~= 129px):
             64 + (40+129) = 233px. */
          columns={1} widthRem={15.5} layout="grid"
        />

        {/* Sourced from lib/reports/water-reports-config.ts — the single source
            of truth shared with the /water-reports index page. Keeps the
            "columns" layout so it renders exactly as it always has. */}
        <NavMegaMenu
          label="Reports" icon={BarChart3}
          title="Reports"
          blurb="Quickly access Business, Sales, Inventory, Production and Delivery reports."
          viewAll={{ href: "/water-reports", label: "View all reports →" }}
          triggerActiveHrefs={["/water-reports"]}
          groups={applyPageAccess(WATER_REPORT_NAV_GROUPS, permissions)}
          columns={4} widthRem={58}
        />

        <NavDropdown group={nav.quickLinks}
                     footer={<CustomiseQuickLinksButton onClick={() => setCustomiseOpen(true)} />} />

        <div className="ml-auto flex items-center gap-1">
          {/* Same panel treatment as the other menus, just one column wide —
              it only carries the user's own context. Companies is not here; it
              lives in Setup > Company. */}
          <NavMegaMenu
            label="System" icon={User}
            title="System"
            blurb="Alerts, activity and terms."
            groups={nav.system}
            /* Longest label "Terms & Conditions" (18 chars ~= 137px):
               64 + (40+137) = 241px. */
            columns={1} widthRem={15.5} layout="grid"
          />
        </div>
      </div>
    </div>
    <QuickLinksDialog open={customiseOpen} onOpenChange={setCustomiseOpen} nav={nav} />
    </>
  )
}

// Generic Company top-nav: same mega-menu pattern as Water/Hotel/Restaurant.
// Groups adapt based on business type — a school sees "Fees & Billing" and
// "School"; a shop sees "Quick Sale" and "Catalog & Stock".
function GenericTopNav({ permissions }: { permissions: ReturnType<typeof usePermissions> }) {
  const modules = useGenericModules()
  const nav = useMemo(() => buildGenericNavConfig(modules, permissions), [modules, permissions])
  const isSub = modules.isSubscriptionBusiness
  // The user's own Quick Links (318). null = never customised = the defaults.
  const quickLinkHrefs = useQuickLinkHrefs()
  const [customiseOpen, setCustomiseOpen] = useState(false)
  const quickNav = useMemo(
    () => genericQuickLinksNav(nav, quickLinkHrefs, modules.industry === "School"),
    [nav, quickLinkHrefs, modules.industry],
  )

  return (
    <>
    <div className="hidden lg:block bg-emerald-600 border-b border-emerald-700">
      <div className="flex items-center gap-1 px-4 pt-1.5 pb-2.5 nav-rail-scroll">
        <NavLink item={{ href: "/generic-dashboard", label: "Dashboard", icon: Home }} accent="emerald" />
        <div className="h-5 w-px bg-white/30 mx-1" />

        {/* Setup — first after Dashboard. Company, Finance, Delivery, People */}
        {nav.setup.length > 0 && (
          <NavMegaMenu
            label="Setup" icon={Settings}
            title="Setup"
            blurb="Company profile, finance, delivery and your team."
            groups={nav.setup}
            columns={2} widthRem={30} layout="grid" accent="emerald"
          />
        )}

        {/* Operations — one column per group (industry tools, Catalog & Stock,
            Logistics, Projects & Contracts), up to 4; 16rem per column. */}
        {nav.catalog.length > 0 && (
          <NavMegaMenu
            label="Operations" icon={ShoppingBag}
            title="Operations"
            blurb={modules.industry === "SaaS"
              ? "Your software business from first lead to daily running, plus stock and deliveries."
              : nav.catalog.length > 2
              ? "Products, inventory, deliveries, and your projects & contracts."
              : "Products, inventory, stock adjustments, deliveries and internal use."}
            groups={nav.catalog}
            columns={Math.min(4, nav.catalog.length) as 1 | 2 | 3 | 4}
            widthRem={Math.min(4, nav.catalog.length) * 16} layout="grid" accent="emerald"
          />
        )}

        {/* Sales, Expenses & Money — combined mega-menu matching poultry pattern.
            One column per group: Sales | Expenses | Money | Partnership &
            Capital (the 4th only when partnerships are on). 16rem per column
            keeps the longest label ("Supplier Credits & Advances") whole. */}
        <NavMegaMenu
          label="Sales, Expenses & Money" icon={Wallet}
          title="Sales, Expenses & Money"
          blurb={isSub
            ? `${modules.labels.customerPlural}, vendors, expenses, cash flow and payroll.`
            : "Sales, customers, suppliers, expenses, cash flow and payroll."}
          groups={[...nav.salesOrStudents, ...nav.expenses, ...nav.money]}
          columns={nav.money.length > 1 ? 4 : 3} widthRem={nav.money.length > 1 ? 64 : 48} layout="grid" accent="emerald"
        />

        {/* Billing — subscription businesses only */}
        {nav.billing.length > 0 && (
          <NavMegaMenu
            label={nav.billing[0]?.label ?? "Billing"} icon={Receipt}
            title={nav.billing[0]?.label ?? "Billing"}
            blurb={`${modules.labels.planPlural}, ${modules.labels.subscriptionPlural.toLowerCase()} and billing runs.`}
            groups={nav.billing}
            columns={1} widthRem={18} layout="grid" accent="emerald"
          />
        )}

        {/* School — only for schools */}
        {nav.school.length > 0 && (
          <NavMegaMenu
            label="School" icon={GraduationCap}
            title="School"
            blurb="Classes, academic terms and student attendance."
            groups={nav.school}
            columns={1} widthRem={18} layout="grid" accent="emerald"
          />
        )}

        {/* People / Employees — 2 columns: Team | Payroll & Advances */}
        {nav.people.length > 0 && (
          <NavMegaMenu
            label="Employees" icon={Users2}
            title={modules.industry === "School" ? "Staff & Teachers" : "Employees"}
            blurb="Staff, attendance, payroll and employee loans."
            groups={nav.people}
            columns={2} widthRem={30} layout="grid" accent="emerald"
          />
        )}

        {/* Reports — Financial, Sales & Stock, Subscription */}
        {nav.reports.length > 0 && (
          <NavMegaMenu
            label="Reports" icon={BarChart3}
            title="Reports"
            blurb="Profit & loss, cash flow, expense, sales, inventory and balance reports."
            viewAll={{ href: "/generic-reports", label: "View all reports →" }}
            triggerActiveHrefs={["/generic-reports"]}
            groups={nav.reports}
            /* Same frame as the poultry menu: groups flow down four columns,
               balanced by height. Fewer groups, fewer columns. */
            columns={nav.reports.length >= 4 ? 4 : nav.reports.length >= 3 ? 3 : 2}
            widthRem={nav.reports.length >= 4 ? 58 : nav.reports.length >= 3 ? 44 : 30} accent="emerald"
          />
        )}

        <NavDropdown group={quickNav.quickLinks} accent="emerald"
                     footer={<CustomiseQuickLinksButton onClick={() => setCustomiseOpen(true)} />} />

        {/* Admin — Account */}
        {nav.admin.length > 0 && (
          <NavMegaMenu
            label={permissions.isStaff ? "Staff" : "Admin"} icon={Settings}
            title={permissions.isStaff ? "Staff" : "Admin"}
            blurb="Account settings."
            groups={nav.admin}
            columns={1} widthRem={18} layout="grid" accent="emerald"
          />
        )}

        <div className="ml-auto flex items-center gap-1">
          <NavLink item={{ href: "/companies", label: "Companies", icon: Building2 }} accent="emerald" />
        </div>
      </div>
    </div>
    <QuickLinksDialog open={customiseOpen} onOpenChange={setCustomiseOpen} nav={quickNav} />
    </>
  )
}

function HotelTopNav({ permissions }: { permissions: ReturnType<typeof usePermissions> }) {
  const nav = useMemo(() => buildHotelNavConfig({ permissions }), [permissions])

  return (
    <div className="hidden lg:block bg-violet-600 border-b border-violet-700">
      <div className="flex items-center gap-1 px-4 pt-1.5 pb-2.5">
        <NavLink item={{ href: "/hotel-dashboard", label: "Dashboard", icon: Home }} accent="violet" />
        <div className="h-5 w-px bg-white/30 mx-1" />

        <NavMegaMenu
          label="Setup" icon={Settings}
          title="Setup"
          blurb="Hotel configuration, staff, finance and facilities."
          groups={nav.setup}
          columns={2} widthRem={26.5} layout="grid" accent="violet"
        />

        <NavMegaMenu
          label="Operations" icon={Factory}
          title="Operations"
          blurb="Front desk, guest services, rooms and housekeeping."
          groups={nav.operations}
          columns={3} widthRem={40} layout="grid" accent="violet"
        />

        <NavMegaMenu
          label="Finance" icon={Wallet}
          title="Sales, Expenses & Money"
          blurb="Sales, expenses, payments, payroll, cash and financial activity."
          groups={nav.salesMoney}
          columns={3} widthRem={41} layout="grid" fitColumns accent="violet"
        />

        <NavMegaMenu
          label="Restaurant" icon={ShoppingCart}
          title="Restaurant & Bar"
          blurb="Orders, menu, kitchen and tables."
          groups={nav.restaurant}
          columns={1} widthRem={14} layout="grid" accent="violet"
        />

        <NavMegaMenu
          label="Reports" icon={BarChart3}
          title="Reports"
          blurb="Revenue, occupancy, operations and audit reports."
          viewAll={{ href: "/hotel-reports", label: "View all reports →" }}
          triggerActiveHrefs={["/hotel-reports"]}
          groups={applyPageAccess(HOTEL_REPORT_NAV_GROUPS, permissions)}
          layout="grid" columns={3} widthRem={46} accent="violet"
        />

        <NavDropdown group={nav.quickLinks} accent="violet" />

        <div className="ml-auto flex items-center gap-1">
          <NavMegaMenu
            label="System" icon={User}
            title="System"
            blurb="Account and companies."
            groups={nav.system}
            columns={1} widthRem={13.5} layout="grid" accent="violet"
          />
        </div>
      </div>
    </div>
  )
}

function RestaurantTopNav({ permissions }: { permissions: ReturnType<typeof usePermissions> }) {
  // This component only ever renders for a Restaurant company, so the hook is
  // told so unconditionally. Nothing outside this function is touched.
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const { unseen: unseenOnlineOrders, pending: pendingGuestOrders } =
    useOnlineOrderCounts(activeFarmId, true)
  const nav = useMemo(
    () => buildRestaurantNavConfig({ unseenOnlineOrders, pendingGuestOrders }, permissions),
    [unseenOnlineOrders, pendingGuestOrders, permissions],
  )

  return (
    <div className="hidden lg:block bg-rose-600 border-b border-rose-700">
      <div className="flex items-center gap-1 px-4 pt-1.5 pb-2.5">
        <NavLink item={{ href: "/restaurant-dashboard", label: "Dashboard", icon: Home }} accent="rose" />
        <div className="h-5 w-px bg-white/30 mx-1" />

        <NavMegaMenu
          label="Setup" icon={Settings}
          title="Menu & Setup"
          blurb="Menu items, staff management, and restaurant configuration."
          groups={nav.setup}
          columns={2} widthRem={26} layout="grid" accent="rose"
        />

        {/* Orders + Kitchen + Dining merged into one panel so the rail stays
            on one line without a scrollbar. POS is the first row inside. */}
        <NavMegaMenu
          label="Orders" icon={ShoppingCart}
          title="Orders & Dining"
          blurb="Place orders, manage the kitchen, floor plan and reservations."
          groups={[...nav.ordersKitchen, ...nav.dining]}
          columns={3} widthRem={40} layout="grid" accent="rose"
        />

        {/* Delivery & Online + Inventory merged into Operations. */}
        <NavMegaMenu
          label="Operations" icon={Factory}
          title="Operations"
          blurb="Online ordering, delivery dispatch, ingredients and stock."
          groups={[...nav.deliveryOnline, ...nav.inventoryReports]}
          columns={3} widthRem={38} layout="grid" accent="rose"
        />

        <NavMegaMenu
          label="Finance" icon={Wallet}
          title="Sales, Expenses & Money"
          blurb="Sales, expenses, payments, payroll, cash and financial activity."
          groups={nav.salesMoney}
          columns={3} widthRem={41} layout="grid" fitColumns accent="rose"
        />

        <NavMegaMenu
          label="Reports" icon={BarChart3}
          title="Reports"
          blurb="Money, sales, menu, operations, guests and channels."
          viewAll={{ href: "/restaurant-reports", label: "View all reports →" }}
          triggerActiveHrefs={["/restaurant-reports"]}
          groups={applyPageAccess(RESTAURANT_REPORT_NAV_GROUPS, permissions)}
          layout="grid" columns={3} widthRem={46} accent="rose"
        />

        <NavMegaMenu
          label="Growth" icon={Heart}
          title="Customers & Growth"
          blurb="CRM, loyalty rewards, events, gift cards, and notifications."
          groups={nav.growth}
          columns={2} widthRem={30} layout="grid" accent="rose"
        />

        <NavDropdown group={nav.quickLinks} accent="rose" />

        <div className="ml-auto flex items-center gap-1">
          <NavMegaMenu
            label="System" icon={User}
            title="System"
            blurb="Account and companies."
            groups={nav.system}
            columns={1} widthRem={14} layout="grid" accent="rose"
          />
        </div>
      </div>
    </div>
  )
}

// Livestock: the poultry bar's layout, built from buildLivestockNavConfig and
// tinted an earthy amber-800 so it never reads as Poultry's orange-500. A menu
// appears only once it has a page in it.
function LivestockTopNav({ permissions, onOpenAlerts, alertCount, quickLinkHrefs, features }: {
  permissions: ReturnType<typeof usePermissions>
  onOpenAlerts: () => void
  alertCount: number
  quickLinkHrefs: string[] | null | undefined
  features: Pick<LivestockNavDeps, "showEggFeatures" | "showMilkFeatures" | "showBreedingFeatures">
}) {
  const nav = useMemo(
    () => buildLivestockNavConfig({ permissions, onOpenAlerts, alertCount, quickLinkHrefs, ...features }),
    [permissions, onOpenAlerts, alertCount, quickLinkHrefs, features],
  )
  return (
    <div className="hidden lg:block bg-amber-800 border-b border-amber-900">
      <div className="flex items-center gap-1 px-4 pt-1.5 pb-2.5 nav-rail-scroll">
        <NavLink item={{ href: "/livestock-dashboard", label: "Dashboard", icon: PawPrint }} accent="amber" />
        <div className="h-5 w-px bg-white/30 mx-1" />
        {navSectionHasRows(nav.setup) && (
          <NavMegaMenu label="Setup" icon={Settings} title="Setup"
            blurb="Pens, animal groups, species, products, delivery, customers and your team."
            groups={nav.setup} columns={3} widthRem={41} layout="grid" accent="amber" />
        )}
        {navSectionHasRows(nav.operations) && (
          <NavMegaMenu label="Operations" icon={Factory} title="Operations"
            blurb="Production, stock and health, deliveries and purchases."
            groups={nav.operations} columns={2} widthRem={36} layout="grid" accent="amber" />
        )}
        {navSectionHasRows(nav.salesMoney) && (
          <NavMegaMenu label="Sales, Expenses & Money" icon={Wallet} title="Sales, Expenses & Money"
            blurb="Orders, collections, expenses, cash flow and payroll."
            groups={nav.salesMoney} columns={3} widthRem={41} layout="grid" fitColumns accent="amber" />
        )}
        {navSectionHasRows(nav.analytics) && (
          <NavMegaMenu label="Trackers" icon={BarChart3} title="Trackers" blurb="Day-to-day trackers."
            groups={nav.analytics} columns={1} widthRem={19} layout="grid" accent="amber" />
        )}
        {/* Poultry's Reports menu, beside Trackers. */}
        {permissions.featureAccess.canViewReports && navSectionHasRows(nav.reports) && (
          <NavMegaMenu label="Reports" icon={BarChart3} title="Reports"
            blurb="Money, production, feed, animals, health and dashboards."
            viewAll={{ href: "/livestock/reports", label: "View all reports →" }}
            triggerActiveHrefs={["/livestock/reports"]}
            groups={nav.reports} columns={4} widthRem={58} accent="amber" />
        )}
        {navSectionHasRows(nav.tools) && (
          <NavMegaMenu label="Tools" icon={Wrench} title="Tools"
            blurb="Jobs across many groups at once, and the farm's checks."
            groups={nav.tools} columns={1} widthRem={19} layout="grid" accent="amber" />
        )}
        {nav.quickLinks.items.length > 0 && <NavDropdown group={nav.quickLinks} accent="amber" />}
        <div className="ml-auto flex items-center gap-1">
          <NavMegaMenu label="System" icon={User} title="System" blurb="Alerts, activity, help, terms."
            groups={nav.system} columns={1} widthRem={15.5} layout="grid" accent="amber" />
        </div>
      </div>
    </div>
  )
}

export function TopNavigation() {
  const permissions = usePermissions()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  // EVERY hook must be read before the farm-type early returns below, or the
  // hook COUNT changes with the company type and React throws "Rendered fewer
  // hooks than expected".
  //
  // That is not theoretical: activeFarmType comes from a PERSISTED store, so the
  // first paint has it undefined and falls through to the Poultry path at the
  // bottom -- six hooks -- and the moment rehydration sets it to "Water" this
  // function returns at four. Two of these were moved up once for exactly that
  // reason and the two below them were left behind, which crashed every Water
  // page that renders DashboardHeader.
  //
  // The two poultry-only values are read unconditionally and simply go unused in
  // the other branches. A hook is not free to skip.
  const openAlerts = useAlertsStore((s) => s.open)
  const alertCount = useAlertsStore((s) => s.alerts.length)
  const quickLinkHrefs = useQuickLinkHrefs()
  const showEggFeatures = usePoultryEggFeatures()
  const showBroilerFeatures = usePoultryBroilerFeatures()
  const [customiseOpen, setCustomiseOpen] = useState(false)
  const livestockFeatures = useLivestockFeatures()

  // Water and Generic companies each get their own nav rail — falling through
  // to the Poultry layout below would show "Flocks / Houses / Egg sorting" on
  // a Generic company sidebar, which is what the user is hitting right now.
  if (activeFarmType === "Water") {
    return <WaterTopNav permissions={permissions} />
  }
  if (activeFarmType === "Generic") {
    return <GenericTopNav permissions={permissions} />
  }
  if (activeFarmType === "Hotel") {
    return <HotelTopNav permissions={permissions} />
  }
  if (activeFarmType === "Restaurant") {
    return <RestaurantTopNav permissions={permissions} />
  }
  if (activeFarmType === "Livestock") {
    return <LivestockTopNav permissions={permissions} onOpenAlerts={openAlerts} alertCount={alertCount} quickLinkHrefs={quickLinkHrefs}
      features={{ showEggFeatures: livestockFeatures.eggs, showMilkFeatures: livestockFeatures.milk, showBreedingFeatures: livestockFeatures.breeding }} />
  }

  // 2026-08-07: same treatment as the water rail — nine near-identical narrow
  // dropdowns collapse into grouped panels. Contents live in
  // lib/nav/poultry-nav-config.ts. The sidebar and mobile nav keep their own
  // copies and were left alone.
  //
  // quickLinkHrefs and customiseOpen are read at the top of the function, above
  // the early returns — see the note there.
  const nav = buildPoultryNavConfig({ permissions, onOpenAlerts: openAlerts, alertCount, quickLinkHrefs, showEggFeatures, showBroilerFeatures })

  return (
    <>
      <div className="hidden lg:block bg-orange-500 border-b border-orange-600">
        <div className="flex items-center gap-1 px-4 pt-1.5 pb-2.5 nav-rail-scroll">
          <NavLink item={{ href: "/dashboard", label: "Dashboard", icon: Home }} accent="orange" />
          <div className="h-5 w-px bg-white/30 mx-1" />

          <NavMegaMenu
            label="Setup" icon={Settings}
            title="Setup"
            blurb="Houses, flocks, products, delivery, customers and your team."
            groups={nav.setup}
            /* 6 groups over 3 columns = a 2x3 block: Company | Delivery |
               Production on the first row, Finance | Farm | People on the
               second. The order lives in lib/nav/poultry-nav-config.ts and the
               grid fills row by row, so the two must stay in step.
               "Batches (Bird Purchases)" (Farm group) is the longest label at
               ~182px in Geist-Medium (the active row's weight), so a column
               needs ~225px: 64 + 3x225 + 2x16 = 771px -> 48.5rem. Rows
               `truncate`, so err wide. */
            columns={3} widthRem={48.5} layout="grid" accent="orange"
          />

          <NavMegaMenu
            label="Operations" icon={Factory}
            title="Operations"
            blurb="Production, flock purchases, deliveries, stock and health."
            groups={nav.operations}
            /* 4 groups over 2 columns = a 2x2 block, and it's those two long
               labels that set the floor: "Batches (Bird Purchases)" is ~182px in
               Geist-Medium (the active row's weight) and "Inventory & Supply
               Purchases" ~205px, so a column needs ~245px:
               64 + 2x245 + 16 = 570px. Shorten both and this drops to ~27.5rem. */
            columns={2} widthRem={36} layout="grid" accent="orange"
          />

          <NavMegaMenu
            /* Named after all three columns now that Expenses is one of them —
               "Sales & Money" read as if the outflows lived somewhere else. */
            label="Sales, Expenses & Money" icon={Wallet}
            title="Sales, Expenses & Money"
            blurb="Orders, collections, expenses, cash flow and payroll."
            groups={nav.salesMoney}
            /* Three columns sized to their OWN content (fitColumns), not to an
               equal share: Sales' longest label is "Customer Balances",
               Expenses' is "Capital Investments/Assets" and Money's is
               "Reconciliation", and equal columns would widen ALL THREE to the
               widest and hang the difference off the right edge as dead space.

               Derived with the formula documented on the water rail above --
               INCLUDING its 32px scrollbar gutter, which the earlier version of
               this comment left out:
                 32 panel padding + 32 gutter + 2x16 grid gaps
                 + per column: 16 px-2 + 16 icon + 8 gap + ~7.6px per character
               Customer Balances 17ch=129 -> 169px; Capital Investments/Assets
               26ch=198 -> 238px (it edges out "Deferred inventory cost" 23ch);
               Reconciliation 14ch=106 -> 146px. 96 + 169 + 238 + 146 = 649px,
               so 41rem = 656px. Rows use `truncate` -- too narrow silently eats
               letters rather than reflowing -- so err wide.
               (Was 35rem when Expenses topped out at "Supplier Payments".) */
            columns={3} widthRem={41} layout="grid" fitColumns accent="orange"
          />

          <NavMegaMenu
            label="Trackers" icon={BarChart3}
            title="Trackers"
            blurb="Day-to-day tracker"
            groups={nav.analytics}
            /* "Ingredients only tracker" is the longest label and sets the
               floor, having just overtaken "Feed inventory tracker" (22 chars),
               which in turn overtook the 18-char "Medication tracker" this
               width was originally derived for. Each time, the rows' `truncate`
               silently ate the end of the new label until the width followed.
               24 chars ~= 182px in Geist-Medium (the active row's weight) plus
               40px of icon, gap and row padding, plus the panel's 64px (32
               padding + 32 scrollbar gutter) = 286px. 18rem = 288px would clear
               it by under 2px, which is inside the error of the ~7.6px/char
               estimate; 19rem = 304px keeps a real margin.
               Rows truncate rather than reflow, so err wide. */
            columns={1} widthRem={19} layout="grid" accent="orange"
          />

          {/* Sourced from lib/reports/poultry-reports-config.ts — the single
              source of truth shared with the /poultry/reports catalogue. Keeps
              the "columns" layout so it renders exactly as it always has. */}
          {permissions.featureAccess.canViewReports && (
            <NavMegaMenu
              label="Reports" icon={BarChart3}
              title="Reports"
              blurb="Money, production, feed, birds, health and dashboards."
              viewAll={{ href: "/poultry/reports", label: "View all reports →" }}
              triggerActiveHrefs={["/reports", "/poultry/reports"]}
              groups={applyPageAccess(POULTRY_REPORT_NAV_GROUPS, permissions)}
              /* Four groups of 8/6/9/6 over four columns — one group per
                 column, with Overview & Dashboards last. */
              columns={4} widthRem={58} accent="orange"
            />
          )}

          <NavMegaMenu
            label="Tools" icon={Wrench}
            title="Tools"
            /* Says what the menu is FOR: why these are not simply part of
               Setup. Setup is configuration you revisit; Tools are jobs run at
               a point in a farm's or a flock's life -- onboarding once, closing
               a flock once at its end. */
            blurb="Jobs run once: onboarding a farm, closing out a finished flock."
            groups={nav.tools}
            /* Same single-column panel as Trackers, and the same 19rem: its
               longest row, "Ingredients only tracker" at 24 chars, is wider
               than anything here, so this width already clears "Initial Farm
               Setup" with room to spare. Matching it keeps the two narrow
               dropdowns the same object rather than two near-misses.

               The active row is highlighted again now that the panel has two
               rows (it was switched off while one row made the fill colour the
               whole interior). */
            columns={1} widthRem={19} layout="grid" accent="orange"
          />

          <NavDropdown group={nav.quickLinks} accent="orange"
                       footer={<CustomiseQuickLinksButton onClick={() => setCustomiseOpen(true)} />} />

          <div className="ml-auto flex items-center gap-1">
            {/* Billing, Terms and Help Center used to be pinned here; they now
                live in Sales, Expenses & Money and System respectively. */}
            <NavMegaMenu
              label="System" icon={User}
              title="System"
              blurb="Alerts, activity, help, terms."
              groups={nav.system}
              /* "Terms & Conditions" is the longest label at 137px in
                 Geist-Medium (the active row's weight) plus 40px of icon, gap and
                 row padding, plus the panel's 64px = 241px. The Alerts row also
                 carries a count badge, but at 44px of text it stays well clear. */
              columns={1} widthRem={15.5} layout="grid" accent="orange"
            />
          </div>
        </div>
      </div>

      <QuickLinksDialog open={customiseOpen} onOpenChange={setCustomiseOpen} nav={nav} />

      {/* Mobile: top nav replaced by MobileBottomNav (bottom tab bar) */}
    </>
  )
}



