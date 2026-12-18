"use client"

// =============================================================================
// Transaction Impact -- the ONE rendering of an impact result. The drawer
// (quick view) and the full Explorer page both render this component over the
// same API result, so the two can never show different figures.
//
// Order is fixed and every block says which KIND of number it holds:
//   summary cards -> story -> what this transaction posted (direct) ->
//   projected (pending only) -> related activity (later, separate records) ->
//   current position -> checks -> sources & audit.
// =============================================================================

import { useMemo, useState } from "react"
import {
  AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, ChevronDown, ChevronRight, Clock,
  ExternalLink, EyeOff, Info, Lock, Minus,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { useFmt } from "@/lib/currency"
import type { ImpactEffect, ImpactResult } from "@/lib/api/transaction-impact"
import {
  explainEffect, groupBySection, narrative, summaryCards, VERIFICATION_LABELS,
} from "@/lib/transaction-impact/explain"

export interface ImpactViewProps {
  result: ImpactResult
  /** Open another record's impact (a related payment, the original sale ...). */
  onOpenImpact?: (type: string, id: string) => void
  compact?: boolean
}

function fmtDay(s: string | null | undefined): string {
  if (!s) return ""
  // Business dates are company-local wall-clock values; slice, never convert.
  const d = s.slice(0, 10)
  const [y, m, day] = d.split("-")
  return y && m && day ? `${day}/${m}/${y}` : d
}

const TONE: Record<string, string> = {
  good: "text-emerald-700 dark:text-emerald-400",
  bad: "text-rose-700 dark:text-rose-400",
  neutral: "text-foreground",
}

function VerificationBadge({ v }: { v: ImpactEffect["verification"] }) {
  const meta = VERIFICATION_LABELS[v] ?? VERIFICATION_LABELS.verified
  const cls =
    v === "verified" ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
    : v === "projected" ? "border-amber-200 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
    : v === "derived" ? "border-sky-200 bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300"
    : v === "no_direct" ? "border-slate-200 bg-slate-50 text-slate-700 dark:bg-slate-900 dark:text-slate-300"
    : "border-orange-200 bg-orange-50 text-orange-900 dark:bg-orange-950/40 dark:text-orange-300"
  return (
    <span title={meta.hint} className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium", cls)}>
      {meta.label}
    </span>
  )
}

function DirectionIcon({ d }: { d: string }) {
  if (d === "increase") return <ArrowUpRight className="h-4 w-4 text-emerald-600" aria-label="increase" />
  if (d === "decrease") return <ArrowDownRight className="h-4 w-4 text-rose-600" aria-label="decrease" />
  return <Minus className="h-4 w-4 text-muted-foreground" aria-label="no change" />
}

function EffectRow({ e, typeLabel, onOpenImpact, showDate }: {
  e: ImpactEffect; typeLabel: string; onOpenImpact?: (t: string, id: string) => void; showDate?: boolean
}) {
  const fmt = useFmt()
  const [open, setOpen] = useState(false)
  const meta = explainEffect(e, fmt, typeLabel)
  const hasSource = !!(e.sourceRef || e.sourceType || e.detail)
  return (
    <li className="py-2">
      <div className="flex items-start gap-2">
        <DirectionIcon d={e.direction} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium">
              {meta.title}
              {e.label && !["status", "created", "approved"].includes(e.effect) && (
                <span className="ml-1 font-normal text-muted-foreground">· {e.label}</span>
              )}
            </span>
            <span className={cn("shrink-0 tabular-nums text-sm font-semibold", TONE[meta.tone])}>
              {e.restricted ? <span className="inline-flex items-center gap-1 text-muted-foreground"><Lock className="h-3 w-3" />Hidden</span> : meta.figure}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{meta.sentence}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            {showDate && e.effectiveDate && <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{fmtDay(e.effectiveDate)}</span>}
            {e.verification !== "verified" && <VerificationBadge v={e.verification} />}
            {hasSource && (
              <button type="button" onClick={() => setOpen((o) => !o)}
                className="inline-flex items-center gap-0.5 hover:text-foreground focus:outline-none focus-visible:underline"
                aria-expanded={open}>
                {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                Source
              </button>
            )}
            {e.canOpenImpact && e.sourceType && e.sourceId && onOpenImpact && (
              <button type="button" onClick={() => onOpenImpact(e.sourceType!, e.sourceId!)}
                className="inline-flex items-center gap-0.5 text-primary hover:underline">
                <ExternalLink className="h-3 w-3" />View impact
              </button>
            )}
          </div>
          {open && (
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-md bg-muted/50 px-2 py-1.5 text-[11px]">
              {e.sourceRef && (<><dt className="text-muted-foreground">Record</dt><dd>{e.sourceRef}</dd></>)}
              {e.sourceType && (<><dt className="text-muted-foreground">Type</dt><dd>{e.sourceType}</dd></>)}
              {e.relationship && (<><dt className="text-muted-foreground">Link</dt><dd>{e.relationship}</dd></>)}
              {e.effectiveDate && (<><dt className="text-muted-foreground">Date</dt><dd>{fmtDay(e.effectiveDate)}</dd></>)}
              {e.status && (<><dt className="text-muted-foreground">Status</dt><dd>{e.status}</dd></>)}
              {e.detail && (<><dt className="text-muted-foreground">Basis</dt><dd>{e.detail}</dd></>)}
            </dl>
          )}
        </div>
      </div>
    </li>
  )
}

function Block({ title, hint, children, tone }: { title: string; hint?: string; children: React.ReactNode; tone?: "amber" }) {
  return (
    <section className={cn("rounded-lg border", tone === "amber" && "border-amber-300 bg-amber-50/40 dark:bg-amber-950/20")}>
      <header className="border-b px-3 py-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
      </header>
      <div className="px-3">{children}</div>
    </section>
  )
}

function Grouped({ effects, typeLabel, onOpenImpact, showDate }: {
  effects: ImpactEffect[]; typeLabel: string; onOpenImpact?: (t: string, id: string) => void; showDate?: boolean
}) {
  const groups = groupBySection(effects)
  return (
    <div className="divide-y">
      {groups.map((g) => (
        <div key={g.section} className="py-1">
          {groups.length > 1 && <div className="pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.title}</div>}
          <ul className="divide-y divide-dashed">
            {g.effects.map((e, i) => (
              <EffectRow key={`${e.effect}-${e.sourceType}-${e.sourceId}-${i}`} e={e} typeLabel={typeLabel} onOpenImpact={onOpenImpact} showDate={showDate} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

export function ImpactView({ result, onOpenImpact, compact }: ImpactViewProps) {
  const fmt = useFmt()
  const t = result.transaction
  const cards = useMemo(() => summaryCards(result, fmt), [result, fmt])
  const story = useMemo(() => narrative(result, fmt), [result, fmt])
  const [showRelated, setShowRelated] = useState(compact ? 8 : 50)

  return (
    <div className="space-y-3">
      {/* ---- header ------------------------------------------------------- */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">{t.typeLabel}</div>
          <div className="text-lg font-semibold leading-tight">{t.reference ?? `#${t.id}`}</div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            {t.businessDate && <span>{fmtDay(t.businessDate)}</span>}
            {t.party && <span>{t.party}</span>}
            {t.createdBy && <span>by {t.createdBy}</span>}
          </div>
          {t.description && <p className="mt-1 text-xs text-muted-foreground">{t.description}</p>}
        </div>
        <div className="flex flex-col items-end gap-1">
          {t.amount !== null && <div className="text-lg font-semibold tabular-nums">{fmt(t.amount)}</div>}
          <div className="flex flex-wrap justify-end gap-1">
            {t.status && <Badge variant="outline">{t.status}</Badge>}
            <VerificationBadge v={result.verification} />
          </div>
        </div>
      </div>

      {result.asOf && (
        <div className="flex items-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs text-sky-900 dark:bg-sky-950/30 dark:text-sky-200">
          <Info className="h-3.5 w-3.5" />Related activity and balances are shown as of {fmtDay(result.asOf)}.
        </div>
      )}
      {result.restrictedGroups.length > 0 && (
        <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
          <EyeOff className="h-3.5 w-3.5" />
          Some figures are hidden by your permissions ({result.restrictedGroups.map((g) => g === "cost" ? "costs & profit" : g === "bank" ? "cash account names" : g).join(", ")}).
        </div>
      )}

      {/* ---- summary cards -------------------------------------------------- */}
      {cards.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {cards.map((c) => (
            <div key={c.key} className="rounded-lg border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">{c.title}</div>
              <div className="text-sm font-semibold tabular-nums">{c.value}</div>
            </div>
          ))}
        </div>
      )}
      {story && <p className="rounded-md bg-muted/40 px-3 py-2 text-sm leading-relaxed">{story}</p>}

      {/* ---- projected (pending approval) ------------------------------------ */}
      {result.projected.length > 0 && (
        <Block title="Projected impact — not yet posted" tone="amber"
          hint="What is expected if this is approved. Nothing below has been posted to cash, stock or profit.">
          <Grouped effects={result.projected} typeLabel={t.typeLabel} onOpenImpact={onOpenImpact} />
        </Block>
      )}

      {/* ---- direct ---------------------------------------------------------- */}
      {(result.direct.length > 0 || result.derived.length > 0) && (
        <Block title="What this transaction changed"
          hint={t.businessDate ? `Direct effects, as posted on ${fmtDay(t.businessDate)}.` : "Direct effects, as posted."}>
          <Grouped effects={[...result.direct, ...result.derived]} typeLabel={t.typeLabel} onOpenImpact={onOpenImpact} />
        </Block>
      )}
      {result.direct.length === 0 && result.projected.length === 0 && (
        <div className="flex items-start gap-2 rounded-lg border px-3 py-2 text-sm">
          <Info className="mt-0.5 h-4 w-4 text-muted-foreground" />
          <span>This record did not post any financial or stock effect by itself.</span>
        </div>
      )}

      {/* ---- related --------------------------------------------------------- */}
      {result.related.length > 0 && (
        <Block title="Related activity"
          hint="Separate records linked to this one, each on its own date. They are not part of what this transaction posted.">
          <Grouped effects={result.related.slice(0, showRelated)} typeLabel={t.typeLabel} onOpenImpact={onOpenImpact} showDate />
          {result.related.length > showRelated && (
            <button type="button" className="w-full py-2 text-xs text-primary hover:underline"
              onClick={() => setShowRelated((n) => n + 25)}>
              Show more ({result.related.length - showRelated} more)
            </button>
          )}
        </Block>
      )}

      {/* ---- current position ------------------------------------------------- */}
      {result.positions.length > 0 && (
        <Block title={result.asOf ? `Position as of ${fmtDay(result.asOf)}` : "Current position"}
          hint="Balances and status now — not the change this transaction made.">
          <Grouped effects={result.positions} typeLabel={t.typeLabel} onOpenImpact={onOpenImpact} />
        </Block>
      )}

      {/* ---- diagnostics ------------------------------------------------------- */}
      {result.diagnostics.length > 0 && (
        <Block title="Checks">
          <ul className="divide-y divide-dashed">
            {result.diagnostics.map((d, i) => {
              const meta = VERIFICATION_LABELS[d.verification] ?? VERIFICATION_LABELS.unverifiable
              const ok = d.verification === "verified"
              return (
                <li key={i} className="flex items-start gap-2 py-2 text-xs">
                  {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600" /> : <AlertTriangle className="mt-0.5 h-4 w-4 text-amber-600" />}
                  <div>
                    <div className="font-medium">{meta.label}{d.label ? ` · ${d.label}` : ""}</div>
                    <div className="text-muted-foreground">{d.detail ?? meta.hint}</div>
                  </div>
                </li>
              )
            })}
          </ul>
        </Block>
      )}

      {/* ---- audit --------------------------------------------------------------- */}
      {result.audit.length > 0 && (
        <Block title="Sources & audit">
          <ul className="divide-y divide-dashed">
            {result.audit.map((a, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 py-1.5 text-xs">
                <span className="text-muted-foreground">{explainEffect(a, fmt, t.typeLabel).title}{a.sourceRef ? ` · ${a.sourceRef}` : ""}</span>
                <span className="text-right">
                  {a.actor ?? a.label ?? ""}{a.effectiveDate ? ` · ${fmtDay(a.effectiveDate)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      )}
    </div>
  )
}
