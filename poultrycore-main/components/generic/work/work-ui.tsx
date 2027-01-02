"use client"

// The look of Employee Management: one panel, one chip, one switch row, one choice row. My day, the Attendance cards,
// the settings and the task window all use these, so they stay one family.

import { type ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

/** The main button of a screen. */
export const GO = "bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 active:scale-[0.98] transition"
export const APPEAR = "animate-in fade-in slide-in-from-bottom-2 duration-300 motion-reduce:animate-none"

const TONES = {
  emerald: "bg-emerald-50 text-emerald-700", amber: "bg-amber-100 text-amber-800", rose: "bg-rose-50 text-rose-700",
  sky: "bg-sky-50 text-sky-700", violet: "bg-violet-50 text-violet-700", teal: "bg-teal-50 text-teal-700", slate: "bg-slate-100 text-slate-600",
} as const
export type Tone = keyof typeof TONES

export function Panel({ icon: Icon, tone = "emerald", title, hint, actions, children, className, id }: {
  icon?: LucideIcon; tone?: Tone; title?: ReactNode; hint?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string; id?: string
}) {
  return (
    <section id={id} className={cn("rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center gap-3">
          {Icon && <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", TONES[tone])}><Icon className="h-5 w-5" aria-hidden /></span>}
          <div className="min-w-0 flex-1 basis-40">
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {hint && <p className="text-sm text-slate-500">{hint}</p>}
          </div>
          {actions}
        </div>
      )}
      {children && <div className={cn("space-y-4", (title || actions) && "mt-4")}>{children}</div>}
    </section>
  )
}

export const Chip = ({ tone = "slate", children, className, title, id }: { tone?: Tone; children: ReactNode; className?: string; title?: string; id?: string }) =>
  <span id={id} title={title} className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium", TONES[tone], className)}>{children}</span>

/** A dot that breathes: somebody is working. */
export const LiveDot = ({ className }: { className?: string }) => (
  <span className={cn("relative inline-flex h-2.5 w-2.5 shrink-0", className)} aria-hidden>
    <span className="absolute inset-0 animate-ping rounded-full bg-current opacity-60 motion-reduce:animate-none" /><span className="relative h-2.5 w-2.5 rounded-full bg-current" />
  </span>
)

// Face and bar are the same colour, so a card on the board is recognised before its name is read.
const PEOPLE = [
  ["bg-emerald-100 text-emerald-800", "bg-emerald-500"], ["bg-sky-100 text-sky-800", "bg-sky-500"], ["bg-violet-100 text-violet-800", "bg-violet-500"], ["bg-amber-100 text-amber-900", "bg-amber-500"], ["bg-rose-100 text-rose-800", "bg-rose-500"],
  ["bg-teal-100 text-teal-800", "bg-teal-500"], ["bg-indigo-100 text-indigo-800", "bg-indigo-500"], ["bg-orange-100 text-orange-900", "bg-orange-500"], ["bg-fuchsia-100 text-fuchsia-800", "bg-fuchsia-500"], ["bg-cyan-100 text-cyan-900", "bg-cyan-600"], ["bg-lime-100 text-lime-900", "bg-lime-600"],
]
const lookOf = (name: string) => PEOPLE[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7) % PEOPLE.length]
export const barOf = (name: string) => lookOf(name)[1]
/** Initials in a colour that stays the same for the same name. */
export function Face({ name, live = false, className }: { name: string; live?: boolean; className?: string }) {
  const parts = name.trim().split(/\s+/), text = ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase()
  return (
    <span className={cn("relative grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold", lookOf(name)[0], className)} aria-hidden>
      {text}{live && <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500" />}
    </span>
  )
}

/** The faces of who works on a task, on top of each other. */
export function Faces({ names, max = 4, className }: { names: string[]; max?: number; className?: string }) {
  return (
    <span className="flex shrink-0 items-center">{names.slice(0, max).map((n, i) => <span key={`${n}-${i}`} title={n} className={cn("rounded-full ring-2 ring-white", i > 0 && "-ml-1")}><Face name={n} className={cn("h-7 w-7 text-[10px]", className)} /></span>)}
      {names.length > max && <span className="ml-1 text-xs font-medium text-slate-600">+{names.length - max}</span>}</span>
  )
}

/** Wide windows for wide screens: what you write on the left, the short choices on the right. */
export const WIDE = "w-[96vw] rounded-2xl sm:max-w-6xl"

/** A question above its box, in the wide windows. */
export const Label = ({ text, extra, children }: { text: string; extra?: string; children: ReactNode }) => <label className="block space-y-1.5"><span className="block text-sm font-medium text-slate-800">{text}{extra && <span className="font-normal text-slate-500"> {extra}</span>}</span>{children}</label>

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center">
      <Icon className="mb-1 h-7 w-7 text-slate-400" aria-hidden /><p className="text-sm font-medium text-slate-700">{title}</p>
      {children && <div className="max-w-sm text-sm text-slate-500">{children}</div>}
    </div>
  )
}

/** Two to four choices in one row. */
export function Choice<K extends string>({ value, options, onChange, label, disabled, idFor }: {
  value: K; options: readonly (readonly [K, string])[]; onChange: (k: K) => void; label: string; disabled?: boolean; idFor?: (k: K) => string
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full rounded-xl bg-slate-100 p-1">
      {options.map(([k, text]) => (
        <button key={k} id={idFor?.(k)} type="button" role="radio" aria-checked={value === k} disabled={disabled} onClick={() => onChange(k)}
          className={cn("min-h-9 rounded-lg px-3.5 text-sm font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-60", value === k ? "bg-white text-emerald-700 shadow-sm" : "text-slate-600 hover:text-slate-900")}>{text}</button>
      ))}
    </div>
  )
}

export function SwitchRow({ id, icon: Icon, label, hint, checked, disabled, onChange }: {
  id: string; icon?: LucideIcon; label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void
}) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center gap-3">
      {Icon && <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg transition", checked ? TONES.emerald : TONES.slate)}><Icon className="h-4 w-4" aria-hidden /></span>}
      <span className="min-w-0 flex-1 text-sm font-medium text-slate-900">{label}{hint && <span className="block text-xs font-normal text-slate-500">{hint}</span>}</span>
      <Switch id={id} className="data-[state=checked]:bg-emerald-600" checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  )
}

export const Bones = ({ rows = 3 }: { rows?: number }) => (
  <div role="status" aria-label="Loading" className="space-y-3">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-slate-100 motion-reduce:animate-none" />)}</div>
)
