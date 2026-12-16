"use client"

// Pinned and recently opened Generic reports, per company, in this browser.
// Kept in localStorage: a pin is a personal shortcut, not company data.

import { useCallback, useEffect, useState } from "react"
import { useAuthStore } from "@/lib/store/auth-store"

const CHANGED = "generic-report-pins:changed"
const MAX_RECENT = 6

const pinKey = (farmId: string | null) => `generic-report-pins:${farmId ?? "none"}`
const recentKey = (farmId: string | null) => `generic-report-recent:${farmId ?? "none"}`

export interface RecentReport { id: string; at: number }

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null")
    return v ?? fallback
  } catch { return fallback }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    window.dispatchEvent(new Event(CHANGED))
  } catch { /* storage full or blocked: pins are a nicety */ }
}

/** Note that a report was opened (called by the report frame). */
export function rememberReportOpened(farmId: string | null, id: string) {
  if (typeof window === "undefined") return
  const list = read<RecentReport[]>(recentKey(farmId), []).filter((r) => r.id !== id)
  write(recentKey(farmId), [{ id, at: Date.now() }, ...list].slice(0, MAX_RECENT))
}

export function useReportPins() {
  const farmId = useAuthStore((s) => s.activeFarmId)
  const [pins, setPins] = useState<string[]>([])
  const [recent, setRecent] = useState<RecentReport[]>([])

  useEffect(() => {
    const load = () => {
      setPins(read<string[]>(pinKey(farmId), []))
      setRecent(read<RecentReport[]>(recentKey(farmId), []))
    }
    load()
    window.addEventListener(CHANGED, load)
    window.addEventListener("storage", load)
    return () => { window.removeEventListener(CHANGED, load); window.removeEventListener("storage", load) }
  }, [farmId])

  const isPinned = useCallback((id: string) => pins.includes(id), [pins])
  const togglePin = useCallback((id: string) => {
    const now = read<string[]>(pinKey(farmId), [])
    write(pinKey(farmId), now.includes(id) ? now.filter((p) => p !== id) : [...now, id])
  }, [farmId])

  return { pins, recent, isPinned, togglePin }
}
