"use client"

import Link from "next/link"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowLeft, CheckCircle2, ChevronLeft, ChevronRight, CircleHelp, ExternalLink, HelpCircle, Images, PlayCircle, SearchX,
} from "lucide-react"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { prepareHelpIndex, searchHelp } from "@/lib/help/help-search"
import { HelpBody, Highlighted } from "@/components/help/help-entry-card"
import { lookFor } from "@/components/help/category-look"
import { SuggestSearch, SuggestTile, type Suggestion } from "@/components/help/suggest-search"
import { FarmSetupProgress } from "@/components/help/farm-setup-progress"
import { GuideStepper } from "@/components/help/guide-stepper"
import { usePermissions } from "@/hooks/use-permissions"
import { useSearchPages } from "@/hooks/use-global-search"
import { shotsFor } from "@/lib/help/help-shots"
import type { HelpEntry } from "@/lib/help/help-types"
import { HELP_ENTRIES, toneFor } from "@/lib/help/poultry-help-content"
import { cn } from "@/lib/utils"

/**
 * Setup Guide: every picture walkthrough, on a page of its own -- setting up
 * the farm first, then the daily work.
 *
 * Laid out like a product's setup-tutorials page: a hero, a grid of guide
 * cards, and the common questions underneath. A card opens its guide on its
 * own (the URL hash holds the guide id, so /poultry-setup-guide#add-flock
 * links straight to it and the browser's Back returns to the grid).
 *
 * The walkthroughs are the shots in help-shots.json (made by
 * `npm run screenshots`), titled and grouped by their Help Center entry in
 * lib/help/poultry-help-content.ts, in the Help Center's order -- so a new
 * walkthrough appears here by itself. The chips and colours are the Help
 * Center's.
 *
 * Poultry-only through the "/poultry-" prefix in CompanyTypeGuard.
 */
const GUIDES: HelpEntry[] = HELP_ENTRIES.filter((e) => shotsFor(e.id).length > 0)

/** Questions with no walkthrough: answered in words under the guides. */
const QUESTIONS: HelpEntry[] = HELP_ENTRIES.filter((e) => e.kind === "faq" && shotsFor(e.id).length === 0)

const GUIDE_INDEX = prepareHelpIndex(GUIDES)
const QUESTION_INDEX = prepareHelpIndex(QUESTIONS)

/** Guides this person has finished, kept in this browser only: a tick, nothing more. */
const DONE_KEY = "setup-guide-finished"
function readDone(): Set<string> {
  try {
    const list = JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]")
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [])
  } catch { return new Set() }
}

