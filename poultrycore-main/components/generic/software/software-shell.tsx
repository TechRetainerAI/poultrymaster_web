"use client"

// The frame every SaaS / software company page shares (migration 735): sidebar, header, the page
// title, one tab row (lib/nav/software-pages.ts, the same order as the Operations menu), the everyday
// Generic shortcuts, and a "set up first" banner until the settings are saved. Same shape as
// FashionShell; the small UI pieces (Card, F, NativeSelect) are the garage's.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { ArrowLeft, FileText, ImagePlus, Loader2, Settings, X } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import { useListsChanged } from "@/lib/generic/software-lists"
import { SOFTWARE_PAGES } from "@/lib/nav/software-pages"
import { ModuleShortcuts } from "@/components/generic/module-shortcuts"
import { getUserContext } from "@/lib/api/config"
import { uploadExpenseReceipt } from "@/lib/api/receipt-upload"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { getSoftwareLookups, getSoftwareSettings, type SoftwareLookups, type SoftwareSettings, type SoftwareTicketCard } from "@/lib/api/generic-software"
import { cardClock, CLOCK, HEALTH, PRIORITY_TONE, stageOf, timeAway, type HealthMark, type Priority, type TicketStage } from "@/lib/generic/software"

export { Card, F, NativeSelect } from "@/components/generic/garage/garage-shell"

/** Bright enough on white, and the same button on every page. */
export const PRIMARY = "bg-violet-600 text-white hover:bg-violet-700"

