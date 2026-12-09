"use client"

import Link from "next/link"
import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  ArrowRight, BookA, BookOpen, ChevronRight, CircleHelp, Keyboard, LifeBuoy, MessageCircle, SearchX, Wrench,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { HelpAnswerDialog } from "@/components/help/help-answer-dialog"
import { ContactSupport, type ContactSupportHandle } from "@/components/help/contact-support"
import { lookFor } from "@/components/help/category-look"
import { Highlighted } from "@/components/help/help-entry-card"
import { SuggestSearch, SuggestTile, type Suggestion } from "@/components/help/suggest-search"
import { useSearchPages } from "@/hooks/use-global-search"
import { rankPages } from "@/lib/search/page-index"
import { prepareHelpIndex, searchHelp } from "@/lib/help/help-search"
import type { HelpEntry, HelpKind } from "@/lib/help/help-types"
import { FEATURE_GUIDES, HELP_ENTRIES, toneFor } from "@/lib/help/poultry-help-content"
import { cn } from "@/lib/utils"

const SHORTCUTS: { keys: string[]; what: string }[] = [
  { keys: ["Ctrl", "K"], what: "Search pages, customers and flocks from anywhere" },
  { keys: ["/"], what: "Same, when you are not typing in a box" },
  { keys: ["↑", "↓", "Enter"], what: "Move through search results and open one" },
  { keys: ["Esc"], what: "Clear the search, then close it" },
]

type Tab = "questions" | "troubleshooting" | "glossary"
const TAB_FOR_KIND: Record<HelpKind, Tab> = { faq: "questions", fix: "troubleshooting", term: "glossary" }
const KIND_LABEL: Record<HelpKind, string> = { faq: "Questions", fix: "Troubleshooting", term: "Glossary" }
const KIND_ICON = { faq: CircleHelp, fix: Wrench, term: BookA } as const

const FAQS = HELP_ENTRIES.filter((e) => e.kind === "faq")
const FIXES = HELP_ENTRIES.filter((e) => e.kind === "fix")
const TERMS = HELP_ENTRIES.filter((e) => e.kind === "term").sort((a, b) => a.title.localeCompare(b.title))
const CATEGORIES = Array.from(new Set(FAQS.map((f) => f.category)))
const INDEX = prepareHelpIndex(HELP_ENTRIES)

/**
 * The Help Center's content, without the page chrome: /help and /support
 * render it.
 *
 * Same look as the Setup Guide: a hero with a search that suggests while
 * typing (answers grouped by kind, plus pages to go to), then
 * Questions / Troubleshooting / Glossary, the feature cards, and a "Still need
 * help?" band with the contact form and shortcuts. A shared link
 * (/help#reverse-sale) still opens on its answer.
 */