/** The Setup Guide's content, without the page chrome: /poultry-setup-guide and /support render it. */
export function SetupGuideView() {
  const [selectedCategory, setSelectedCategory] = useState("All")
  const [query, setQuery] = useState("")
  // A card or question picked from the suggestions: ringed for a moment.
  const [flashId, setFlashId] = useState<string | null>(null)
  const [openQuestion, setOpenQuestion] = useState("")
  // The guide open on its own page, or null for the grid.
  const [openId, setOpenId] = useState<string | null>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const [finished, setFinished] = useState<Set<string>>(new Set())
  useEffect(() => { setFinished(readDone()) }, [])
  const markFinished = (id: string) => setFinished((prev) => {
    if (prev.has(id)) return prev
    const next = new Set(prev).add(id)
    try { localStorage.setItem(DONE_KEY, JSON.stringify([...next])) } catch { /* only this browser's convenience */ }
    return next
  })
  // Setup pages are for the owner and admins only, so only they get the farm-setup bar.
  const { isAdmin } = usePermissions()

  // Same gate the Help Center uses: a link only for a page this user may open.
  const pages = useSearchPages()
  const openable = useMemo(() => new Set(pages.map((p) => p.href.split("?")[0])), [pages])
  // The set-up answer links to this page; here that link would point at itself.
  const canOpen = (href: string) => href !== "/poultry-setup-guide" && openable.has(href.split("?")[0])

  const categories = ["All", ...Array.from(new Set(GUIDES.map((g) => g.category)))]
  // Searching ranks the guides by the query and ignores the section tabs.
  const searching = query.trim().length > 0
  const guideHits = useMemo(() => searchHelp(query, GUIDE_INDEX), [query])
  const questionHits = useMemo(() => searchHelp(query, QUESTION_INDEX), [query])
  const matchedFor = new Map(guideHits.map((h) => [h.entry.id, h.matched]))
  const shown = searching
    ? guideHits.map((h) => h.entry)
    : selectedCategory === "All" ? GUIDES : GUIDES.filter((g) => g.category === selectedCategory)
  const questionsShown = searching ? questionHits.map((h) => h.entry) : QUESTIONS

  // Suggestions: the best few guides, then the best few questions.
  const suggestions: Suggestion[] = searching
    ? [
        ...guideHits.slice(0, 6).map((h) => {
          const Icon = lookFor(h.entry.category).icon
          return {
            key: `guide:${h.entry.id}`, group: "Guides", title: h.entry.title, matched: h.matched, sub: h.entry.category,
            icon: <SuggestTile className={toneFor(h.entry.category).badge}><Icon className="h-4 w-4" /></SuggestTile>,
          }
        }),
        ...questionHits.slice(0, 3).map((h) => ({
          key: `question:${h.entry.id}`, group: "Questions", title: h.entry.title, matched: h.matched, sub: h.entry.category,
          icon: <SuggestTile className="border-slate-200 bg-slate-50 text-slate-500"><CircleHelp className="h-4 w-4" /></SuggestTile>,
        })),
      ]
    : []

  // Picking a suggestion narrows the page to it and points at it; it does not
  // open the pictures -- the person chooses "See full guide" from the card.
  const pick = (sg: Suggestion) => {
    const [kind, id] = sg.key.split(":") as ["guide" | "question", string]
    setQuery(sg.title)
    if (kind === "question") setOpenQuestion(id)
    const domId = kind === "guide" ? `guide-card-${id}` : `question-${id}`
    setFlashId(domId)
    setTimeout(() => document.getElementById(domId)?.scrollIntoView({ behavior: "smooth", block: "center" }), 60)
    setTimeout(() => setFlashId(null), 2200)
  }

  // The hash decides the view: #add-flock opens that guide, no hash is the grid.
  useEffect(() => {
    let first = true
    const go = () => {
      const id = decodeURIComponent(window.location.hash.slice(1))
      const found = GUIDES.some((g) => g.id === id)
      setOpenId(found ? id : null)
      // On arrival only scroll when a link named a guide; later, every switch returns to the top.
      if (!first || found) setTimeout(() => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 30)
      first = false
    }
    go()
    window.addEventListener("hashchange", go)
    return () => window.removeEventListener("hashchange", go)
  }, [])

  const openGuide = (id: string) => {
    if (window.location.hash === `#${id}`) window.dispatchEvent(new HashChangeEvent("hashchange"))
    else window.location.hash = id
  }
  const backToGrid = () => {
    // Drop the hash without a jump; pushState fires no hashchange, so set the view here.
    window.history.pushState(null, "", window.location.pathname + window.location.search)
    setOpenId(null)
    setTimeout(() => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 30)
  }

  const finishedCount = GUIDES.filter((g) => finished.has(g.id)).length
  const pictureCount = GUIDES.reduce((n, g) => n + shotsFor(g.id).length, 0)
  const openIndex = openId ? GUIDES.findIndex((g) => g.id === openId) : -1
  const open = openIndex >= 0 ? GUIDES[openIndex] : null
  const prev = openIndex > 0 ? GUIDES[openIndex - 1] : null
  const next = openIndex >= 0 && openIndex < GUIDES.length - 1 ? GUIDES[openIndex + 1] : null

  return (
    // The whole width of the page is the guide.
    <div ref={topRef} className="scroll-mt-6">
      <div className="w-full min-w-0 space-y-10">
        {open ? (
          /* ------------------------------------------------ one guide */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={backToGrid}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="h-4 w-4" /> All guides
              </button>
              <span className="text-xs text-slate-500">Guide {openIndex + 1} of {GUIDES.length}</span>
            </div>

            <GuideStepper
              key={open.id}
              guide={open}
              shots={shotsFor(open.id)}
              tone={toneFor(open.category)}
              canOpen={canOpen}
              onComplete={markFinished}
              nextGuide={next}
              onOpenGuide={openGuide}
              onBack={backToGrid}
            />

            <div className="grid gap-3 sm:grid-cols-2">
              {prev ? (
                <button type="button" onClick={() => openGuide(prev.id)} className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-slate-300 hover:shadow-md">
                  <span className="flex items-center gap-1 text-xs text-slate-500"><ChevronLeft className="h-3.5 w-3.5" /> Previous guide</span>
                  <span className="mt-1 block text-sm font-medium text-slate-900">{prev.title}</span>
                </button>
              ) : <span className="hidden sm:block" />}
              {next && (
                <button type="button" onClick={() => openGuide(next.id)} className="rounded-xl border border-slate-200 bg-white p-4 text-right transition hover:border-slate-300 hover:shadow-md">
                  <span className="flex items-center justify-end gap-1 text-xs text-slate-500">Next guide <ChevronRight className="h-3.5 w-3.5" /></span>
                  <span className="mt-1 block text-sm font-medium text-slate-900">{next.title}</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* ------------------------------------------------ hero */}
            <section className="relative z-30 rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-slate-50 to-emerald-50/70 px-6 py-8 sm:px-10 sm:py-10">
              <div className="grid items-center gap-8 md:grid-cols-[minmax(0,1fr)_17rem] lg:grid-cols-[minmax(0,1fr)_22rem]">
                <div className="space-y-4">
                  <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Setup Guide</h1>
                  <p className="max-w-md text-sm leading-relaxed text-slate-600">
                    Step-by-step guides with a picture of every step: set up your farm first, then the daily work.
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1.5" aria-hidden>
                      {categories.filter((c) => c !== "All").map((c) => {
                        const Icon = lookFor(c).icon
                        return (
                          <span key={c} title={c} className={cn("flex h-7 w-7 items-center justify-center rounded-md border", toneFor(c).badge)}>
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                        )
                      })}
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                      <Images className="h-3.5 w-3.5" /> {GUIDES.length} guides · {pictureCount} pictures
                    </span>
                    {finishedCount > 0 && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" /> {finishedCount} of {GUIDES.length} guides finished
                      </span>
                    )}
                  </div>
                  <div className="max-w-md pt-1">
                    <SuggestSearch
                      query={query}
                      onQueryChange={setQuery}
                      suggestions={suggestions}
                      onPick={pick}
                      placeholder="Search a guide, e.g. add a flock, record a sale…"
                      label="Search the guides"
                      emptyText="No guide matches. Try other words."
                    />
                  </div>
                </div>
                <HeroArt className="hidden w-full md:block" />
              </div>
            </section>

            {/* ------------------------------------------------ farm setup */}
            {isAdmin && <FarmSetupProgress hasGuide={(id) => GUIDES.some((g) => g.id === id)} onOpenGuide={openGuide} />}

            {/* ------------------------------------------------ guides */}
            <section className="space-y-5">
              {searching ? (
                <p className="text-center text-sm text-slate-600">
                  {shown.length === 0 ? "No guide matches" : `${shown.length} ${shown.length === 1 ? "guide matches" : "guides match"}`}{" "}
                  &ldquo;<span className="font-medium text-slate-900">{query.trim()}</span>&rdquo;
                </p>
              ) : (
              <div role="tablist" aria-label="Guide sections" className="flex flex-wrap justify-center gap-2">
                {categories.map((cat) => {
                  const tone = toneFor(cat === "All" ? "" : cat)
                  const on = selectedCategory === cat
                  return (
                    <Badge
                      key={cat}
                      role="tab"
                      aria-selected={on}
                      tabIndex={0}
                      variant={on ? "default" : "outline"}
                      className={`cursor-pointer rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${on ? `${tone.chipOn} shadow` : `bg-white ${tone.chip}`}`}
                      onClick={() => setSelectedCategory(cat)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedCategory(cat) } }}
                    >
                      {cat}
                      <span className={`ml-2 rounded-full px-1.5 text-xs ${on ? "bg-white/25" : "bg-slate-100 text-slate-500"}`}>
                        {cat === "All" ? GUIDES.length : GUIDES.filter((g) => g.category === cat).length}
                      </span>
                    </Badge>
                  )
                })}
              </div>
              )}

              {searching && shown.length === 0 && (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
                  <SearchX className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="mt-2 text-sm text-slate-600">Try other words, or look in the Help Center.</p>
                  <div className="mt-3 flex justify-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => setQuery("")}>Show all guides</Button>
                    <Button asChild size="sm" className="bg-indigo-600 hover:bg-indigo-700"><Link href="/help">Help Center</Link></Button>
                  </div>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {shown.map((g) => {
                  const look = lookFor(g.category)
                  const n = shotsFor(g.id).length
                  const done = finished.has(g.id)
                  return (
                    <button
                      key={g.id}
                      id={`guide-card-${g.id}`}
                      type="button"
                      onClick={() => openGuide(g.id)}
                      className={cn(
                        "group flex items-start gap-4 rounded-xl border border-slate-200 bg-white p-5 text-left transition-all hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400",
                        flashId === `guide-card-${g.id}` && "ring-2 ring-indigo-400 ring-offset-2",
                      )}
                    >
                      <span className={cn("relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border", toneFor(g.category).badge)}>
                        <look.icon className="h-6 w-6" />
                        {done && (
                          <span className="absolute -right-1.5 -top-1.5 rounded-full bg-white" title="You've finished this guide">
                            <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold leading-snug text-slate-900"><Highlighted text={g.title} matched={matchedFor.get(g.id) ?? []} /></span>
                        <span className="my-3 block h-px bg-slate-100" />
                        <span className="flex items-center justify-between gap-2">
                          <span className={cn("inline-flex items-center gap-0.5 text-xs font-semibold", look.accent)}>
                            {done ? "Read again" : "See full guide"} <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <Images className="h-3 w-3" /> {n}
                          </span>
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>

            {/* ------------------------------------------------ questions */}
            {questionsShown.length > 0 && (
              <section className="mx-auto max-w-4xl space-y-4">
                <h2 className="text-center text-xl font-semibold text-slate-900">Frequently asked questions</h2>
                <Accordion type="single" collapsible value={openQuestion} onValueChange={setOpenQuestion} className="space-y-2">
                  {questionsShown.map((q) => {
                    const links = (q.links ?? []).filter((l) => canOpen(l.href))
                    return (
                      <AccordionItem
                        key={q.id}
                        id={`question-${q.id}`}
                        value={q.id}
                        className={cn("scroll-mt-28 rounded-xl border border-slate-200 bg-white px-4 shadow-sm transition-shadow last:border-b", flashId === `question-${q.id}` && "ring-2 ring-indigo-400 ring-offset-2")}
                      >
                        <AccordionTrigger className="text-left text-sm font-medium text-slate-900 hover:no-underline">
                          {q.title}
                        </AccordionTrigger>
                        <AccordionContent className="text-sm leading-relaxed text-slate-600">
                          <HelpBody body={q.body} matched={[]} />
                          {links.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {links.map((l) => (
                                <Link
                                  key={l.href}
                                  href={l.href}
                                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                                >
                                  {l.label} <ExternalLink className="h-3 w-3" />
                                </Link>
                              ))}
                            </div>
                          )}
                        </AccordionContent>
                      </AccordionItem>
                    )
                  })}
                </Accordion>
              </section>
            )}
          </>
        )}

        {/* More help */}
        <div className="flex flex-wrap justify-center gap-2 pb-4">
          <Button asChild variant="ghost" size="sm">
            <Link href="/help"><HelpCircle className="mr-1.5 h-4 w-4" /> Help Center</Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/poultry-videos"><PlayCircle className="mr-1.5 h-4 w-4" /> Support Videos</Link>
          </Button>
        </div>
      </div>

    </div>
  )
}

/**
 * The hero picture: a screen with a ticked checklist, gears, an egg picture
 * card and a speech bubble, in the app's emerald and indigo. Drawn inline so
 * it costs no download and stays sharp at any size. Decorative only.
 */
function HeroArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 210" className={className} aria-hidden="true">
      <circle cx="150" cy="105" r="92" className="fill-emerald-100/60" />
      <g className="fill-indigo-200">
        <circle cx="62" cy="58" r="22" />
        {Array.from({ length: 8 }).map((_, i) => (
          <rect key={i} x="57" y="28" width="10" height="12" rx="2" transform={`rotate(${i * 45} 62 58)`} />
        ))}
      </g>
      <circle cx="62" cy="58" r="9" className="fill-white" />
      <g className="fill-emerald-200">
        <circle cx="236" cy="150" r="14" />
        {Array.from({ length: 8 }).map((_, i) => (
          <rect key={i} x="232.5" y="130" width="7" height="9" rx="1.5" transform={`rotate(${i * 45} 236 150)`} />
        ))}
      </g>
      <circle cx="236" cy="150" r="5.5" className="fill-white" />

      <rect x="78" y="52" width="150" height="104" rx="8" className="fill-slate-700" />
      <rect x="85" y="59" width="136" height="88" rx="4" className="fill-white" />
      <rect x="85" y="59" width="136" height="14" rx="4" className="fill-emerald-600" />
      <rect x="85" y="67" width="136" height="6" className="fill-emerald-600" />
      <circle cx="93" cy="66" r="2" className="fill-white" />
      <circle cx="100" cy="66" r="2" className="fill-white" />
      <circle cx="107" cy="66" r="2" className="fill-white" />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <circle cx="100" cy={88 + i * 18} r="6" className={i < 2 ? "fill-emerald-500" : "fill-slate-200"} />
          {i < 2 && (
            <path d={`M97 ${88 + i * 18} l2.2 2.2 l4 -4.4`} className="stroke-white" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          )}
          <rect x="112" y={85 + i * 18} width={i === 1 ? 70 : 90} height="6" rx="3" className="fill-slate-200" />
        </g>
      ))}
      <rect x="140" y="156" width="26" height="18" className="fill-slate-600" />
      <rect x="116" y="174" width="74" height="7" rx="3.5" className="fill-slate-700" />

      <rect x="40" y="118" width="54" height="44" rx="6" className="fill-white stroke-slate-200" strokeWidth="1.5" />
      <rect x="46" y="124" width="42" height="22" rx="3" className="fill-sky-100" />
      <ellipse cx="67" cy="135" rx="6" ry="8" className="fill-amber-100 stroke-amber-300" strokeWidth="1.2" />
      <rect x="46" y="150" width="28" height="4" rx="2" className="fill-slate-200" />

      <path d="M200 22 h54 a8 8 0 0 1 8 8 v26 a8 8 0 0 1 -8 8 h-30 l-10 10 v-10 h-14 a8 8 0 0 1 -8 -8 v-26 a8 8 0 0 1 8 -8 z" className="fill-indigo-600" />
      <path d="M216 43 l6 6 l13 -13" className="stroke-white" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
