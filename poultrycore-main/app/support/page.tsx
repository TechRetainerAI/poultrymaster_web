"use client"

import { Suspense } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Compass, HelpCircle, PlayCircle } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { cn } from "@/lib/utils"
import { SupportPageShell } from "@/components/support/support-page-shell"
import { SetupGuideView } from "@/components/support/setup-guide-view"
import { HelpCenterView } from "@/components/support/help-center-view"
import { SupportVideosView } from "@/components/support/support-videos-view"

/**
 * Support: the Setup Guide, the Help Center and the Support Videos on one page,
 * with tabs in the page header that swap which one is shown. The section is in
 * the URL (?section=help) so a link can open on it; a question or guide id in
 * the hash (/support?section=help#reverse-sale) still opens that entry.
 *
 * The Setup Guide and Help Center teach the poultry screens, so other company
 * types see only the videos -- the same rule as the main sidebar's rows.
 */
const SECTIONS = [
  { id: "setup-guide", label: "Setup Guide", hint: "Step-by-step with pictures", icon: Compass, poultryOnly: true },
  { id: "help", label: "Help Center", hint: "Answers and fixes", icon: HelpCircle, poultryOnly: true },
  { id: "videos", label: "Support Videos", hint: "Watch how it's done", icon: PlayCircle, poultryOnly: false },
] as const

type SectionId = (typeof SECTIONS)[number]["id"]

function SupportContent() {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const isPoultry = !["Water", "Generic", "Hotel", "Restaurant", "Livestock"].includes(activeFarmType ?? "")

  const sections = SECTIONS.filter((s) => isPoultry || !s.poultryOnly)
  const requested = params.get("section")
  const active: SectionId = sections.find((s) => s.id === requested)?.id ?? sections[0].id

  const select = (id: SectionId) => router.replace(`${pathname}?section=${id}`, { scroll: false })

  return (
    <div className="flex flex-col gap-6">
      {/* Page header, edge to edge across the content area. It scrolls with
          the page: pinned, it covered the content underneath. */}
      <header className="-mx-4 -mt-4 border-b border-slate-200 bg-white px-4 sm:-mx-6 sm:-mt-6 sm:px-6">
        <div className="flex flex-col gap-3 pt-4 md:flex-row md:items-end md:justify-between md:gap-6">
          <div className="min-w-0 pb-1 md:pb-3">
            <h1 className="text-lg font-bold text-slate-900">Support</h1>
            <p className="text-xs text-slate-500">Guides, answers and videos to help you run your farm.</p>
          </div>
          <nav aria-label="Support sections" className="-mb-px flex overflow-x-auto">
            {sections.map((s) => {
              const on = s.id === active
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => select(s.id)}
                  aria-current={on ? "page" : undefined}
                  className={cn(
                    "group flex min-w-0 flex-1 shrink-0 items-center gap-2.5 border-b-2 px-4 pb-3 pt-2 text-left transition-colors md:flex-none",
                    on ? "border-indigo-600" : "border-transparent hover:border-slate-300",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors",
                      on ? "bg-indigo-600 text-white shadow-sm" : "bg-slate-100 text-slate-500 group-hover:bg-slate-200 group-hover:text-slate-700",
                    )}
                  >
                    <s.icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className={cn("block whitespace-nowrap text-sm font-semibold", on ? "text-slate-900" : "text-slate-600 group-hover:text-slate-900")}>
                      {s.label}
                    </span>
                    <span className="hidden whitespace-nowrap text-[11px] text-slate-500 lg:block">{s.hint}</span>
                  </span>
                </button>
              )
            })}
          </nav>
        </div>
      </header>

      {/* The chosen section, rendered in place */}
      <section className="min-w-0">
        {active === "setup-guide" && <SetupGuideView />}
        {active === "help" && <HelpCenterView />}
        {active === "videos" && <SupportVideosView />}
      </section>
    </div>
  )
}

export default function SupportPage() {
  return (
    <SupportPageShell>
      <Suspense fallback={null}>
        <SupportContent />
      </Suspense>
    </SupportPageShell>
  )
}
