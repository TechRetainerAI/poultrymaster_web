"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { ArrowRight, Check, ChevronDown, ChevronUp, Images, Loader2, PartyPopper, RotateCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import { useSetupProgress } from "@/hooks/use-setup-progress"
import { SETUP_STEPS, setupProgress, stepStates } from "@/lib/help/setup-path"

/**
 * "Farm setup": a full-width progress bar across the Setup Guide.
 *
 * The bar fills as steps are done; under it, every step as a numbered dot on
 * one line (green tick = done, ring = the one to do next). Picking a dot shows
 * that step: what it is, a "See how, with pictures" button for its guide, and
 * the page that does it. Steps tick themselves from the farm's data; settings
 * steps are ticked by the person (lib/help/setup-path.ts).
 */
export function FarmSetupProgress({ hasGuide, onOpenGuide }: {
  hasGuide: (id: string) => boolean
  onOpenGuide: (id: string) => void
}) {
  const { counts, ticked, toggleTick, loading, reload } = useSetupProgress(true)
  const states = useMemo(() => stepStates(SETUP_STEPS, counts, ticked), [counts, ticked])
  const progress = setupProgress(SETUP_STEPS, states)
  const pct = loading ? 0 : Math.round((progress.done / progress.total) * 100)

  // Folded once everything is done; open while there is work left.
  const [openOverride, setOpenOverride] = useState<boolean | null>(null)
  const open = openOverride ?? (loading || !progress.complete)
  // The step shown under the dots: the one picked, else the next to do.
  const [picked, setPicked] = useState<string | null>(null)
  const currentId = picked ?? progress.next ?? SETUP_STEPS[0].id
  const currentIndex = SETUP_STEPS.findIndex((s) => s.id === currentId)
  const current = SETUP_STEPS[currentIndex]
  const currentDone = states[current.id] === "done"

  return (
    <section aria-label="Farm setup progress" className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Summary: title, the bar, the count */}
      <button
        type="button"
        onClick={() => setOpenOverride(!open)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl px-5 py-4 text-left transition-colors hover:bg-slate-50 sm:px-6"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">Farm setup</h2>
            {!loading && progress.complete && <Badge className="bg-emerald-600 hover:bg-emerald-600">All done</Badge>}
          </div>
          <p className="text-xs text-slate-500">
            {loading ? "Checking your farm…" : progress.complete
              ? "Your farm is set up. The guides below cover the daily work."
              : "Follow the steps in order. Each one ticks itself once it is done."}
          </p>
        </div>
        <div className="flex min-w-[12rem] flex-1 items-center gap-3">
          <div
            className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={loading ? 0 : progress.done}
            aria-label="Farm setup steps done"
          >
            <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all duration-700" style={{ width: `${pct}%` }} />
          </div>
          <span className="shrink-0 text-sm font-semibold text-slate-700">
            {loading ? <Loader2 className="h-4 w-4 animate-spin text-slate-400" /> : `${progress.done} of ${progress.total} done`}
          </span>
        </div>
        {open ? <ChevronUp className="h-5 w-5 shrink-0 text-slate-400" /> : <ChevronDown className="h-5 w-5 shrink-0 text-slate-400" />}
      </button>

      {open && (
        <div className="border-t border-slate-100 px-5 pb-5 pt-4 sm:px-6">
          {/* Every step as a dot on one line, joined; scrolls sideways on a phone */}
          <ol className="flex overflow-x-auto pb-2">
            {SETUP_STEPS.map((step, i) => {
              const done = states[step.id] === "done"
              const isNext = !loading && progress.next === step.id
              const on = step.id === currentId
              const prevDone = i > 0 && states[SETUP_STEPS[i - 1].id] === "done"
              return (
                <li key={step.id} className="relative flex min-w-[5.5rem] flex-1 flex-col items-center">
                  {/* the line from the previous dot: green once that step is done */}
                  {i > 0 && (
                    <span className={cn("absolute right-1/2 top-4 h-0.5 w-full -translate-y-1/2", prevDone ? "bg-emerald-400" : "bg-slate-200")} aria-hidden />
                  )}
                  <button
                    type="button"
                    onClick={() => setPicked(step.id)}
                    aria-current={on ? "step" : undefined}
                    aria-label={`Step ${i + 1}: ${step.title}${done ? ", done" : ""}`}
                    className={cn(
                      "relative z-10 flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold transition-all",
                      done ? "bg-emerald-600 text-white" : isNext ? "bg-white text-emerald-800 ring-2 ring-emerald-500" : "bg-slate-100 text-slate-500",
                      on && "scale-110 shadow-md ring-4 ring-emerald-100",
                    )}
                  >
                    {done ? <Check className="h-4 w-4" /> : i + 1}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPicked(step.id)}
                    className={cn("mt-1.5 px-1 text-center text-[11px] leading-tight", on ? "font-semibold text-slate-900" : done ? "text-slate-500" : "text-slate-600")}
                  >
                    {step.title}
                  </button>
                </li>
              )
            })}
          </ol>

          {/* The picked step */}
          <div className={cn("mt-3 rounded-xl border p-4", currentDone ? "border-emerald-200 bg-emerald-50/50" : "border-slate-200 bg-slate-50/60")}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium uppercase tracking-wide text-slate-500">Step {currentIndex + 1} of {SETUP_STEPS.length}</span>
              {currentDone && <Badge className="gap-1 bg-emerald-600 hover:bg-emerald-600"><Check className="h-3 w-3" /> Done</Badge>}
              {!loading && progress.next === current.id && <Badge variant="outline" className="border-emerald-300 bg-white text-emerald-700">Do this next</Badge>}
              {current.optional && <Badge variant="outline" className="text-slate-500">Optional</Badge>}
              {current.count && !loading && currentDone && (counts[current.count] ?? 0) > 0 && (
                <span className="text-xs text-slate-500">{counts[current.count]} recorded</span>
              )}
              {states[current.id] === "unknown" && !loading && <span className="text-xs text-slate-400">Couldn&apos;t check</span>}
            </div>
            <h3 className="mt-1 text-lg font-semibold text-slate-900">{current.title}</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">{current.detail}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {current.guide && hasGuide(current.guide) && (
                <Button type="button" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => onOpenGuide(current.guide!)}>
                  <Images className="mr-1.5 h-4 w-4" /> See how, with pictures
                </Button>
              )}
              <Button asChild variant={current.guide && hasGuide(current.guide) ? "outline" : "default"} className={cn(!(current.guide && hasGuide(current.guide)) && "bg-emerald-600 hover:bg-emerald-700")}>
                <Link href={current.href}>{current.action} <ArrowRight className="ml-1.5 h-4 w-4" /></Link>
              </Button>
              {current.manual && (
                <label className="ml-1 inline-flex cursor-pointer items-center gap-2 text-sm text-slate-600">
                  <Checkbox checked={currentDone} onCheckedChange={() => toggleTick(current.id)} aria-label={`Mark "${current.title}" as done`} />
                  Mark as done
                </label>
              )}
              {current.alt && (
                <Link href={current.alt.href} className="text-sm font-medium text-indigo-600 hover:underline">{current.alt.label}</Link>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            {!loading && progress.complete ? (
              <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700"><PartyPopper className="h-4 w-4" /> Every step is done.</span>
            ) : <span />}
            <Button type="button" size="sm" variant="ghost" className="h-8 text-slate-500" onClick={() => void reload()} disabled={loading}>
              {loading ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RotateCw className="mr-1 h-3.5 w-3.5" />}
              Check again
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
