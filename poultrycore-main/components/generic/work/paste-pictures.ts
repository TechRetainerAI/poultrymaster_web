"use client"

// Paste a screenshot (Ctrl+V). Mark the place that takes it with data-paste and give its ref here.
// `main`: also takes a paste made anywhere else on the page, as long as no other dialog is open on top.

import { useEffect, useRef, useState, type RefObject } from "react"
import { useToast } from "@/hooks/use-toast"
import { getUserContext } from "@/lib/api/config"
import { uploadExpenseReceipt } from "@/lib/api/receipt-upload"

export function usePastedPictures(zone: RefObject<HTMLElement | null>, enabled: boolean, onAdded: (paths: string[]) => void, main = false): boolean {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const latest = useRef(onAdded)
  useEffect(() => { latest.current = onAdded })
  useEffect(() => {
    if (!enabled) return
    const paste = async (e: ClipboardEvent) => {
      const here = zone.current, farmId = getUserContext().farmId
      const pictures = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"))
      if (!here || !farmId || pictures.length === 0) return
      const place = (e.target as Element | null)?.closest?.("[data-paste]") ?? null
      if (place ? place !== here : !main) return
      const top = Array.from(document.querySelectorAll("[role=dialog]")).at(-1)
      if (top && !top.contains(here)) return
      e.preventDefault()
      setBusy(true)
      const done: string[] = []
      for (const f of pictures.slice(0, 10)) {
        const r = await uploadExpenseReceipt(f, farmId)
        if (r.success && r.path) done.push(r.path)
        else toast({ title: "The picture was not added", description: r.message, variant: "destructive" })
      }
      setBusy(false)
      if (done.length) latest.current(done)
    }
    document.addEventListener("paste", paste)
    return () => document.removeEventListener("paste", paste)
  }, [enabled, main, toast, zone])
  return busy
}
