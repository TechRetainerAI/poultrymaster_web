"use client"

/**
 * Wide, grouped nav panel — the pattern the Water/Poultry Reports menus already
 * used, generalised so any top-nav group can adopt it.
 *
 * Renders a portalled white card: a header strip (title + blurb + optional
 * "View all" link) above N labelled, colour-dotted columns of icon+title rows.
 */

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useMemo } from "react"
import { createPortal } from "react-dom"
import { ChevronDown, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { navPathActive, type NavAccent, type MegaMenuGroup, type MegaMenuItem } from "@/lib/nav/nav-model"
import { NAV_SURFACE } from "./nav-surface"
import { useNavPopover, NAV_TRIGGER_CLASS, NAV_TRIGGER_ACTIVE } from "./use-nav-popover"

export interface NavMegaMenuProps {
  /** Trigger text + icon in the nav rail. */
  label: string
  icon: LucideIcon
  groups: MegaMenuGroup[]
  /** Header strip title (often the same as `label`). */
  title: string
  blurb?: string
  viewAll?: { href: string; label: string }
  columns?: 1 | 2 | 3 | 4
  /** Panel width in rem. Also drives the right-edge clamp, so the two can't drift. */
  widthRem?: number
  accent?: NavAccent
  /**
   * Fill the current page's row with the accent. On by default, and right for
   * every multi-row panel. Turn it OFF for a single-row panel, where the fill
   * covers the entire interior and stops reading as a state. The trigger in the
   * bar still shows you are here either way.
   */
  highlightActiveRow?: boolean
  /**
   * "columns" = CSS multi-column, which balances by HEIGHT — a group is never
   * split (break-inside-avoid) but group N is not pinned to column N. Fine for
   * Reports, whose many small groups are meant to flow; wrong for a 3-group
   * menu where the columns ARE the taxonomy. Use "grid" for those.
   */
  layout?: "columns" | "grid"
  /** Grid layout only: size each column to its own content instead of an equal
   *  share, so a short column doesn't inherit the longest column's width. */
  fitColumns?: boolean
  /** Prefixes that make the TRIGGER active even when no row matches — e.g. the
   *  /water-reports index page itself, which isn't one of the rows. */
  triggerActiveHrefs?: string[]
  closeDelayMs?: number
}

const COLUMNS_CLASS: Record<1 | 2 | 3 | 4, string> = {
  1: "columns-1",
  2: "columns-1 lg:columns-2",
  3: "columns-2 lg:columns-3",
  4: "columns-2 lg:columns-4",
}

// items-start, or a short column stretches to the tallest one and its hover
// targets grow into the empty space below the last row.
const GRID_CLASS: Record<1 | 2 | 3 | 4, string> = {
  1: "grid grid-cols-1 items-start",
  2: "grid grid-cols-1 lg:grid-cols-2 items-start",
  3: "grid grid-cols-2 lg:grid-cols-3 items-start",
  4: "grid grid-cols-2 lg:grid-cols-4 items-start",
}

// `fitColumns` variant: each column is as wide as its own longest row instead of
// an equal share of the panel. Equal columns mean the longest label in the menu
// sets the width of EVERY column, so a menu with one long column and one short
// one carries the difference as dead space on the right. Opt in when the columns
// are lopsided, and size widthRem to the sum of the columns rather than to
// 2x the widest.
const GRID_FIT_CLASS: Record<1 | 2 | 3 | 4, string> = {
  1: "grid grid-cols-1 items-start",
  2: "grid grid-cols-1 lg:grid-cols-[max-content_max-content] items-start",
  3: "grid grid-cols-2 lg:grid-cols-[max-content_max-content_max-content] items-start",
  4: "grid grid-cols-2 lg:grid-cols-[max-content_max-content_max-content_max-content] items-start",
}


export function NavMegaMenu({
  label, icon: TriggerIcon, groups, title, blurb, viewAll,
  columns = 4, widthRem = 56, accent = "sky", layout = "columns", fitColumns = false,
  triggerActiveHrefs, closeDelayMs = 180, highlightActiveRow = true,
}: NavMegaMenuProps) {
  const pathname = usePathname()
  const pop = useNavPopover({ closeDelayMs, menuWidthPx: widthRem * 16 })
  const a = NAV_SURFACE[accent]

  // Drop permission-hidden rows, then drop any group left empty.
  const visibleGroups = useMemo(
    () => groups
      .map((g) => ({ ...g, items: g.items.filter((i) => i.visible !== false) }))
      .filter((g) => g.items.length > 0),
    [groups],
  )

  const isRowActive = (it: MegaMenuItem) =>
    (it.href ? navPathActive(pathname, it.href) : false) ||
    (it.activeHrefs ?? []).some((h) => navPathActive(pathname, h))

  const triggerActive =
    visibleGroups.some((g) => g.items.some(isRowActive)) ||
    (triggerActiveHrefs ?? []).some((h) => navPathActive(pathname, h))

  // With a single group the dot + uppercase label just repeats the header
  // strip's title, so drop it and let the rows sit directly under the header.
  const showGroupLabels = visibleGroups.length > 1

  // After the hooks — bailing earlier would break the hook order.
  if (visibleGroups.length === 0) return null

  return (
    <div ref={pop.triggerRef} onMouseEnter={pop.handleMouseEnter} onMouseLeave={pop.handleMouseLeave}>
      <button
        onClick={pop.toggle}
        className={cn(NAV_TRIGGER_CLASS, triggerActive ? NAV_TRIGGER_ACTIVE : a.triggerIdle)}
      >
        <TriggerIcon className="h-4 w-4" />
        {label}
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", pop.open ? "rotate-180" : "")} />
      </button>

      {pop.open && pop.mounted && createPortal(
        <div
          ref={pop.menuRef}
          style={{
            position: "fixed",
            top: pop.position.top,
            left: pop.position.left,
            width: `${widthRem}rem`,
            maxWidth: "calc(100vw - 16px)",
          }}
          className={cn("rounded-lg shadow-2xl border z-[9999] overflow-hidden", a.panel)}
          onMouseEnter={pop.handleMouseEnter}
          onMouseLeave={pop.handleMouseLeave}
        >
          {/* Header strip — gives the menu a clear identity. px-4 to match the
              body's p-4 below: at px-5 the title sat a quarter-rem further in
              than the group labels under it, so the panel had two left edges. */}
          <div className={cn("px-4 py-3 border-b flex items-center justify-between", a.header)}>
            <div>
              <div className={cn("font-semibold text-sm", a.headerTitle)}>{title}</div>
              {blurb && <div className={cn("text-xs", a.headerBlurb)}>{blurb}</div>}
            </div>
            {viewAll && (
              <Link
                href={viewAll.href}
                prefetch
                onClick={pop.close}
                className={cn("text-xs font-medium hover:underline whitespace-nowrap", a.link)}
              >
                {viewAll.label}
              </Link>
            )}
          </div>

          {/* The height cap and scrolling live on this OUTER box, the columns on
              the inner one. With both on one element, CSS multi-column fills
              each column up to the capped height and pours the rest into extra
              columns off the right edge, where overflow-x-hidden clips them:
              the last rows of a long menu (Generic Reports) simply vanished. */}
          <div
            className={cn(
              // overflow-x-hidden is NOT redundant beside overflow-y-auto. CSS computes a
              // "visible" axis to "auto" when the other axis is not visible, so
              // overflow-y-auto alone silently turns on HORIZONTAL scrolling too --
              // one label longer than its column share and the whole panel slides
              // sideways. Stating the x axis is what stops that.
              "p-4 max-h-[70vh] overflow-y-auto overflow-x-hidden",
              // A scrollbar on a tall panel eats into the right padding only,
              // which shifts every group left and is most of why this looked
              // off-centre. Reserving the gutter on both edges keeps the left
              // and right insets equal whether or not the panel scrolls.
              "[scrollbar-gutter:stable_both-edges]",
              // Grid separates rows with gap-y; the per-group mb-4 below is for
              // the multi-column layout, where margin is the only vertical
              // spacing available. Applying both left a double bottom margin,
              // so the panel had 2rem under the last group against 1rem above
              // the first.
            )}
          >
          <div
            className={cn(
              layout !== "grid"
                ? COLUMNS_CLASS[columns]
                : fitColumns ? GRID_FIT_CLASS[columns] : GRID_CLASS[columns],
              "gap-x-4",
              layout === "grid" && "gap-y-4",
            )}
          >
            {visibleGroups.map((g) => (
              <div
                key={g.key}
                className={cn(
                  "min-w-0 break-inside-avoid",
                  showGroupLabels && layout !== "grid" && "mb-4",
                  layout === "grid" && g.rowSpan === 2 && "lg:row-span-2",
                )}
              >
                {showGroupLabels && (
                  // No rule and no coloured dot — the uppercase tracked label
                  // separates the columns on its own. (The dots before it were
                  // seven arbitrary hues that encoded nothing, and on a tinted
                  // panel some of them all but vanished.)
                  <div className="mb-2">
                    <h3 className={cn("text-[11px] font-semibold uppercase tracking-wider", a.groupLabel)}>{g.label}</h3>
                  </div>
                )}
                <ul className="space-y-0.5">
                  {g.items.map((it) => {
                    const active = isRowActive(it)
                    const Icon = it.icon
                    // w-full text-left so the <button> variant matches the
                    // <Link> — buttons shrink to fit and centre by default.
                    const rowClass = cn(
                      "w-full text-left flex items-start gap-2 px-2 py-1.5 rounded-md text-sm transition-colors",
                      active && highlightActiveRow ? cn(a.rowActive, "font-medium") : a.rowIdle,
                    )
                    const rowInner = (
                      <>
                        <Icon className={cn("h-4 w-4 mt-0.5 shrink-0", active && highlightActiveRow ? a.iconActive : a.iconIdle)} />
                        {/* title=, because `truncate` fails silently: a panel
                            1rem too narrow eats the end of a label with nothing
                            on screen to say so. The width arithmetic in
                            top-nav.tsx is the fix; this is the net under it. */}
                        <span className="truncate" title={it.title}>{it.title}</span>
                        {typeof it.badge === "number" && it.badge > 0 && (
                          <span className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 rounded-full bg-red-500 text-white text-[10px] font-bold px-1.5">
                            {it.badge > 99 ? "99+" : it.badge}
                          </span>
                        )}
                      </>
                    )
                    return (
                      <li key={it.id}>
                        {it.onClick ? (
                          <button
                            type="button"
                            className={rowClass}
                            onClick={() => { pop.close(); it.onClick!() }}
                          >
                            {rowInner}
                          </button>
                        ) : (
                          <Link href={it.href!} prefetch className={rowClass} onClick={pop.close}>
                            {rowInner}
                          </Link>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