export const fmtMoment = (v: string | null | undefined) =>
  fmtBusinessDate(v, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

/** Staff, clients, products, plans and saved answers, for the forms. */
export function useSoftwareLookups(): { lookups: SoftwareLookups | null; reload: () => void } {
  const [lookups, setLookups] = useState<SoftwareLookups | null>(null)
  const { toast } = useToast()
  const reload = useCallback(() => {
    getSoftwareLookups().then(setLookups).catch((e) => toast({ title: "Could not load the lists", description: e?.message, variant: "destructive" }))
  }, [toast])
  useEffect(() => { reload() }, [reload])
  useListsChanged(reload)
  return { lookups, reload }
}

/** Who may change what. The server checks again. */
export function useSoftwareRights() {
  const { can, accessLoaded } = usePermissions()
  const c = can as (k: string) => boolean
  return {
    /** False until the permissions of this company are read: ask for nothing that may be refused before that. */
    ready: accessLoaded,
    seeClients: c("generic.customers.view"), addClients: c("generic.customers.create"), editClients: c("generic.customers.edit"), deleteClients: c("generic.customers.delete"),
    addProducts: c("generic.products.create"), editProducts: c("generic.products.edit"),
    // A plan is a service with a price and a rhythm: making one needs both rights.
    addPlans: c("generic.products.create") && c("generic.subscription-plans.edit"), addAccounts: c("generic.cash.create"),
    deleteProducts: c("generic.products.delete"),
    // 737: board, releases and own hours; rates and costs; billing and taking money.
    seeWork: c("generic.projects.view"), addWork: c("generic.projects.create"), editWork: c("generic.projects.edit"), deleteWork: c("generic.projects.delete"),
    seePay: c("generic.payroll.view"), editPay: c("generic.payroll.edit"), sell: c("generic.sales.create"), seeBills: c("generic.invoices.view"), spend: c("generic.expenses.create"),
    // 739: what the company pays to keep its software running.
    seeCosts: c("generic.expenses.view"), editCosts: c("generic.expenses.edit"), deleteCosts: c("generic.expenses.delete"),
    seeStaff: c("generic.staff.view"), addStaff: c("generic.staff.create"), editStaff: c("generic.staff.edit"), deleteStaff: c("generic.staff.delete"),
  }
}

/** The rights, read once by the page frame. Forms have many "+ Add new" dropdowns, and each useSoftwareRights()
 * asks the server for the user's profile again. Null outside the frame. */
const SharedRights = createContext<ReturnType<typeof useSoftwareRights> | null>(null)
export const useSharedRights = () => useContext(SharedRights)

export function SoftwareShell({ title, subtitle, actions, children, settings }: {
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  children: ReactNode
  settings?: SoftwareSettings | null
}) {
  const router = useRouter()
  const pathname = usePathname()
  const logout = useLogout()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const { industry } = useGenericModules()
  const { canOpen } = usePermissions()
  const rights = useSoftwareRights()
  const [own, setOwn] = useState<SoftwareSettings | null>(null)
  const s = settings ?? own

  useEffect(() => { getSoftwareSettings().then(setOwn).catch(() => {}) }, [])
  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard")
  }, [activeFarmType, router])

  const pages = SOFTWARE_PAGES.filter((p) => canOpen(p.href))
  // The row is longer than most screens: bring the open page's tab into view (sideways only).
  const tabs = useRef<HTMLElement>(null)
  useEffect(() => {
    const row = tabs.current, on = row?.querySelector<HTMLElement>("[aria-current=page]")
    if (row && on) row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2
  }, [pathname, pages.length])
  const mayOpenSettings = pages.some((p) => p.href === "/generic-software/settings")

  return (
    <SharedRights.Provider value={rights}>
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mx-auto max-w-7xl space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <button onClick={() => router.back()} className="rounded-full p-1 hover:bg-slate-200 transition" title="Go back">
                <ArrowLeft className="w-5 h-5 text-slate-600" />
              </button>
              <div className="flex-1 min-w-[200px]">
                <h1 className="text-xl font-semibold text-slate-900 break-words">{title}</h1>
                {subtitle && <div className="text-sm text-slate-500">{subtitle}</div>}
              </div>
              {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
            </div>

            <nav ref={tabs} className="flex gap-1 overflow-x-auto rounded-lg border bg-white p-1" aria-label="Software company pages">
              {pages.map((p) => {
                const Icon = p.icon
                const active = p.href === "/generic-software"
                  ? pathname === p.href || pathname.startsWith("/generic-software/tickets") : pathname === p.href || pathname.startsWith(`${p.href}/`)
                return (
                  <Link key={p.href} href={p.href} aria-current={active ? "page" : undefined}
                    className={cn("flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm transition",
                      active ? "bg-violet-600 text-white" : "text-slate-600 hover:bg-slate-100")}>
                    <Icon className="h-4 w-4" /> {p.label}
                  </Link>
                )
              })}
            </nav>

            <ModuleShortcuts set="software" />

            {industry && industry !== "SaaS" && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                These pages are made for software companies. This business is set up as “{industry}”, so they are not in its
                menu. You can still use them.
              </div>
            )}

            {s && !s.saved && mayOpenSettings && pathname !== "/generic-software/settings" && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-violet-200 bg-violet-50 px-4 py-3">
                <Settings className="h-5 w-5 text-violet-600" />
                <div className="flex-1 min-w-[220px] text-sm text-violet-900">
                  <b>Set up your support desk first.</b> Your working hours and how fast you promise to answer. Until then
                  the usual ones are used: Monday to Friday, 08:00 to 17:00.
                </div>
                <Link href="/generic-software/settings" className="rounded-md bg-violet-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-violet-700">
                  Set up now
                </Link>
              </div>
            )}

            {children}
          </div>
        </main>
      </div>
    </div>
    </SharedRights.Provider>
  )
}

export const Loading = () => <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>

