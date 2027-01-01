"use client"

// Asks before a payment is saved on a day other than today, so a mistyped date
// can be corrected instead of reversed later.
//
//   const [confirmPayDate, payDateCard] = usePayDateConfirm()
//   if (!(await confirmPayDate(date))) return     // true straight away for today
//   ...render {payDateCard} once, inside the dialog...

import { useCallback, useRef, useState, type ReactNode } from "react"
import { CalendarClock } from "lucide-react"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { payDateOff, type PayDateOff } from "@/lib/utils/pay-date-check"

const show = (iso: string) =>
  fmtBusinessDate(iso.slice(0, 10), { weekday: "short", day: "numeric", month: "short", year: "numeric" })

export function usePayDateConfirm(): [(payDate: string | null | undefined) => Promise<boolean>, ReactNode] {
  const [asked, setAsked] = useState<{ off: PayDateOff; date: string; today: string } | null>(null)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const confirm = useCallback((payDate: string | null | undefined) => {
    const today = companyToday()
    const off = payDateOff(payDate, today)
    if (!off) return Promise.resolve(true)
    return new Promise<boolean>((resolve) => {
      resolver.current?.(false)
      resolver.current = resolve
      setAsked({ off, date: payDate!, today })
    })
  }, [])

  const close = (ok: boolean) => {
    resolver.current?.(ok)
    resolver.current = null
    setAsked(null)
  }

  const card = (
    <AlertDialog open={!!asked} onOpenChange={(o) => { if (!o) close(false) }}>
      <AlertDialogContent className="sm:max-w-md" data-testid="pay-date-confirm">
        {asked && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2">
                <CalendarClock className="h-5 w-5 shrink-0 text-amber-600" />
                {asked.off.when === "future" ? "This payment date is in the future" : "This payment date is in the past"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                You picked <b className="text-slate-900">{show(asked.date)}</b> ({asked.off.label}).
                Today is <b className="text-slate-900">{show(asked.today)}</b>. Is the payment date correct?
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => close(false)}>No, change the date</AlertDialogCancel>
              <AlertDialogAction onClick={() => close(true)}>Yes, the date is correct</AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
  return [confirm, card]
}
