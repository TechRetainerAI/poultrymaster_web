"use client"

import { useState, useTransition, useEffect, useMemo, Fragment } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { usePermissions } from "@/hooks/use-permissions"
import { applyPageAccess } from "@/lib/iam/nav-access"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  BarChart3,
  Users,
  Building2,
  User,
  Settings,
  ChevronDown,
  Home,
  FileText,
  Package,
  PackageMinus,
  DollarSign,
  LogOut,
  ShoppingCart,
  UserCog,
  Bell,
  ListTodo,
  BookOpen,
  Menu,
  X,
  Activity,
  Wallet,
  Tag,
  Calculator,
  Landmark,
  ArrowLeftRight,
  PiggyBank,
  CalendarCheck,
  Boxes,
  CreditCard,
  Truck,
  Droplets,
  ShoppingBag,
  Receipt,
  Users2,
  Banknote,
  Wrench,
  Cog,
  Briefcase,
  CalendarDays,
  Shield,
  UtensilsCrossed,
  History,
  Scale,
  Coins,
  Repeat,
  CalendarClock,
  Inbox,
  Factory,
  Star,
  Zap,
  GraduationCap,
  ClipboardCheck,
  PlayCircle,
  PawPrint,
  LifeBuoy,
} from "lucide-react"
import { InventoryLogo } from "@/components/auth/logo"
import { useAlertsStore, type AlertItem } from "@/lib/store/alerts-store"
import { useSidebarStore } from "@/lib/store/sidebar-store"
import { useAuthStore } from "@/lib/store/auth-store"
import { useOnlineOrderCounts } from "@/lib/utils/online-order-alerts"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { isFinancialNavItemVisible } from "@/lib/utils/financial-nav-access"
import { filterWaterNavItems } from "@/lib/utils/water-nav-access"
import { filterHotelNavItems } from "@/lib/utils/hotel-nav-access"
import { filterRestaurantNavItems } from "@/lib/utils/restaurant-nav-access"
import { useLogout } from "@/hooks/use-logout"
import { buildPoultryNavConfig } from "@/lib/nav/poultry-nav-config"
import { buildWaterNavConfig } from "@/lib/nav/water-nav-config"
import { buildHotelNavConfig } from "@/lib/nav/hotel-nav-config"
import { buildRestaurantNavConfig } from "@/lib/nav/restaurant-nav-config"
import { buildGenericNavConfig, genericQuickLinksNav } from "@/lib/nav/generic-nav-config"
import { buildLivestockNavConfig, navSectionHasRows } from "@/lib/nav/livestock-nav-config"
import { useLivestockFeatures } from "@/hooks/use-livestock-species"
import { useQuickLinkHrefs } from "@/lib/store/quick-links-store"
import { QuickLinksDialog } from "@/components/dashboard/quick-links-dialog"
import { navPathActive, type MegaMenuGroup, type NavAccent, type NavGroup } from "@/lib/nav/nav-model"
import { SidebarFlyoutMenu } from "@/components/dashboard/nav/sidebar-flyout-menu"
import { POULTRY_REPORT_NAV_GROUPS, WATER_REPORT_NAV_GROUPS, HOTEL_REPORT_NAV_GROUPS, RESTAURANT_REPORT_NAV_GROUPS } from "@/lib/nav/report-nav-adapters"

/** A titled, collapsible block of sidebar rows. */
type SidebarGroup = { key: string; title: string; items: SidebarItem[] }

/**
 * Top-nav mega-menu groups -> sidebar groups.
 *
 * The Poultry and Water rails are built from lib/nav/*-nav-config.ts, and this
 * rail now reads the SAME configs instead of keeping its own hand-written copy
 * of every row. That copy is what let the two surfaces drift: rows the rail had
 * and the sidebar did not, labels that said "Birds left tracker" in one place
 * and "Birds tracker" in the other. There is one list now, and it is the rail's.
 *
 * What the conversion has to handle:
 *   * `title` here is `label` there,
 *   * `visible: false` rows are permission-gated out and must be dropped before
 *     the empty-group check, not after,
 *   * action rows (Alerts) carry an onClick and no href, which this rail
 *     already supports via isButton — unlike the mobile sheet's version of this
 *     adapter, which drops them.
 *
 * `titlePrefix` exists for Setup. Its columns include Delivery and Production,
 * which collide with the Operations columns of the same name; in the rail they
 * sit in different menus and cannot be confused, but this is one flat list.
 */
const fromMegaMenu = (
  groups: MegaMenuGroup[],
  keyPrefix: string,
  titlePrefix = "",
): SidebarGroup[] =>
  groups
    .map((g) => ({
      key: `${keyPrefix}:${g.key}`,
      title: `${titlePrefix}${g.label}`,
      items: g.items
        .filter((i) => i.visible !== false)
        .map((i): SidebarItem => ({
          // Action rows have no href. "#" is never navigated to — isButton
          // renders a <button> — but it is what keys the row in renderGroup.
          href: i.href ?? `#${i.id}`,
          label: i.title,
          icon: i.icon,
          ...(i.onClick ? { isButton: true, onClick: i.onClick } : {}),
          ...(i.badge !== undefined ? { badge: i.badge } : {}),
        })),
    }))
    .filter((g) => g.items.length > 0)

/** The rail's Quick Links is a plain NavGroup, not a mega-menu. Restaurant's
 *  sidebar still uses it (Quick Links group) -- do not remove while it does. */
const fromNavGroup = (group: NavGroup): SidebarItem[] =>
  group.items.map((i) => ({ href: i.href, label: i.label, icon: i.icon }))

interface SidebarProps {
  onLogout?: () => void
}

/** A sidebar row. `isButton`/`onClick`/`badge` are for rows that trigger an
 *  action instead of navigating — currently just Alerts. */
type SidebarItem = {
  id?: string
  href: string
  label: string
  icon: any
  isButton?: boolean
  onClick?: () => void
  badge?: number
  /**
   * Tint the whole row, not just the count pill, while the badge is above zero.
   * A red dot on the right of a dark row is easy to miss on a rail this long;
   * a row that has changed colour is not. Opt-in, because a badge that is
   * merely informational (Alerts) should not repaint the sidebar.
   */
  alertOnBadge?: boolean
}