export function Pill({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", tone)}>{children}</span>
}
export const StageBadge = ({ stage }: { stage: TicketStage }) => <Pill tone={stageOf(stage).tone}>{stageOf(stage).label}</Pill>
export const PriorityBadge = ({ priority }: { priority: Priority }) => <Pill tone={PRIORITY_TONE[priority]}>{priority}</Pill>
export const HealthBadge = ({ mark }: { mark: HealthMark }) => <Pill tone={HEALTH[mark].tone}>{HEALTH[mark].label}</Pill>

/** "Reply late, 2 h ago" / "Fix in time, in 3 h". */
export function ClockText({ ticket }: { ticket: SoftwareTicketCard }) {
  const c = cardClock(ticket)
  if (!c) return null
  return (
    <span className={cn("text-xs", CLOCK[c.state].tone)} title={c.due ? `Target: ${fmtMoment(c.due)}` : undefined}>
      {c.what}: {CLOCK[c.state].label.toLowerCase()}{c.state !== "Paused" && c.due ? `, ${timeAway(c.due)}` : ""}
    </span>
  )
}

/** A plain list of tickets, used on the product and client pages. */
export function TicketRows({ tickets, showClient = true, empty }: { tickets: SoftwareTicketCard[]; showClient?: boolean; empty: string }) {
  if (tickets.length === 0) return <p className="text-sm text-slate-500">{empty}</p>
  return (
    <ul className="divide-y">
      {tickets.map((t) => (
        <li key={t.ticketId}>
          <Link href={`/generic-software/tickets/${t.ticketId}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm hover:bg-slate-50">
            <span className="font-medium text-violet-700">{t.ticketNumber}</span>
            <span className="min-w-[160px] flex-1 text-slate-800">{t.subject}{showClient && t.customerName ? <span className="text-slate-500">, {t.customerName}</span> : null}</span>
            <ClockText ticket={t} />
            <PriorityBadge priority={t.priority} />
            <StageBadge stage={t.stage} />
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Uploaded pictures as small previews; each opens full size. */
export function FileThumbs({ files, onRemove }: { files: string[]; onRemove?: (path: string) => void }) {
  if (files.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((f, i) => (
        <div key={f} className="relative">
          <a href={toReceiptViewUrl(f) ?? "#"} target="_blank" rel="noopener noreferrer">
            {/\.pdf$/i.test(f)
              ? <span className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded border bg-slate-50 text-xs text-slate-700"><FileText className="h-6 w-6 text-violet-600" /> PDF {i + 1}</span>
              // eslint-disable-next-line @next/next/no-img-element
              : <img src={toReceiptViewUrl(f) ?? ""} alt={`Picture ${i + 1}`} className="h-20 w-20 rounded border object-cover" />}
          </a>
          {onRemove && (
            <button type="button" onClick={() => onRemove(f)} aria-label={`Remove picture ${i + 1}`}
              className="absolute -right-2 -top-2 rounded-full border bg-white p-0.5 text-rose-600 shadow-sm"><X className="h-3.5 w-3.5" /></button>
          )}
        </div>
      ))}
    </div>
  )
}

/** Adds pictures (JPEG, PNG or WebP), and PDFs where `pdf` is set. Up to 4 MB each. */
export function PictureButton({ onAdded, multiple = true, label = "Add pictures", pdf = false }: { onAdded: (paths: string[]) => void; multiple?: boolean; label?: string; pdf?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()
  const pick = async (list: FileList | null) => {
    const farmId = getUserContext().farmId
    if (!list?.length || !farmId) return
    setBusy(true)
    const done: string[] = []
    for (const f of Array.from(list).slice(0, 10)) {
      const r = await uploadExpenseReceipt(f, farmId, pdf)
      if (r.success && r.path) done.push(r.path)
      else toast({ title: `${f.name} was not added`, description: r.message, variant: "destructive" })
    }
    setBusy(false)
    if (ref.current) ref.current.value = ""
    if (done.length) onAdded(done)
  }
  return (
    <>
      <input ref={ref} type="file" accept={`image/jpeg,image/png,image/webp${pdf ? ",application/pdf" : ""}`} multiple={multiple} className="hidden" onChange={(e) => pick(e.target.files)} />
      <button type="button" disabled={busy} onClick={() => ref.current?.click()}
        className="inline-flex h-9 items-center gap-1.5 rounded-md border bg-white px-3 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />} {label}
      </button>
    </>
  )
}
