"use client"

import { cn } from "@/lib/utils"

const TONES = {
  ok: "border-emerald-200 bg-emerald-50 text-emerald-800",
  warn: "border-amber-200 bg-amber-50 text-amber-800",
  bad: "border-rose-200 bg-rose-50 text-rose-800",
  info: "border-sky-200 bg-sky-50 text-sky-800",
  muted: "border-slate-200 bg-slate-50 text-slate-600",
} as const

export type Tone = keyof typeof TONES

export function Pill({ tone, children, className }: { tone: Tone; children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium", TONES[tone], className)}>{children}</span>
}

export function Empty({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <div className="font-medium text-slate-800">{title}</div>
      {body && <p className="max-w-md text-sm text-slate-500">{body}</p>}
      {action}
    </div>
  )
}

export function Panel({ title, right, children, className }: { title: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-xl border border-slate-200 bg-white shadow-sm", className)}>
      <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
        <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
        {right}
      </header>
      {children}
    </section>
  )
}

export const fmtQ = (n: number | null | undefined) =>
  n == null ? "–" : (Math.round(n * 10000) / 10000).toLocaleString(undefined, { maximumFractionDigits: 4 })

export const th = "px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500"
export const td = "px-3 py-2 align-top"