export function HelpCenterView() {
  const [query, setQuery] = useState("")
  // Enter in the search shows every result as cards; until then the list
  // under the box is just suggestions.
  const [showResults, setShowResults] = useState(false)
  const [tab, setTab] = useState<Tab>("questions")
  const [selectedCategory, setSelectedCategory] = useState<string>("All")
  // The answer open in the popup, the list Previous/Next walks, and the
  // search words to highlight in it.
  const [answer, setAnswer] = useState<HelpEntry | null>(null)
  const [answerList, setAnswerList] = useState<HelpEntry[]>([])
  const [answerMatched, setAnswerMatched] = useState<string[]>([])
  const openAnswer = (entry: HelpEntry, list: HelpEntry[], matched: string[] = []) => {
    setAnswerList(list)
    setAnswerMatched(matched)
    setAnswer(entry)
  }
  const [flashId, setFlashId] = useState<string | null>(null)
  const supportRef = useRef<ContactSupportHandle>(null)
  const router = useRouter()
  const listRef = useRef<HTMLDivElement>(null)

  // The gated page list the header search uses: answer links and "Go to page"
  // results only offer pages this user may open.
  const pages = useSearchPages()
  const openable = useMemo(() => new Set(pages.map((p) => p.href.split("?")[0])), [pages])
  const canOpen = (href: string) => openable.has(href.split("?")[0])

  const searching = query.trim().length > 0
  const hits = useMemo(() => searchHelp(query, INDEX), [query])
  const pageHits = useMemo(() => rankPages(query, pages, [], 5), [query, pages])

  // Show one answer: a question or fix opens in the popup (on its tab, so
  // Previous/Next walk that list); a glossary term is short, so it is
  // scrolled to on the Glossary tab and ringed a moment.
  const reveal = (entry: HelpEntry, matched: string[] = []) => {
    setQuery("")
    setShowResults(false)
    setSelectedCategory("All")
    setTab(TAB_FOR_KIND[entry.kind])
    if (entry.kind === "term") {
      setFlashId(entry.id)
      setTimeout(() => document.getElementById(entry.id)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80)
      setTimeout(() => setFlashId(null), 2200)
    } else {
      openAnswer(entry, entry.kind === "faq" ? FAQS : FIXES, matched)
    }
  }

  // A shared link (/help#reverse-sale) opens on its answer.
  useEffect(() => {
    const go = () => {
      const id = decodeURIComponent(window.location.hash.slice(1))
      const entry = HELP_ENTRIES.find((e) => e.id === id)
      if (entry) reveal(entry)
      else if (id === "contact") document.getElementById("contact")?.scrollIntoView({ behavior: "smooth" })
    }
    go()
    window.addEventListener("hashchange", go)
    return () => window.removeEventListener("hashchange", go)
  }, [])

  // Suggestions: the best answers grouped by kind, then pages to go to.
  const suggestions: Suggestion[] = searching
    ? [
        ...(["faq", "fix", "term"] as HelpKind[]).flatMap((kind) =>
          hits.filter((h) => h.entry.kind === kind).slice(0, kind === "faq" ? 5 : 3).map((h) => {
            const Icon = kind === "faq" ? lookFor(h.entry.category).icon : KIND_ICON[kind]
            return {
              key: `entry:${h.entry.id}`, group: KIND_LABEL[kind], title: h.entry.title, matched: h.matched, sub: h.entry.category,
              icon: <SuggestTile className={kind === "faq" ? toneFor(h.entry.category).badge : "border-slate-200 bg-slate-50 text-slate-500"}><Icon className="h-4 w-4" /></SuggestTile>,
            }
          }),
        ),
        ...pageHits.map((p) => ({
          key: `page:${p.href}`, group: "Go to page", title: p.title, matched: [], sub: "Open this page",
          icon: <SuggestTile className="border-indigo-200 bg-indigo-50 text-indigo-600">{p.icon ? <p.icon className="h-4 w-4" /> : <ArrowRight className="h-4 w-4" />}</SuggestTile>,
        })),
      ]
    : []

  const pick = (s: Suggestion) => {
    const [kind, ...rest] = s.key.split(":")
    const id = rest.join(":")
    if (kind === "page") { router.push(id); return }
    const entry = HELP_ENTRIES.find((e) => e.id === id)
    if (entry) reveal(entry, s.matched)
  }

  const shownFaqs = selectedCategory === "All" ? FAQS : FAQS.filter((f) => f.category === selectedCategory)
  const termLetters = Array.from(new Set(TERMS.map((t) => t.title[0].toUpperCase())))

  return (
    <div className="w-full space-y-10">
      {/* ------------------------------------------------ hero */}
      <section className="relative z-30 rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-slate-50 to-indigo-50/70 px-6 py-8 sm:px-10 sm:py-10">
        <div className="grid items-center gap-8 md:grid-cols-[minmax(0,1fr)_15rem] lg:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="space-y-4">
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Help Center</h1>
            <p className="max-w-xl text-sm leading-relaxed text-slate-600">
              Search or pick a question to see its answer. Fixes for common problems, what the terms mean, and a quick way to reach us.
            </p>
            <div className="flex flex-wrap gap-2 text-xs text-slate-500">
              {(["faq", "fix", "term"] as HelpKind[]).map((k) => {
                const Icon = KIND_ICON[k]
                const n = k === "faq" ? FAQS.length : k === "fix" ? FIXES.length : TERMS.length
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => { setTab(TAB_FOR_KIND[k]); setTimeout(() => listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60) }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 hover:border-indigo-300 hover:text-indigo-700"
                  >
                    <Icon className="h-3.5 w-3.5" /> {n} {KIND_LABEL[k].toLowerCase()}
                  </button>
                )
              })}
            </div>
            <div className="max-w-xl pt-1">
              <SuggestSearch
                size="lg"
                query={query}
                onQueryChange={(q) => { setQuery(q); if (!q.trim()) setShowResults(false) }}
                suggestions={suggestions}
                onPick={pick}
                onSubmit={() => setShowResults(true)}
                placeholder="e.g. how do I reverse a sale?"
                label="Search help"
                emptyText="No answer matches yet. Press Enter to ask support."
              />
            </div>
          </div>
          <HelpArt className="hidden w-full md:block" />
        </div>
      </section>

      {searching && showResults ? (
        /* ------------------------------------------------ all results */
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-slate-600">
              {hits.length} {hits.length === 1 ? "answer" : "answers"} for &ldquo;<span className="text-slate-900">{query.trim()}</span>&rdquo;
            </h2>
            <Button variant="ghost" size="sm" onClick={() => { setQuery(""); setShowResults(false) }}>Back to topics</Button>
          </div>

          {hits.length > 0 ? (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {hits.map(({ entry, matched }) => (
                  <AnswerCard key={entry.id} entry={entry} matched={matched} showKind
                    onOpen={() => openAnswer(entry, hits.map((h) => h.entry), matched)} />
                ))}
              </div>
              <p className="pt-2 text-center text-sm text-slate-500">
                Not what you needed?{" "}
                <button type="button" onClick={() => supportRef.current?.ask(query.trim())} className="font-medium text-indigo-600 hover:underline">
                  Ask support
                </button>
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
              <SearchX className="mx-auto h-10 w-10 text-slate-300" />
              <p className="mt-2 text-sm text-slate-600">No answer matches &ldquo;{query.trim()}&rdquo; yet.</p>
              <Button className="mt-3 bg-indigo-600 hover:bg-indigo-700" size="sm" onClick={() => supportRef.current?.ask(query.trim())}>
                <MessageCircle className="mr-1.5 h-4 w-4" /> Ask support this question
              </Button>
            </div>
          )}
        </section>
      ) : (
        <>
          {/* ------------------------------------------------ answers */}
          <section ref={listRef} className="scroll-mt-6 space-y-4">
            {/* Questions / Troubleshooting / Glossary */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Same pill tabs as Generic > Partners & Capital: one row in a white
                  box, the active tab solid indigo; scrolls sideways on a phone. */}
              <div role="tablist" aria-label="Kinds of help" className="flex w-max max-w-full gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
                {(["faq", "fix", "term"] as HelpKind[]).map((k) => {
                  const t = TAB_FOR_KIND[k]
                  const Icon = KIND_ICON[k]
                  const on = tab === t
                  const n = k === "faq" ? FAQS.length : k === "fix" ? FIXES.length : TERMS.length
                  return (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      onClick={() => setTab(t)}
                      className={cn(
                        "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-medium transition-colors",
                        on ? "bg-indigo-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <Icon className="h-4 w-4" />{KIND_LABEL[k]}
                      <span className={cn("rounded-full px-1.5 text-xs", on ? "bg-white/25 text-white" : "bg-slate-100 text-slate-500")}>{n}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {tab === "questions" && (
              <>
                <div className="flex flex-wrap gap-2">
                  {["All", ...CATEGORIES].map((cat) => {
                    const tone = toneFor(cat === "All" ? "" : cat)
                    const on = selectedCategory === cat
                    return (
                      <Badge
                        key={cat}
                        role="button"
                        tabIndex={0}
                        variant={on ? "default" : "outline"}
                        className={`cursor-pointer rounded-full px-3 py-1 transition-colors ${on ? `${tone.chipOn} shadow` : `bg-white ${tone.chip}`}`}
                        onClick={() => setSelectedCategory(cat)}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedCategory(cat) } }}
                      >
                        {cat}
                        <span className={`ml-1.5 text-[10px] ${on ? "opacity-80" : "text-slate-400"}`}>
                          {cat === "All" ? FAQS.length : FAQS.filter((f) => f.category === cat).length}
                        </span>
                      </Badge>
                    )
                  })}
                </div>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {shownFaqs.map((e) => (
                    <AnswerCard key={e.id} entry={e} onOpen={() => openAnswer(e, shownFaqs)} />
                  ))}
                </div>
              </>
            )}

            {tab === "troubleshooting" && (
              <>
                <p className="text-sm text-slate-500">Something looks wrong? Find the symptom, open it, and work through the checks in order.</p>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {FIXES.map((e) => (
                    <AnswerCard key={e.id} entry={e} onOpen={() => openAnswer(e, FIXES)} />
                  ))}
                </div>
              </>
            )}

            {tab === "glossary" && (
              <>
                <div className="flex flex-wrap gap-1">
                  {termLetters.map((l) => (
                    <a key={l} href={`#letter-${l}`}
                      onClick={(e) => { e.preventDefault(); document.getElementById(`letter-${l}`)?.scrollIntoView({ behavior: "smooth", block: "start" }) }}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:border-indigo-300 hover:text-indigo-700">
                      {l}
                    </a>
                  ))}
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {TERMS.map((t, i) => {
                    const letter = t.title[0].toUpperCase()
                    const firstOfLetter = i === 0 || TERMS[i - 1].title[0].toUpperCase() !== letter
                    const links = (t.links ?? []).filter((l) => canOpen(l.href))
                    return (
                      <div
                        key={t.id}
                        id={t.id}
                        className={cn(
                          "scroll-mt-24 rounded-xl border border-slate-200 bg-white p-4 transition-all",
                          flashId === t.id && "ring-2 ring-indigo-400 ring-offset-2",
                        )}
                      >
                        {firstOfLetter && <span id={`letter-${letter}`} className="block scroll-mt-24" />}
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                          <div className="font-semibold text-slate-900">{t.title}</div>
                          <Badge variant="outline" className={`text-[10px] font-medium ${toneFor(t.category).badge}`}>{t.category}</Badge>
                        </div>
                        <div className="mt-1.5 text-sm leading-relaxed text-slate-600">{t.body}</div>
                        {links.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-3">
                            {links.map((l) => (
                              <Link key={l.href} href={l.href} className="text-xs font-medium text-indigo-600 hover:underline">
                                {l.label} →
                              </Link>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </section>

          {/* ------------------------------------------------ feature guide */}
          <section className="space-y-4">
            <h2 className="flex items-center justify-center gap-2 text-xl font-semibold text-slate-900">
              <BookOpen className="h-5 w-5 text-indigo-600" /> Feature Guide
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {FEATURE_GUIDES.filter((g) => canOpen(g.path)).map((guide) => (
                <Link
                  key={guide.path}
                  href={guide.path}
                  className="group flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 transition-all hover:-translate-y-0.5 hover:shadow-md"
                >
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${guide.tint}`}>
                    <guide.icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-900">{guide.title}</span>
                    <span className="block truncate text-xs text-slate-500">{guide.description}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-500" />
                </Link>
              ))}
            </div>
          </section>
        </>
      )}

      {/* ------------------------------------------------ still need help */}
      <section className="space-y-4">
        <div className="text-center">
          <h2 className="text-xl font-semibold text-slate-900">Still need help?</h2>
          <p className="text-sm text-slate-500">Send us a message, or move around faster with the shortcuts.</p>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <ContactSupport ref={supportRef} />
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Keyboard className="h-5 w-5 text-indigo-600" /> Shortcuts
            </h3>
            <div className="mt-4 space-y-3">
              {SHORTCUTS.map((s) => (
                <div key={s.what} className="flex items-start justify-between gap-3 text-sm">
                  <span className="text-slate-600">{s.what}</span>
                  <span className="flex shrink-0 gap-1">
                    {s.keys.map((k) => (
                      <kbd key={k} className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">{k}</kbd>
                    ))}
                  </span>
                </div>
              ))}
              <div className="flex items-start gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
                <LifeBuoy className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <span>Every answer has a <span className="font-medium text-slate-700">Copy link</span> button — send it to a colleague and it opens on that answer.</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <HelpAnswerDialog
        entry={answer}
        list={answerList}
        onChange={setAnswer}
        canOpen={canOpen}
        matched={answerMatched}
        onAskSupport={(q) => supportRef.current?.ask(q)}
      />
    </div>
  )
}

/**
 * A question or fix as a card: its topic's icon, the question, and "Read the
 * answer". Opens the answer popup.
 */
function AnswerCard({ entry, onOpen, matched = [], showKind = false }: {
  entry: HelpEntry
  onOpen: () => void
  matched?: string[]
  showKind?: boolean
}) {
  const look = lookFor(entry.category)
  const Icon = entry.kind === "faq" ? look.icon : KIND_ICON[entry.kind]
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex items-start gap-4 rounded-xl border border-slate-200 bg-white p-5 text-left transition-all hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
    >
      <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border", toneFor(entry.category).badge)}>
        <Icon className="h-5 w-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col self-stretch">
        <span className="block text-sm font-semibold leading-snug text-slate-900"><Highlighted text={entry.title} matched={matched} /></span>
        <span className="mt-1 block text-[11px] text-slate-500">{showKind ? `${KIND_LABEL[entry.kind]} · ${entry.category}` : entry.category}</span>
        <span className="mt-auto pt-3">
          <span className="mb-3 block h-px bg-slate-100" />
          <span className={cn("inline-flex items-center gap-0.5 text-xs font-semibold", look.accent)}>
            {entry.kind === "fix" ? "See the fix" : entry.kind === "term" ? "What it means" : "Read the answer"}
            <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </span>
      </span>
    </button>
  )
}

/**
 * The hero picture: a help window with question and answer bubbles and a
 * life ring, in the app's indigo and emerald. Inline so it costs no download.
 * Decorative only.
 */
function HelpArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 210" className={className} aria-hidden="true">
      <circle cx="145" cy="105" r="92" className="fill-indigo-100/60" />
      {/* window */}
      <rect x="62" y="40" width="160" height="124" rx="10" className="fill-white stroke-slate-200" strokeWidth="2" />
      <rect x="62" y="40" width="160" height="20" rx="10" className="fill-indigo-600" />
      <rect x="62" y="50" width="160" height="10" className="fill-indigo-600" />
      <circle cx="74" cy="50" r="2.5" className="fill-white" />
      <circle cx="83" cy="50" r="2.5" className="fill-white" />
      <circle cx="92" cy="50" r="2.5" className="fill-white" />
      {/* search bar */}
      <rect x="76" y="70" width="132" height="14" rx="7" className="fill-slate-100" />
      <circle cx="86" cy="77" r="3.5" className="fill-none stroke-slate-400" strokeWidth="1.6" />
      <rect x="96" y="75" width="60" height="4" rx="2" className="fill-slate-300" />
      {/* question row */}
      <rect x="76" y="94" width="132" height="22" rx="6" className="fill-indigo-50" />
      <circle cx="88" cy="105" r="6" className="fill-indigo-500" />
      <text x="88" y="108.5" textAnchor="middle" className="fill-white" fontSize="9" fontWeight="700">?</text>
      <rect x="100" y="102" width="80" height="5" rx="2.5" className="fill-indigo-200" />
      {/* answer rows */}
      <rect x="76" y="122" width="132" height="34" rx="6" className="fill-emerald-50" />
      <circle cx="88" cy="133" r="6" className="fill-emerald-500" />
      <path d="M85 133 l2.2 2.2 l4 -4.4" className="stroke-white" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="100" y="130" width="96" height="5" rx="2.5" className="fill-emerald-200" />
      <rect x="100" y="140" width="70" height="5" rx="2.5" className="fill-emerald-200" />
      {/* chat bubble */}
      <path d="M200 14 h52 a8 8 0 0 1 8 8 v24 a8 8 0 0 1 -8 8 h-28 l-10 10 v-10 h-14 a8 8 0 0 1 -8 -8 v-24 a8 8 0 0 1 8 -8 z" className="fill-emerald-500" />
      <circle cx="214" cy="34" r="3" className="fill-white" />
      <circle cx="226" cy="34" r="3" className="fill-white" />
      <circle cx="238" cy="34" r="3" className="fill-white" />
      {/* life ring */}
      <circle cx="50" cy="160" r="24" className="fill-white stroke-rose-400" strokeWidth="10" />
      <circle cx="50" cy="160" r="24" className="fill-none stroke-white" strokeWidth="10" strokeDasharray="12 25.7" />
      <circle cx="50" cy="160" r="29" className="fill-none stroke-slate-200" strokeWidth="1" />
    </svg>
  )
}