export function DashboardSidebar({ onLogout }: SidebarProps) {
  const pathname = usePathname()
  const router = useRouter()
  // Several pages render <DashboardSidebar /> without an onLogout prop, which
  // left the Logout button dead on those pages. Fall back to the shared hook.
  // Pages still pass their own onLogout (which only cleared this browser).
  // Logout always goes through the shared sign-out now, so the session also
  // ends on the server and in the other tabs.
  void onLogout
  const doLogout = useLogout()
  const permissions = usePermissions()
  const isMobile = useIsMobile()
  // The fixed rail exists from lg (1024px) up; below that the sidebar is the
  // slide-in drawer. Menus open BESIDE the rail and IN PLACE inside the drawer,
  // so this -- not isMobile's 768px -- is what decides which. (Between 768 and
  // 1023 the drawer used to try to open panels beside itself.)
  const [isDesktop, setIsDesktop] = useState(false)
  useEffect(() => {
    const mql = window.matchMedia("(min-width: 1024px)")
    const sync = () => setIsDesktop(mql.matches)
    sync()
    mql.addEventListener("change", sync)
    return () => mql.removeEventListener("change", sync)
  }, [])
  const [isPending, startTransition] = useTransition()
  const alerts = useAlertsStore((s: { alerts: AlertItem[]; open: () => void }) => s.alerts)
  const openAlerts = useAlertsStore((s: { alerts: AlertItem[]; open: () => void }) => s.open)
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const isWater = activeFarmType === "Water"
  const isGeneric = activeFarmType === "Generic"
  const isHotel = activeFarmType === "Hotel"
  const isRestaurant = activeFarmType === "Restaurant"
  const isLivestock = activeFarmType === "Livestock"
  // Poultry is the fallback type everywhere below, so it must exclude every
  // other type by name -- Livestock included, or it would get the poultry rail.
  const isOtherType = isWater || isGeneric || isHotel || isRestaurant || isLivestock
  // Online orders arrive without anyone touching a till. All Orders carries a
  // count of the ones nobody has looked at yet; New Guest Orders carries the
  // ones still waiting to be accepted. Returns zeroes for every other company
  // type, so it is safe to call here rather than behind a branch.
  const { unseen: unseenOnline, pending: pendingOnline } = useOnlineOrderCounts(activeFarmId, isRestaurant)
  const { isCollapsed, toggle, isMobileOpen, toggleMobile, setMobileOpen } = useSidebarStore()
  // 318. null = never customised = the config's defaults, which is also what
  // renders while it loads.
  const quickLinkHrefs = useQuickLinkHrefs()
  // Safe on every company type: the query only runs on a Livestock company.
  const livestockFeatures = useLivestockFeatures()
  const [customiseOpen, setCustomiseOpen] = useState(false)

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    farm: true,
    production: true,
    analytics: true,
    inventory: true,
  })

  // Close mobile sidebar when route changes
  useEffect(() => {
    if (isMobile) {
      setMobileOpen(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, isMobile])

  // Desktop sidebar defaults to EXPANDED for every company type (Poultry, Water,
  // Generic). Users can collapse it and that choice persists (sidebar-store,
  // default isCollapsed:false) — we intentionally do NOT force a state per farm
  // type on load, so the user's preference sticks across pages and sessions.

  // Close mobile sidebar on escape key and prevent body scroll when open
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isMobile && isMobileOpen) {
        setMobileOpen(false)
      }
    }
    
    if (isMobile && isMobileOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    
    window.addEventListener('keydown', handleEscape)
    return () => {
      window.removeEventListener('keydown', handleEscape)
      document.body.style.overflow = ''
    }
  }, [isMobile, isMobileOpen, setMobileOpen])

  // A group with no entry is OPEN (renderGroup reads `!== false`), so toggling
  // flips that reading. `!prev[k]` turned undefined into true, and the first
  // click on any heading did nothing.
  const toggleGroup = (groupName: string) => {
    setOpenGroups((prev) => ({ ...prev, [groupName]: prev[groupName] === false }))
  }

  const handleLinkClick = () => {
    if (isMobile) {
      setMobileOpen(false)
    }
  }

  // Navigation items.
  //
  // Poultry and Water no longer spell their rows out here. Both rails are
  // generated from the same lib/nav/*-nav-config.ts the top nav is built from,
  // and rendered in the top nav's own order, so the two surfaces cannot say
  // different things about the same farm. See fromMegaMenu above.
  //
  // The other company types still carry their lists below; their configs are
  // either built inline in top-nav.tsx (Generic) or not yet adopted here.

  const TEMP_SHOW_PAYMENTS_LINK = true
  // The financial allow-list is default-deny and keyed on href, so it has to
  // follow each row into whichever of the three groups below it lands in.
  const gateFinancial = (items: SidebarItem[]) =>
    items.filter((item) =>
      isFinancialNavItemVisible(item.href, permissions.featureAccess, permissions.isAdmin, {
        tempShowPayments: TEMP_SHOW_PAYMENTS_LINK,
      })
    )

  // Water company nav items (shown when activeFarmType === "Water")
  // James (2026-06-02): regrouped to surface Delivery and Production as
  // first-class sections (previously buried in Admin/Setup). Quick Links is
  // the old "Daily operations" group but renamed and used as a fast-access
  // shortcut bar — the items it points to also live in their canonical group
  // so navigation stays consistent.
  //
  // Every water group below is run through `gateWater`, which drops the items
  // this user's Staff Page Access flags don't cover (lib/utils/water-nav-access).
  // Before this the water rail was entirely ungated — the flags only ever
  // applied to the poultry routes.
  const gateWater = <T extends { href: string }>(items: T[]) =>
    filterWaterNavItems(items, permissions.featureAccess, permissions.isAdmin)

  // Only the Reports row is still written out here. Everything else on the
  // water rail comes from buildWaterNavConfig below. The rail reaches its
  // report catalogue through the Reports menu's own trigger and "View all
  // reports" link, neither of which survives as a config row, so the sidebar
  // needs this one link of its own.
  const waterReportsItems = gateWater([
    { href: "/water-reports", label: "Reports", icon: BarChart3 },
  ])

  // Generic Company nav items (shown when activeFarmType === "Generic")
  // Module settings and the industry vocabulary, shared with the top nav and
  // the mobile bar through one cached hook.
  const genericModules = useGenericModules()

  // Generic sidebar: built from the shared nav config so the sidebar and
  // top-nav always agree on labels and visibility.
  const genericNav = useMemo(() => buildGenericNavConfig(genericModules, permissions), [genericModules, permissions])
  const genericQuickNav = useMemo(
    () => (isGeneric ? genericQuickLinksNav(genericNav, quickLinkHrefs, genericModules.industry === "School") : null),
    [isGeneric, genericNav, quickLinkHrefs, genericModules.industry],
  )
  const isSchool = genericModules.industry === "School"
  const isSub = genericModules.isSubscriptionBusiness

  // Flatten MegaMenuGroup[] → NavItem[] for renderGroup
  // MegaMenuItem uses { id, title, icon, href } while the sidebar needs { href, label, icon }
  const flat = (groups: { items: { href?: string; title: string; icon: any }[] }[]) =>
    groups.flatMap((g) => g.items.filter((i) => i.href).map((i) => ({ href: i.href!, label: i.title, icon: i.icon })))

  const genericCatalogItems = flat(genericNav.catalog)
  const genericSubscriptionItems = flat(genericNav.billing)
  const genericSalesItems = flat(genericNav.salesOrStudents)
  const genericPurchasingItems = flat(genericNav.expenses)
  const genericMoneyItems = flat(genericNav.money)
  const genericPeopleItems = flat(genericNav.people)
  const genericSchoolItems = flat(genericNav.school)
  const genericSetupItems = flat(genericNav.setup)
  const genericAdminItems = flat(genericNav.admin)

  // Hotel company nav items (shown when activeFarmType === "Hotel")
  const gateHotel = <T extends { href: string }>(items: T[]) =>
    filterHotelNavItems(items, permissions.featureAccess, permissions.isAdmin)

  // Kept as a gate and inlineLead for the mobile drawer's Reports section.
  const hotelReportsItems = gateHotel([
    { href: "/hotel-reports", label: "All Reports", icon: BarChart3 },
  ])

  // Restaurant company nav items (shown when activeFarmType === "Restaurant")
  // Restaurant — grouped to match the top-nav mega menus
  const gateRestaurant = <T extends { href: string }>(items: T[]) =>
    filterRestaurantNavItems(items, permissions.featureAccess, permissions.isAdmin)

  // The rail links to the catalog; the 24 individual reports live under it.
  // Kept as a gate and inlineLead for the mobile drawer's Reports section.
  const restaurantReportsItems = gateRestaurant([
    { href: "/restaurant-reports", label: "Reports", icon: BarChart3 },
  ])

  // System — was a flat, unlabelled block at the bottom of the rail; now a real
  // collapsible group so it matches the top nav's System menu. Order and every
  // permission / farm-type guard are carried over unchanged from that block.
  // ------------------------------------------------------------------ nav
  // The rail's own config, for the two company types that have adopted it.
  // Plain function calls, not hooks, so building one only for the active type
  // cannot change hook order.
  const poultryNav = !isOtherType
    ? buildPoultryNavConfig({ permissions, onOpenAlerts: openAlerts, alertCount: alerts.length, quickLinkHrefs })
    : null
  const waterNav = isWater
    ? buildWaterNavConfig({ permissions, onOpenAlerts: openAlerts, alertCount: alerts.length, quickLinkHrefs })
    : null
  // Hotel and Restaurant are fully generated from their nav configs, the same
  // way Poultry and Water are, so the sidebar and top nav cannot drift apart.
  const hotelNav = isHotel ? buildHotelNavConfig({ permissions }) : null
  const livestockNav = isLivestock
    ? buildLivestockNavConfig({ permissions, onOpenAlerts: openAlerts, alertCount: alerts.length, quickLinkHrefs, showEggFeatures: livestockFeatures.eggs, showMilkFeatures: livestockFeatures.milk, showBreedingFeatures: livestockFeatures.breeding })
    : null
  const restaurantNav = isRestaurant ? buildRestaurantNavConfig({ unseenOnlineOrders: unseenOnline, pendingGuestOrders: pendingOnline }, permissions) : null

  // Reports is a menu on the rail, not a config section: its contents come from
  // lib/reports/*-reports-config.ts and run to dozens of rows, which would bury
  // everything else in a vertical rail. Both surfaces get the same two ways in
  // that the mobile sheet already uses — the dashboard and the catalogue.
  const poultryReportsItems: SidebarItem[] = permissions.featureAccess.canViewReports
    ? [
        { href: "/reports",         label: "Reports Dashboard", icon: BarChart3 },
        { href: "/poultry/reports", label: "All reports",       icon: BookOpen },
      ]
    : []

  const systemItems: SidebarItem[] = [
    ...((permissions.isAdmin || permissions.featureAccess.canSeeEmployees)
      ? [{ href: "/employees", label: "Users & Permissions", icon: UserCog }] : []),
    // #28: /reports is the poultry report page. Water, Generic, and Hotel have their own.
    ...((permissions.featureAccess.canViewReports && !isOtherType)
      ? [{ href: "/reports", label: "Reports", icon: BarChart3 }] : []),
    { href: "/profile", label: "Account", icon: User },
    // Resources is poultry-specific (vaccination / feed / medication schedules).
    ...((!isOtherType) ? [{ href: "/resources", label: "Resources", icon: BookOpen }] : []),
    { href: "#", label: "Alerts", icon: Bell, isButton: true, onClick: openAlerts, badge: alerts.length },
    { href: "/companies", label: "Companies", icon: Building2 },
    // Subscription billing is the ACCOUNT's own, not the company's trading
    // money, so it sits beside Companies and Account rather than among Cash
    // Flow and Loans. Same gate it had in the money group, carried across with
    // it -- and because systemItems is shared, every company type now has a
    // link to its own subscription instead of only Poultry.
    ...gateFinancial([{ href: "/business-office/billing", label: "Billing", icon: CreditCard }]),
    ...(permissions.featureAccess.canViewActivityLog
      ? [{ href: "/audit-logs", label: "Activity Log", icon: Activity }] : []),
    // The poultry farm profile. Water, Generic and Hotel have their own setup links
    // in their groups above; this is the equivalent row for Poultry, pointing at the
    // database-backed pages rather than /settings (now only a redirect).
    ...((!isOtherType && permissions.featureAccess.canViewSettings)
      ? [{ href: "/poultry-setup?section=production", label: "Production Setup", icon: Settings },
         { href: "/poultry-setup?section=business", label: "Business Setup", icon: Settings }] : []),
    // Configuration, but a finance decision: it changes what the owner reads as
    // profit, so it follows the financial flag rather than the settings one.
    ...((!isOtherType && permissions.featureAccess.canViewFinancial)
      ? [{ href: "/poultry-financial-settings", label: "Financial Settings", icon: Coins }] : []),
    { href: "/terms", label: "Terms & Conditions", icon: ListTodo },
  ]

  // Single items (no group)
  const renderNavItem = (
    item: { href: string; label: string; icon: any },
    isButton = false,
    onClick?: () => void,
    badge?: number,
    alertOnBadge = false
  ) => {
    // Page access: the sidebar keeps its own copies of some rows, so every row
    // is checked here with the same rule as the page guard.
    if (!isButton && item.href && !permissions.canOpen(item.href)) return null
    const isActive =
      pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`))
    const Icon = item.icon
    // Something has arrived that nobody has looked at. Only ever applied to a
    // row that asked for it, and never to the row you are already standing on —
    // the active state is the stronger signal and they would fight each other.
    const alerting = alertOnBadge && !!badge && badge > 0 && !isActive

    const content = (
      <div
        className={cn(
          // 14px, matching the menu rows (see nav/sidebar-flyout-menu.tsx).
          "flex items-center gap-2 px-4 pr-1 py-2.5 text-sm leading-5 font-medium rounded-md transition-colors relative",
          isActive
            ? "bg-slate-700 text-white border-l-[3px] border-blue-400 pl-[10px]"
            : alerting
              ? "bg-rose-950/50 text-rose-50 hover:bg-rose-900/50 border-l-[3px] border-rose-400 pl-[10px]"
              : "text-slate-300 hover:bg-slate-800 hover:text-white border-l-[3px] border-transparent pl-[10px]",
          isCollapsed && !isMobile ? "justify-center px-2 pl-2" : ""
        )}
      >
        <Icon className={cn("shrink-0", isCollapsed && !isMobile ? "h-5 w-5" : "h-[18px] w-[18px]",
          isActive ? "text-blue-400" : alerting ? "text-rose-300" : "text-slate-400")} />
        {(!isCollapsed || isMobile) && (
          <span className="min-w-0 break-words leading-tight">{item.label}</span>
        )}
        {badge && badge > 0 && (!isCollapsed || isMobile) && (
          <span className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 rounded-full bg-red-500 text-white text-[10px] font-bold px-1.5">
            {badge > 99 ? '99+' : badge}
          </span>
        )}
        {/* Collapsed rail: no room for the pill, and the tooltip needs a hover to
            find. A dot on the icon is the only thing that still reads at 56px.
            Gated on alertOnBadge rather than on badge alone, so this stays off
            every other company type's rail — Alerts is badged on Poultry, Water,
            Generic and Hotel, and none of them asked for a dot. */}
        {alerting && isCollapsed && !isMobile && (
          <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500 ring-2 ring-slate-900" />
        )}
      </div>
    )

    if (isCollapsed && !isMobile) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            {isButton ? (
              <button onClick={onClick} className="w-full">
                {content}
              </button>
            ) : (
              <Link href={item.href} prefetch={true} className="block" onClick={handleLinkClick}>
                {content}
              </Link>
            )}
          </TooltipTrigger>
          <TooltipContent side="right" className="bg-slate-800 text-white border-slate-700">
            {item.label}
            {badge && badge > 0 && (
              <span className="ml-2 inline-flex items-center justify-center min-w-[18px] h-[18px] rounded-full bg-red-500 text-white text-[10px] px-1">
                {badge > 99 ? '99+' : badge}
              </span>
            )}
          </TooltipContent>
        </Tooltip>
      )
    }

    return isButton ? (
      <button onClick={onClick} className="w-full text-left">
        {content}
      </button>
    ) : (
      <Link href={item.href} prefetch={true} className="block" onClick={handleLinkClick}>
        {content}
      </Link>
    )
  }

  const renderGroup = (title: string, allItems: SidebarItem[], groupKey: string) => {
    const items = allItems.filter((i) => !i.href || permissions.canOpen(i.href))
    // A group whose every item was filtered out by permissions renders nothing —
    // otherwise a staff member without, say, Deliveries sees a bare "DELIVERY"
    // heading with an empty body under it.
    if (items.length === 0) return null

    const isOpen = openGroups[groupKey] !== false

    if (isCollapsed && !isMobile) {
      return (
        <div className="space-y-0.5">
          {items.map((item, idx) => (
            // The badge was dropped here while the rail was collapsed, even though
            // the collapsed tooltip below already renders one. Passed on only for
            // rows that opted in, so the collapsed rail is unchanged for every
            // other company type.
            <div key={item.id ?? `${item.href}-${idx}`}>{renderNavItem(
              item, item.isButton, item.onClick,
              item.alertOnBadge ? item.badge : undefined, item.alertOnBadge)}</div>
          ))}
        </div>
      )
    }

    return (
      <div>
        <button
          onClick={() => toggleGroup(groupKey)}
          className="w-full flex items-center justify-between px-4 py-1.5 text-[13px] font-semibold text-slate-500 uppercase tracking-wider hover:text-slate-300 transition-colors"
        >
          <span>{title}</span>
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 transition-transform",
              isOpen ? "rotate-0" : "-rotate-90"
            )}
          />
        </button>
        {isOpen && (
          <div className="space-y-0.5 mt-0.5">
            {items.map((item, idx) => (
              <div key={item.id ?? `${item.href}-${idx}`}>{renderNavItem(item, item.isButton, item.onClick, item.badge, item.alertOnBadge)}</div>
            ))}
          </div>
        )}
      </div>
    )
  }

  /** renderGroup over a list of them. Fragment, not a wrapper div: the nav is a
   *  flow of groups and dividers, and an extra element here would break the
   *  spacing between them. */
  const renderGroups = (groups: SidebarGroup[]) =>
    groups.map((g) => <Fragment key={g.key}>{renderGroup(g.title, g.items, g.key)}</Fragment>)

  /** A menu's header and layout beside the rail. */
  type MenuPanel = {
    title?: string
    blurb?: string
    /** Groups side by side. The panel sizes itself to its content. */
    columns: 1 | 2 | 3
    viewAll?: { href: string; label: string }
    activeHrefs?: string[]
    highlightActiveRow?: boolean
  }

  /**
   * One top-nav menu in the sidebar: same name, icon, groups, rows and routes,
   * in the same order.
   *
   * On the fixed rail (lg and up, expanded or icon-only) it is a
   * SidebarFlyoutMenu: hover-intent or click opens a compact panel against the
   * rail's edge; one open at a time; Esc and a click outside close it. See that
   * component for the interaction rules.
   *
   * In the drawer there is no hover and no room beside it, so there it is an
   * in-place collapsible section instead: closed, except the one holding the
   * current page. A single-group menu (Trackers, Tools, System) shows its rows
   * directly there, since a sub-heading repeating the menu's name says nothing.
   *
   * `inlineLead` is rows only the drawer needs -- beside the rail the same
   * thing is the header's "View all" link.
   */
  const sidebarAccent: NavAccent = isWater ? "sky" : isGeneric ? "emerald" : isHotel ? "violet" : isRestaurant ? "rose" : isLivestock ? "amber" : "orange"

  const renderMenu = (
    label: string, Icon: any, allGroups: MegaMenuGroup[], menuKey: string,
    panel: MenuPanel, inlineLead: SidebarGroup[] = [],
  ) => {
    const groups = applyPageAccess(allGroups, permissions)
    if (isDesktop) {
      return (
        <SidebarFlyoutMenu
          label={label} icon={Icon} groups={groups}
          title={panel.title ?? label} blurb={panel.blurb}
          columns={panel.columns} viewAll={panel.viewAll}
          activeHrefs={panel.activeHrefs} highlightActiveRow={panel.highlightActiveRow}
          collapsed={isCollapsed}
          accent={sidebarAccent}
        />
      )
    }

    const visible = [...inlineLead, ...fromMegaMenu(groups, menuKey)].filter((g) => g.items.length > 0)
    if (visible.length === 0) return null
    const containsActive = visible.some((g) =>
      g.items.some((i) => !i.isButton && !i.href.startsWith("#") && navPathActive(pathname, i.href)))
    const isOpen = openGroups[menuKey] ?? containsActive

    return (
      <div>
        <button
          type="button"
          onClick={() => setOpenGroups((prev) => ({ ...prev, [menuKey]: !isOpen }))}
          aria-expanded={isOpen}
          className={cn(
            "w-full flex items-center gap-2 rounded-md border-l-[3px] border-transparent py-2.5 pl-[10px] pr-3 text-sm leading-5 font-semibold transition-colors",
            containsActive ? "text-white" : "text-slate-200 hover:bg-slate-800 hover:text-white",
          )}
        >
          <Icon className={cn("h-[18px] w-[18px] shrink-0", containsActive ? "text-orange-400" : "text-slate-400")} />
          <span className="truncate text-left">{label}</span>
          <ChevronDown className={cn("ml-auto h-4 w-4 shrink-0 text-slate-500 transition-transform", isOpen ? "" : "-rotate-90")} />
        </button>
        {isOpen && (
          <div className="mt-1 ml-4 space-y-2 border-l border-slate-800 pl-1">
            {visible.length === 1
              ? (
                <div className="space-y-0.5">
                  {visible[0].items.map((item, idx) => (
                    <div key={item.id ?? `${item.href}-${idx}`}>{renderNavItem(item, item.isButton, item.onClick, item.badge, item.alertOnBadge)}</div>
                  ))}
                </div>
              )
              : renderGroups(visible)}
          </div>
        )}
      </div>
    )
  }

  // Sales, Expenses and Money are three separate sidebar menus (they used to be
  // one "Sales, Expenses & Money" menu with three columns). Every company
  // type's nav config keeps the three as groups keyed sales / expenses / money
  // inside salesMoney, so the split is done here once. A menu whose rows are
  // all hidden (staff without financial access) renders nothing.
  const renderSalesMoneyMenus = (groups: MegaMenuGroup[], prefix: string) => {
    const pick = (k: string) => groups.filter((g) => g.key === k)
    return (
      <>
        {renderMenu("Sales", ShoppingCart, pick("sales"), `menu:${prefix}Sales`, {
          blurb: "Record sales, collect payments and see what customers owe.", columns: 1,
        })}
        {renderMenu("Expenses", Receipt, pick("expenses"), `menu:${prefix}Expenses`, {
          blurb: "Expenses, suppliers, payroll and other costs.", columns: 1,
        })}
        {renderMenu("Money", Wallet, pick("money"), `menu:${prefix}Money`, {
          blurb: "Cash accounts, transfers, owner money, loans and profit.", columns: 1,
        })}
      </>
    )
  }

  const sidebarContent = (
    <div className="flex h-full min-h-0 w-full flex-col">
      {/* Logo Header */}
      <div className="flex h-16 shrink-0 items-center border-b border-slate-800 px-3 gap-1">
        {(!isCollapsed || isMobile) && (
          <InventoryLogo dark />
        )}
        {isMobile ? (
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleMobile}
            className="ml-auto shrink-0 text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </Button>
        ) : isCollapsed ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                onClick={toggle}
                className="mx-auto text-slate-300 hover:bg-slate-800 hover:text-white"
                aria-label="Expand sidebar"
              >
                <Menu className="h-5 w-5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" className="bg-slate-800 text-white border-slate-700">
              Show Sidebar
            </TooltipContent>
          </Tooltip>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            onClick={toggle}
            className="ml-auto shrink-0 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Collapse sidebar"
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      {/* Navigation */}
      <nav
        className="sidebar-nav-scrollable min-h-0 flex-1 overflow-y-auto overscroll-y-contain py-3 px-2 space-y-4"
        aria-label="Main navigation"
      >
        {/* Business Office — the owner's HQ above all companies (Prompt 2).
            Doc 3 §9: clicking it clears the active company so the HQ is
            company-neutral (the "home" icon behavior). */}
        <div>
          {renderNavItem(
            { href: "/business-office", label: "Business Office", icon: Briefcase },
            true,
            // Don't clear the company here: the page still on screen would
            // re-run its loader with no company and toast "No active company".
            // BusinessOfficeShell clears it on mount, after this page is gone.
            () => { handleLinkClick?.(); router.push("/business-office") },
          )}
        </div>

        {/* Dashboard — route depends on active company type */}
        <div>
          {renderNavItem({
            href: isWater ? "/water-dashboard" : isGeneric ? "/generic-dashboard" : isHotel ? "/hotel-dashboard" : isRestaurant ? "/restaurant-dashboard" : isLivestock ? "/livestock-dashboard" : "/dashboard",
            label: "Dashboard",
            icon: isWater ? Droplets : isGeneric ? ShoppingBag : isHotel ? Building2 : isRestaurant ? UtensilsCrossed : isLivestock ? PawPrint : Home,
          })}
        </div>

        {/* Divider */}
        <div className="border-t border-slate-800 mx-2" />

        {isWater ? (
          <>
            {/* Same as poultry below: one row per top-nav menu, each opening its
                panel beside the rail (SidebarFlyoutMenu), generated from
                buildWaterNavConfig. Quick Links | Operations | Sales, Expenses &
                Money | Trackers | Reports | Setup, then System at the foot. */}
            {renderMenu("Setup", Settings, waterNav!.setup, "menu:waterSetup", {
              blurb: "Company configuration, products, delivery, customers and your team.",
              columns: 3,
            })}

            <div className="space-y-1">
              {renderMenu("Operations", Factory, waterNav!.operations, "menu:waterOps", {
                blurb: "Delivery runs, production and stock — everything that moves water.",
                columns: 3,
              })}
              {renderSalesMoneyMenus(waterNav!.salesMoney, "water")}
              {renderMenu("Trackers", BarChart3, waterNav!.analytics, "menu:waterAnalytics", {
                blurb: "Explore where your stock actually moved.", columns: 1,
              })}
              {/* Same gate the old Reports row had (Staff Page Access on
                  /water-reports). */}
              {waterReportsItems.length > 0 && renderMenu("Reports", BarChart3, WATER_REPORT_NAV_GROUPS, "menu:waterReports", {
                blurb: "Business, sales, inventory, production and delivery reports.",
                columns: 3,
                viewAll: { href: "/water-reports", label: "View all reports →" },
                activeHrefs: ["/water-reports"],
              }, [{ key: "waterReports:all", title: "All reports", items: waterReportsItems }])}
              {renderMenu("Quick Links", Star, [{
                key: "quick",
                label: "Quick Links",
                items: [
                  ...waterNav!.quickLinks.items.map((i) => ({ id: i.href, title: i.label, icon: i.icon, href: i.href })),
                  { id: "customise", title: "Customise…", icon: Settings, onClick: () => setCustomiseOpen(true) },
                ],
              }], "menu:waterQuickLinks", {
                blurb: "The pages you open most days.", columns: 1,
              })}
            </div>
          </>
        ) : isHotel ? (
          <>
            {renderMenu("Setup", Settings, hotelNav!.setup, "menu:hotelSetup", {
              blurb: "Hotel configuration, staff, finance and facilities.",
              columns: 2,
            })}

            <div className="space-y-1">
              {renderMenu("Operations", Factory, hotelNav!.operations, "menu:hotelOps", {
                blurb: "Front desk, guest services, rooms and housekeeping.",
                columns: 3,
              })}
              {renderMenu("Restaurant & Bar", UtensilsCrossed, hotelNav!.restaurant, "menu:hotelRestaurant", {
                blurb: "Orders, menu, kitchen and tables.",
                columns: 1,
              })}
              {renderSalesMoneyMenus(hotelNav!.salesMoney, "hotel")}
              {hotelReportsItems.length > 0 && renderMenu("Reports", BarChart3, HOTEL_REPORT_NAV_GROUPS, "menu:hotelReports", {
                blurb: "Occupancy, revenue, housekeeping and operational reports.",
                columns: 3,
                viewAll: { href: "/hotel-reports", label: "View all reports →" },
                activeHrefs: ["/hotel-reports"],
              }, [{ key: "hotelReports:all", title: "All reports", items: hotelReportsItems }])}
              {renderMenu("Quick Links", Star, [{
                key: "quick",
                label: "Quick Links",
                items: hotelNav!.quickLinks.items.map((i) => ({ id: i.href, title: i.label, icon: i.icon, href: i.href })),
              }], "menu:hotelQuickLinks", {
                blurb: "The pages you open most days.", columns: 1,
              })}
            </div>
          </>
        ) : isRestaurant ? (
          <>
            {renderMenu("Setup", Settings, restaurantNav!.setup, "menu:restaurantSetup", {
              blurb: "Menu items, staff, restaurant configuration and suppliers.",
              columns: 2,
            })}

            <div className="space-y-1">
              {renderMenu("Orders & Kitchen", ShoppingCart, restaurantNav!.ordersKitchen, "menu:restaurantOrders", {
                blurb: "Take orders, manage the kitchen display.",
                columns: 2,
              })}
              {renderMenu("Dining", Building2, restaurantNav!.dining, "menu:restaurantDining", {
                blurb: "Floor plan, reservations and waitlist.",
                columns: 1,
              })}
              {renderMenu("Delivery & Online", Truck, restaurantNav!.deliveryOnline, "menu:restaurantDelivery", {
                blurb: "Online ordering, QR codes and delivery dispatch.",
                columns: 2,
              })}
              {renderMenu("Inventory", Boxes, restaurantNav!.inventoryReports, "menu:restaurantInventory", {
                blurb: "Ingredients, stock and purchases.",
                columns: 1,
              })}
              {renderSalesMoneyMenus(restaurantNav!.salesMoney, "restaurant")}
              {renderMenu("Growth", Users, restaurantNav!.growth, "menu:restaurantGrowth", {
                blurb: "Customers, loyalty, events, gift cards and notifications.",
                columns: 2,
              })}
              {restaurantReportsItems.length > 0 && renderMenu("Reports", BarChart3, RESTAURANT_REPORT_NAV_GROUPS, "menu:restaurantReports", {
                blurb: "Sales, inventory, financial and operational reports.",
                columns: 3,
                viewAll: { href: "/restaurant-reports", label: "View all reports →" },
                activeHrefs: ["/restaurant-reports"],
              }, [{ key: "restaurantReports:all", title: "All reports", items: restaurantReportsItems }])}
              {renderMenu("Quick Links", Star, [{
                key: "quick",
                label: "Quick Links",
                items: restaurantNav!.quickLinks.items.map((i) => ({ id: i.href, title: i.label, icon: i.icon, href: i.href })),
              }], "menu:restaurantQuickLinks", {
                blurb: "The pages you open most days.", columns: 1,
              })}
            </div>
          </>
        ) : isLivestock ? (
          <>
            {/* Livestock: the poultry rail's layout, built from
                buildLivestockNavConfig and tinted amber. A section shows only
                once it has a page in it. */}
            {navSectionHasRows(livestockNav!.setup) && renderMenu("Setup", Settings, livestockNav!.setup, "menu:livestockSetup", {
              blurb: "Pens, animal groups, species, products, delivery, customers and your team.",
              columns: 3,
            })}
            <div className="space-y-1">
              {navSectionHasRows(livestockNav!.operations) && renderMenu("Operations", Factory, livestockNav!.operations, "menu:livestockOps", {
                blurb: "Production, stock and health, deliveries and purchases.",
                columns: 2,
              })}
              {navSectionHasRows(livestockNav!.salesMoney) && renderSalesMoneyMenus(livestockNav!.salesMoney, "livestock")}
              {navSectionHasRows(livestockNav!.analytics) && renderMenu("Trackers", BarChart3, livestockNav!.analytics, "menu:livestockAnalytics", {
                blurb: "Day-to-day trackers.", columns: 1,
              })}
              {permissions.featureAccess.canViewReports && navSectionHasRows(livestockNav!.reports) && renderMenu("Reports", BarChart3, livestockNav!.reports, "menu:livestockReports", {
                blurb: "Money, production, feed, animals, health and dashboards.",
                columns: 3,
                viewAll: { href: "/livestock/reports", label: "View all reports →" },
                activeHrefs: ["/livestock/reports"],
              })}
              {navSectionHasRows(livestockNav!.tools) && renderMenu("Tools", Wrench, livestockNav!.tools, "menu:livestockTools", {
                blurb: "Jobs across many groups at once, and the farm's checks.",
                columns: 1,
              })}
              {livestockNav!.quickLinks.items.length > 0 && renderMenu("Quick Links", Star, [{
                key: "quick",
                label: "Quick Links",
                items: livestockNav!.quickLinks.items.map((i) => ({ id: i.href, title: i.label, icon: i.icon, href: i.href })),
              }], "menu:livestockQuickLinks", {
                blurb: "The pages you open most days.", columns: 1,
              })}
            </div>
          </>
        ) : isGeneric ? (
          <>
            {/* Generic Company — same flyout-menu pattern as Water/Hotel/Restaurant.
                Groups come from buildGenericNavConfig, accent is emerald. */}
            <div className="space-y-1">
              {/* Setup first, right after the Dashboard. */}
              {genericNav.setup.length > 0 && renderMenu(
                "Setup", Settings, genericNav.setup, "menu:genericSetup", {
                  blurb: "Company profile, finance, delivery and your team.",
                  columns: 2,
                })}
              {genericNav.catalog.length > 0 && renderMenu(
                "Operations", ShoppingBag, genericNav.catalog, "menu:genericCatalog", {
                  blurb: genericModules.industry === "SaaS"
                    ? "Your software business from first lead to daily running, plus stock and deliveries."
                    : genericNav.catalog.length > 2
                    ? "Products, inventory, deliveries, and your projects & contracts."
                    : "Products, inventory, stock adjustments, deliveries and internal use.",
                  columns: genericNav.catalog.length > 2 ? 3 : 2,
                })}
              {genericNav.billing.length > 0 && renderMenu(
                genericNav.billing[0]?.label ?? "Billing", Receipt, genericNav.billing, "menu:genericBilling", {
                  blurb: `${genericModules.labels.planPlural}, ${genericModules.labels.subscriptionPlural.toLowerCase()} and billing runs.`,
                  columns: 1,
                })}
              {/* Sales, Expenses & Money — three sidebar sections matching poultry,
                  each opening its own flyout with the group's column header. */}
              {renderMenu(
                "Sales", isSub ? Users : ShoppingCart, genericNav.salesOrStudents, "menu:genericSales", {
                  blurb: isSub ? `${genericModules.labels.customerPlural}, payments and balances.` : "Sales, customers and payments.",
                  columns: 1,
                })}
              {renderMenu(
                isSub ? "Expenses & Vendors" : "Expenses", DollarSign, genericNav.expenses, "menu:genericExpenses", {
                  blurb: isSub ? "Vendors, expenses and recurring costs." : "Suppliers, purchases and expenses.",
                  columns: 1,
                })}
              {renderMenu(
                "Money", Wallet, genericNav.money, "menu:genericMoney", {
                  blurb: "Cash accounts, transfers, reconciliation, daily closing and owner funds.",
                  columns: 1,
                })}
              {genericNav.people.length > 0 && renderMenu(
                isSchool ? "Staff & Teachers" : "Employees", Users2, genericNav.people, "menu:genericPeople", {
                  blurb: "Staff, attendance, payroll and employee loans.",
                  columns: 2,
                })}
              {genericNav.school.length > 0 && renderMenu(
                "School", GraduationCap, genericNav.school, "menu:genericSchool", {
                  blurb: "Classes, academic terms and student attendance.",
                  columns: 1,
                })}
              {genericNav.reports.length > 0 && renderMenu(
                "Reports", BarChart3, genericNav.reports, "menu:genericReports", {
                  blurb: "Profit & loss, cash flow, expense, sales, inventory and balance reports.",
                  columns: 2,
                })}
              {renderMenu("Quick Links", Star, [{
                key: "quick",
                label: "Quick Links",
                items: [
                  ...genericQuickNav!.quickLinks.items.map((i) => ({ id: i.href, title: i.label, icon: i.icon, href: i.href })),
                  { id: "customise", title: "Customise…", icon: Settings, onClick: () => setCustomiseOpen(true) },
                ],
              }], "menu:genericQuickLinks", {
                blurb: "The pages you open most days.", columns: 1,
              })}
              {genericNav.admin.length > 0 && renderMenu(
                permissions.isStaff ? "Staff" : "Admin", Settings, genericNav.admin, "menu:genericAdmin", {
                  blurb: "Account settings.",
                  columns: 1,
                })}
            </div>
          </>
        ) : (
          <>
            {/* Generated from buildPoultryNavConfig, and laid out as the top
                nav is: Quick Links, then one collapsible section per top-nav
                menu, same names and same order -- Operations | Sales, Expenses
                & Money | Trackers | Reports | Tools | Setup | System (System is
                rendered at the foot, below). Each section holds that menu's
                columns under their own headings. */}
            {/* Quick Links opens on hover like the menus below it. In the top
                nav it is a plain one-column dropdown with Customise at its foot;
                here it is the same rows plus Customise as the last row. */}
            {/* Setup sits first and Quick Links last (swapped at the user's
                request); the top nav keeps its own order. */}
            {renderMenu("Setup", Settings, poultryNav!.setup, "menu:poultrySetup", {
              blurb: "Houses, flocks, products, delivery, customers and your team.",
              columns: 3,
            })}

            {/* Columns per menu are chosen for a panel beside a rail, not a
                drop-down under a bar: compact enough to leave the page
                visible, with each group kept whole. */}
            <div className="space-y-1">
              {renderMenu("Operations", Factory, poultryNav!.operations, "menu:poultryOps", {
                blurb: "Production, flock purchases, deliveries, stock and health.",
                columns: 2,
              })}
              {renderSalesMoneyMenus(poultryNav!.salesMoney, "poultry")}
              {renderMenu("Trackers", BarChart3, poultryNav!.analytics, "menu:poultryAnalytics", {
                blurb: "Day-to-day trackers.", columns: 1,
              })}
              {permissions.featureAccess.canViewReports && renderMenu("Reports", BarChart3, POULTRY_REPORT_NAV_GROUPS, "menu:poultryReports", {
                blurb: "Money, production, feed, birds, health and dashboards.",
                columns: 3,
                viewAll: { href: "/poultry/reports", label: "View all reports →" },
                activeHrefs: ["/reports", "/poultry/reports"],
              }, [{ key: "poultryReports:all", title: "All reports", items: poultryReportsItems }])}
              {renderMenu("Tools", Wrench, poultryNav!.tools, "menu:poultryTools", {
                blurb: "Jobs run once: onboarding a farm, closing out a finished flock.",
                columns: 1,
              })}
              {renderMenu("Quick Links", Star, [{
                key: "quick",
                label: "Quick Links",
                items: [
                  ...poultryNav!.quickLinks.items.map((i) => ({ id: i.href, title: i.label, icon: i.icon, href: i.href })),
                  { id: "customise", title: "Customise…", icon: Settings, onClick: () => setCustomiseOpen(true) },
                ],
              }], "menu:poultryQuickLinks", {
                blurb: "The pages you open most days.", columns: 1,
              })}
            </div>
          </>
        )}

        {/* Divider */}
        <div className="border-t border-slate-800 mx-2" />

        {/* System — alerts, activity, billing, terms and the rest of the
            user's own context.

            Poultry and Water take it from the rail's System menu like every
            other group, which is what keeps Setup from being listed twice:
            systemItems carries Farm Setup / Company Setup / Financial Settings
            / Companies, and those same rows are in the rail's Setup > Company
            column, now rendered above. The other company types keep
            systemItems, guards and all. */}
        {poultryNav
          // Poultry: the top nav's System menu, as a section like the others.
          ? renderMenu("System", User, poultryNav.system.map((g, i) => ({
              ...g,
              // Account is `visible: false` in the config because the top nav
              // reaches /profile through the header avatar beside it. The
              // sidebar is the far side of the screen from that avatar, so it
              // gets the row back -- added here, not by unhiding it in the
              // config, which would put it in the top nav too.
              items: i === 0 ? [{ id: "account", title: "Account", icon: User, href: "/profile" }, ...g.items] : g.items,
            })), "menu:poultrySystem", {
              blurb: "Alerts, activity, help, terms.", columns: 1,
            })
          : waterNav
          // Water: the same System menu, with Account added the same way.
          ? renderMenu("System", User, waterNav.system.map((g, i) => ({
              ...g,
              items: i === 0 ? [{ id: "account", title: "Account", icon: User, href: "/profile" }, ...g.items] : g.items,
            })), "menu:waterSystem", {
              blurb: "Alerts, activity, help, terms.", columns: 1,
            })
          : hotelNav
          // Hotel: System menu from the nav config.
          ? renderMenu("System", User, hotelNav.system.map((g, i) => ({
              ...g,
              items: i === 0 ? [{ id: "account", title: "Account", icon: User, href: "/profile" }, ...g.items] : g.items,
            })), "menu:hotelSystem", {
              blurb: "Account, companies, billing.", columns: 1,
            })
          : livestockNav
          // Livestock: the same System menu, with Account added the same way.
          ? renderMenu("System", User, livestockNav.system.map((g, i) => ({
              ...g,
              items: i === 0 ? [{ id: "account", title: "Account", icon: User, href: "/profile" }, ...g.items] : g.items,
            })), "menu:livestockSystem", {
              blurb: "Alerts, activity, help, terms.", columns: 1,
            })
          : restaurantNav
          // Restaurant: System menu from the nav config.
          ? renderMenu("System", User, restaurantNav.system.map((g, i) => ({
              ...g,
              items: i === 0 ? [{ id: "account", title: "Account", icon: User, href: "/profile" }, ...g.items] : g.items,
            })), "menu:restaurantSystem", {
              blurb: "Account, companies, billing.", columns: 1,
            })
          : renderGroup("System", systemItems, "system")}

        {/* Support and Support Videos -- their own rows right below System so
            help is one click away, in the SAME order as inside the System menu
            (lib/nav/poultry-nav-config.ts). Poultry only, since they teach the
            poultry screens. Setup Guide and Help Center are tabs on /support. */}
        {poultryNav && renderNavItem({ href: "/support", label: "Support", icon: LifeBuoy })}
        {poultryNav && renderNavItem({ href: "/poultry-videos", label: "Support Videos", icon: PlayCircle })}
      </nav>

      {/* Logout */}
      <div className="shrink-0 border-t border-slate-800 p-3">
        {isCollapsed && !isMobile ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                onClick={doLogout}
                className="w-full text-slate-300 hover:bg-slate-800 hover:text-white"
                aria-label="Logout"
              >
                <LogOut className="h-5 w-5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" className="bg-slate-800 text-white border-slate-700">
              Logout
            </TooltipContent>
          </Tooltip>
        ) : (
          <Button
            variant="ghost"
            onClick={doLogout}
            className="w-full justify-start text-slate-300 hover:bg-red-900/30 hover:text-red-400 gap-3 px-4"
          >
            <LogOut className="h-5 w-5" />
            Logout
          </Button>
        )}
      </div>
    </div>
  )

  return (
    <>
      {/* Mobile sidebar with overlay */}
      <div className="lg:hidden">
        {isMobileOpen && (
          <div
            className="fixed inset-0 bg-black/50 transition-opacity duration-300"
            style={{ zIndex: 9998 }}
            onClick={() => toggleMobile()}
            aria-hidden="true"
          />
        )}
        
        <div
          className={cn(
            "fixed top-0 left-0 flex h-full min-h-0 w-[85vw] max-w-[320px] flex-col overflow-hidden bg-slate-900 shadow-xl transition-transform duration-300 ease-in-out",
            isMobileOpen ? "translate-x-0" : "-translate-x-full"
          )}
          style={{
            zIndex: 9999,
            willChange: 'transform',
          }}
        >
          {sidebarContent}
        </div>
      </div>

      {/* Desktop sidebar — fixed to the viewport so it stays put while the main
          column scrolls. `sticky` breaks here because globals.css sets overflow
          on <body>, making it a scroll container that never actually scrolls.
          The in-flow spacer below reserves the same-width column so the main
          content sits beside the fixed rail instead of under it. */}
      <div
        aria-hidden="true"
        className={cn(
          "hidden lg:block lg:shrink-0 transition-all duration-300",
          isCollapsed ? "w-16" : "w-60"
        )}
      />
      <div data-flyout-anchor className={cn(
        "hidden min-h-0 overflow-hidden lg:fixed lg:top-0 lg:left-0 lg:z-40 lg:h-screen lg:flex lg:flex-col bg-slate-900 transition-all duration-300",
        isCollapsed ? "w-16" : "w-60"
      )}>
        {sidebarContent}
      </div>

      {/* ONE dialog for the rail. sidebarContent is rendered twice -- the
          mobile drawer and the desktop rail -- so a dialog inside it would be
          mounted twice over one piece of open state. */}
      {(poultryNav || waterNav || genericQuickNav) && (
        <QuickLinksDialog
          open={customiseOpen}
          onOpenChange={setCustomiseOpen}
          nav={(poultryNav ?? waterNav ?? genericQuickNav)!}
        />
      )}
    </>
  )
}
