// "Save and complete the details" leaves a half-filled form for another page in the same tab. What was typed is
// kept here, and "Back to your ticket" (components/generic/back-to-form.tsx) brings the form back as it was.
// Kept in memory, with a copy in sessionStorage so a refresh does not lose it. Only this browser tab has it.

import { useEffect, useRef, useSyncExternalStore } from "react"

export interface KeptForm { farm: string; path: string; label: string; parts: Record<string, unknown> }
const WAITING = "kept-forms", BACK = "kept-form-back"

/** The forms on the page now, in the order they were opened: how to read what each one holds. */
const open = new Map<string, () => unknown>()
let waiting: KeptForm[] | null = null
let back: KeptForm | null | undefined
const listeners = new Set<() => void>()
const NONE: KeptForm[] = []

const farm = () => { try { return localStorage.getItem("farmId") ?? "" } catch { return "" } }
const read = <T,>(key: string): T | null => { try { return JSON.parse(sessionStorage.getItem(key) ?? "null") } catch { return null } }
/** False when the browser has no room, which happens with many pictures. */
const write = (key: string, value: unknown): boolean => {
  try { if (value == null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, JSON.stringify(value)); return true }
  catch { try { sessionStorage.removeItem(key) } catch { /* nothing to clear */ } return false }
}
const all = () => (waiting ??= read<KeptForm[]>(WAITING) ?? [])
const setAll = (list: KeptForm[]) => { waiting = list; const kept = write(WAITING, list.length ? list : null); listeners.forEach((l) => l()); return kept }
const here = () => window.location.pathname + window.location.search

/** Names that start with "page:" only say which form was open; the others are what a person would call the form. */
export const formLabel = (names: string[]) => names.filter((n) => !n.startsWith("page:")).at(-1) ?? "form"

/** Going to the page we are already on does not rebuild it, so that needs a real load. */
const goTo = (href: string, push: (href: string) => void) => {
  if (href.split("?")[0] === window.location.pathname) window.location.assign(href)
  else push(href)
}

/** Keeps the open forms and goes to `href`. False, and stays here, when the forms could not be kept. */
export function leaveFor(href: string, push: (href: string) => void): boolean {
  const names = [...open.keys()], samePage = href.split("?")[0] === window.location.pathname
  if (names.length > 0) {
    const before = all()
    const kept = setAll([...before, { farm: farm(), path: here(), label: formLabel(names), parts: Object.fromEntries([...open].map(([n, get]) => [n, get()])) }])
    // A real load forgets the memory, so then the copy must have worked.
    if (!kept && samePage) { setAll(before); return false }
  }
  goTo(href, push)
  return true
}

/** Back to the form that was left last. */
export function returnToForm(push: (href: string) => void) {
  const mine = all().filter((k) => k.farm === farm()), last = mine.at(-1)
  if (!last) return
  back = last
  write(BACK, last)
  setAll(all().filter((k) => k !== last))
  goTo(last.path, push)
}
export const forgetForm = () => { const last = all().filter((k) => k.farm === farm()).at(-1); setAll(all().filter((k) => k !== last)) }

/** One part of the form being returned to. It is given out once, and only on the page it was typed on. */
export function takeBack(name: string): { value: unknown } | null {
  if (back === undefined) back = read<KeptForm>(BACK)
  if (!back || back.farm !== farm() || back.path !== here() || !(name in back.parts)) return null
  const value = back.parts[name], { [name]: _, ...parts } = back.parts
  back = Object.keys(parts).length ? { ...back, parts } : null
  write(BACK, back)
  return { value }
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
/** The form to go back to in this company, or null. */
export function useWaitingForm(): KeptForm | null {
  return useSyncExternalStore(subscribe, all, () => NONE).filter((k) => k.farm === farm()).at(-1) ?? null
}

/** For a form that fills itself when it opens. Call it after that effect, so what was typed wins. */
export function useKeptForm<T>(name: string, isOpen: boolean, value: T, restore: (value: T) => void) {
  const now = useRef(value), got = useRef<{ value: unknown } | null>(null)
  useEffect(() => { now.current = value })
  useEffect(() => {
    if (!isOpen) { got.current = null; return }
    // Remembered, because React runs effects twice in development and the form then fills itself twice.
    got.current = takeBack(name) ?? got.current
    if (got.current) restore(got.current.value as T)
    open.set(name, () => now.current)
    return () => { open.delete(name) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, name])
}

/** For state on a page: which form is open (name it "page:…"), or a small form that is null while closed. */
export function useKeptState<T>(name: string, value: T, set: (value: T) => void) {
  const now = useRef(value)
  useEffect(() => { now.current = value })
  useEffect(() => {
    const got = takeBack(name)
    if (got) set(got.value as T)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name])
  const has = !!value
  useEffect(() => {
    if (!has) return
    open.set(name, () => now.current)
    return () => { open.delete(name) }
  }, [has, name])
}
