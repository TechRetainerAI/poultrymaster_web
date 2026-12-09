"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { ArrowLeft, ArrowRight, Check, CheckCircle2, ExternalLink, GalleryHorizontal, Rows3, RotateCcw, ZoomIn } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { HelpEntry, HelpShot } from "@/lib/help/help-types"
import type { HelpTone } from "./help-entry-card"
import { HelpShots } from "./help-shots"

const VIEW_KEY = "setup-guide-view"

/**
 * One picture guide, one step at a time.
 *
 * A bar across the top has a segment per step: green once passed, the
 * current one highlighted, and any segment can be clicked to jump. Back and
 * Next (or the arrow keys) move through the steps; the last step's button is
 * Finish, which shows a "Guide complete" screen with the next guide and the
 * pages it is about. "Show all steps" lays every picture out on one page for
 * people who prefer to scroll.
 */
export function GuideStepper({
  guide, shots, tone, canOpen, onComplete, nextGuide, onOpenGuide, onBack,
}: {
  guide: HelpEntry
  shots: HelpShot[]
  tone: HelpTone
  /** Whether this user may open a linked page. Links they may not are hidden. */
  canOpen: (href: string) => boolean
  /** Called once when the person reaches the end. */
  onComplete: (id: string) => void
  nextGuide: HelpEntry | null
  onOpenGuide: (id: string) => void
  onBack: () => void
}) {
  const [step, setStep] = useState(0)
  const [finished, setFinished] = useState(false)
  // How this person likes to read guides: "steps" (Back/Next, the default)
  // or "scroll" (every picture on one page). Remembered in this browser, so
  // whoever prefers scrolling picks it once.
  const [showAll, setShowAllState] = useState(false)
  useEffect(() => { try { setShowAllState(localStorage.getItem(VIEW_KEY) === "scroll") } catch { /* default */ } }, [])
  const setShowAll = (v: boolean) => {
    setShowAllState(v)
    try { localStorage.setItem(VIEW_KEY, v ? "scroll" : "steps") } catch { /* only this browser's convenience */ }
  }
  const n = shots.length
  const shot = shots[Math.min(step, n - 1)]
  const links = (guide.links ?? []).filter((l) => canOpen(l.href))
  const last = step === n - 1

  const go = (i: number) => { setFinished(false); setStep(Math.max(0, Math.min(n - 1, i))) }
  const finish = () => { setFinished(true); onComplete(guide.id) }

  // The next picture loads while this one is read.
  useEffect(() => {
    const next = shots[step + 1]
    if (next) { const img = new Image(); img.src = next.src }
  }, [step, shots])

  // Arrow keys move through the steps (not while typing somewhere).
  useEffect(() => {
    if (showAll) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return
      if (e.key === "ArrowRight") { if (finished) return; if (last) finish(); else go(step + 1) }
      if (e.key === "ArrowLeft") go(finished ? n - 1 : step - 1)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  const passed = (i: number) => finished || i < step

  return (
    <div className="space-y-4">
      {/* Title, progress, the step's caption and Back/Next -- one compact bar
          above the picture, so the picture can use the whole width of the page. */}
      <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-2">
            <Badge variant="outline" className={`shrink-0 text-[11px] font-medium ${tone.badge}`}>{guide.category}</Badge>
            <h1 className="truncate text-base font-bold text-slate-900 sm:text-lg">{guide.title}</h1>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {/* Step by step, or every picture on one page to scroll */}
            <div role="radiogroup" aria-label="How to show the guide" className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {([[false, "Step by step", GalleryHorizontal], [true, "Scroll all", Rows3]] as const).map(([v, label, Icon]) => (
                <button
                  key={label}
                  type="button"
                  role="radio"
                  aria-checked={showAll === v}
                  onClick={() => setShowAll(v)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    showAll === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" /> <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>
            {!showAll && !finished && (
              <>
                <Button variant="outline" size="sm" onClick={() => (step === 0 ? onBack() : go(step - 1))}>
                  <ArrowLeft className="mr-1 h-4 w-4" /> {step === 0 ? "All guides" : "Back"}
                </Button>
                {last ? (
                  <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={finish}>
                    <Check className="mr-1 h-4 w-4" /> Finish
                  </Button>
                ) : (
                  <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => go(step + 1)}>
                    Next step <ArrowRight className="ml-1 h-4 w-4" />
                  </Button>
                )}
              </>
            )}
          </div>
        </div>

        {!showAll && (
          <div className="mt-3 flex items-center gap-3">
            <span className="shrink-0 text-xs font-semibold text-slate-700">
              {finished ? "Guide complete" : `Step ${step + 1} of ${n}`}
            </span>
            <div className="flex flex-1 gap-1.5" role="group" aria-label="Steps">
              {shots.map((s, i) => (
                <button
                  key={s.src}
                  type="button"
                  onClick={() => go(i)}
                  aria-label={`Step ${i + 1}${passed(i) ? ", done" : ""}`}
                  aria-current={!finished && i === step ? "step" : undefined}
                  className={cn(
                    "h-2.5 flex-1 rounded-full transition-colors",
                    passed(i) ? "bg-emerald-500 hover:bg-emerald-600" : i === step ? "bg-emerald-300" : "bg-slate-200 hover:bg-slate-300",
                  )}
                />
              ))}
            </div>
            <span className="hidden shrink-0 text-xs text-slate-500 sm:block">
              {finished ? "100%" : `${Math.round((step / n) * 100)}%`}
            </span>
          </div>
        )}

        {!showAll && !finished && (
          <div className="mt-3 flex gap-3 border-t border-slate-100 pt-3">
            <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-indigo-600 px-2.5 text-xs font-semibold text-white">
              Step {step + 1}
            </span>
            <p className="text-sm leading-relaxed text-slate-800 sm:text-base">{shot.caption}</p>
          </div>
        )}
      </div>

      {showAll ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <HelpShots shots={shots} title={guide.title} />
        </div>
      ) : finished ? (
        /* ------------------------------------------------ finish */
        <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-white to-emerald-50 px-6 py-10 text-center shadow-sm">
          <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-500" />
          <h2 className="mt-3 text-xl font-semibold text-slate-900">Guide complete</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            You&apos;ve been through every step of &ldquo;{guide.title}&rdquo;.
            {links.length > 0 ? " Ready to try it yourself?" : ""}
          </p>
          {links.length > 0 && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {links.map((l) => (
                <Button key={l.href} asChild variant="outline" size="sm">
                  <Link href={l.href}>{l.label} <ExternalLink className="ml-1.5 h-3.5 w-3.5" /></Link>
                </Button>
              ))}
            </div>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {nextGuide && (
              <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={() => onOpenGuide(nextGuide.id)}>
                Next guide: {nextGuide.title} <ArrowRight className="ml-1.5 h-4 w-4" />
              </Button>
            )}
            <Button variant="outline" onClick={onBack}>All guides</Button>
            <Button variant="ghost" onClick={() => go(0)}><RotateCcw className="mr-1.5 h-4 w-4" /> Start again</Button>
          </div>
        </div>
      ) : (
        /* ------------------------------------------------ one step */
        <div>
          <a
            href={shot.src}
            target="_blank"
            rel="noreferrer"
            // As wide as the page allows, never wider than the picture itself
            // (stretching past its own pixels is what makes it blurry).
            style={{ maxWidth: shot.width }}
            className="group relative mx-auto block overflow-hidden rounded-xl border border-slate-200 bg-slate-50 shadow-sm"
            aria-label={`Open step ${step + 1} full size`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- static, pre-sized JPEGs */}
            <img key={shot.src} src={shot.src} alt={shot.caption} width={shot.width} height={shot.height} className="h-auto w-full animate-in fade-in duration-300" />
            <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-slate-900/70 px-2 py-1 text-[11px] text-white opacity-0 transition-opacity group-hover:opacity-100">
              <ZoomIn className="h-3 w-3" /> Full size
            </span>
          </a>
          <p className="mt-2 text-center text-xs text-slate-400">Tip: use the ← → keys to move between steps</p>
        </div>
      )}
    </div>
  )
}
