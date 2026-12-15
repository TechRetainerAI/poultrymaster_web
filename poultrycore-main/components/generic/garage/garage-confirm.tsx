"use client"

// Garage confirm card (user, 10 Dec): replaces the browser's plain confirm() box with a card in the
// garage's own look. Promise based, so a page writes  if (!(await ask({...}))) return  where it had
// if (!confirm(...)) return.
//
//   const [ask, confirmCard] = useGarageConfirm()
//   ...render {confirmCard} once in the component...

import { useCallback, useRef, useState, type ReactNode } from "react"
import { AlertTriangle, CheckCircle2, HelpCircle, Trash2, Wallet } from "lucide-react"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { cn } from "@/lib/utils"

export type ConfirmTone = "question" | "success" | "money" | "danger"

export type ConfirmOptions = {
  title: string
  message?: ReactNode
  /** Short facts shown as a tidy list (label, value), e.g. the bill total and the deposit. */
  facts?: { label: string; value: ReactNode }[]
  /** One line in amber under the facts: what cannot be undone. */
  warning?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  tone?: ConfirmTone
}

const TONES: Record<ConfirmTone, { icon: typeof HelpCircle; ring: string; button: string }> = {
  question: { icon: HelpCircle,   ring: "bg-teal-50 text-teal-700 ring-teal-100",       button: "bg-teal-600 hover:bg-teal-700" },
  success:  { icon: CheckCircle2, ring: "bg-emerald-50 text-emerald-700 ring-emerald-100", button: "bg-emerald-600 hover:bg-emerald-700" },
  money:    { icon: Wallet,       ring: "bg-teal-50 text-teal-700 ring-teal-100",       button: "bg-teal-600 hover:bg-teal-700" },
  danger:   { icon: Trash2,       ring: "bg-rose-50 text-rose-700 ring-rose-100",       button: "bg-rose-600 hover:bg-rose-700" },
}

export function useGarageConfirm(): [(o: ConfirmOptions) => Promise<boolean>, ReactNode] {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const ask = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => {
    resolver.current?.(false)
    resolver.current = resolve
    setOpts(o)
  }), [])

  const close = (ok: boolean) => {
    resolver.current?.(ok)
    resolver.current = null
    setOpts(null)
  }

  const tone = TONES[opts?.tone ?? "question"]
  const Icon = tone.icon
  const card = (
    <AlertDialog open={!!opts} onOpenChange={(o) => { if (!o) close(false) }}>
      <AlertDialogContent data-testid="garage-confirm" className="sm:max-w-md rounded-2xl border-slate-200 p-0 overflow-hidden gap-0">
        {opts && (
          <>
            <div className="h-1.5 w-full bg-gradient-to-r from-teal-500 via-teal-400 to-emerald-400" />
            <div className="p-5 space-y-4">
              <AlertDialogHeader className="flex-row items-start gap-3 space-y-0 text-left">
                <span className={cn("mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full ring-4", tone.ring)}>
                  <Icon className="h-5 w-5" />
                </span>
                <div className="space-y-1 min-w-0">
                  <AlertDialogTitle className="text-base font-semibold text-slate-900">{opts.title}</AlertDialogTitle>
                  {opts.message
                    ? <AlertDialogDescription className="text-sm text-slate-600">{opts.message}</AlertDialogDescription>
                    : <AlertDialogDescription className="sr-only">{opts.title}</AlertDialogDescription>}
                </div>
              </AlertDialogHeader>
              {opts.facts && opts.facts.length > 0 && (
                <dl className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-sm divide-y divide-slate-100">
                  {opts.facts.map((f) => (
                    <div key={f.label} className="flex items-center justify-between gap-3 py-1.5">
                      <dt className="text-slate-500">{f.label}</dt><dd className="font-medium text-slate-900 text-right">{f.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {opts.warning && (
                <div className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <AlertTriangle className="h-4 w-4 shrink-0" /><span>{opts.warning}</span>
                </div>
              )}
            </div>
            <AlertDialogFooter className="gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3 sm:gap-2">
              <AlertDialogCancel id="confirm-no" className="rounded-lg border border-slate-200 bg-white text-slate-700 shadow-none hover:bg-slate-100 hover:text-slate-900" onClick={() => close(false)}>{opts.cancelLabel ?? "Not now"}</AlertDialogCancel>
              <AlertDialogAction id="confirm-yes" className={cn("rounded-lg text-white", tone.button)} onClick={() => close(true)}>
                {opts.confirmLabel ?? "Yes"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
  return [ask, card]
}
