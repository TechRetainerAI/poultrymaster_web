"use client"

// A "filter by who" dropdown built from the names already on a page's records:
// the lender on Loans, the owner / partner on Owner Money. The choices come
// from the rows themselves, so a name shows up as soon as one record uses it,
// and names that differ only in case or spacing count as one.

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

const ALL = "__all__"
const NONE = "__none__"

const keyOf = (name: string | null | undefined) => (name ?? "").trim().replace(/\s+/g, " ").toLowerCase()

export interface NameFilter<T> {
  /** True while a name is picked. */
  active: boolean
  /** The dropdown, label included. */
  control: ReactNode
  /** The rows that match the picked name (all rows when none is picked). */
  apply: (rows: T[]) => T[]
  clear: () => void
}

export function useNameFilter<T>(
  rows: T[],
  getName: (row: T) => string | null | undefined,
  opts: { label: string; allLabel: string; noneLabel?: string; className?: string },
): NameFilter<T> {
  const [value, setValue] = useState<string>(ALL)

  const { options, hasBlank } = useMemo(() => {
    const seen = new Map<string, string>()
    let blank = false
    for (const r of rows) {
      const raw = getName(r)
      const k = keyOf(raw)
      if (!k) { blank = true; continue }
      if (!seen.has(k)) seen.set(k, (raw ?? "").trim().replace(/\s+/g, " "))
    }
    const list = Array.from(seen, ([key, label]) => ({ key, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
    return { options: list, hasBlank: blank }
    // getName is an inline arrow on every page; the rows are what change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows])

  // A picked name that no longer exists (deleted, renamed) falls back to All.
  const current = value === ALL || (value === NONE && hasBlank) || options.some((o) => o.key === value) ? value : ALL

  // Stable per picked name, so a page can list `apply` in its useMemo deps.
  // getName is an inline arrow on every page, so it is read through a ref.
  const getNameRef = useRef(getName)
  getNameRef.current = getName
  const apply = useCallback((list: T[]) => {
    if (current === ALL) return list
    const get = getNameRef.current
    if (current === NONE) return list.filter((r) => !keyOf(get(r)))
    return list.filter((r) => keyOf(get(r)) === current)
  }, [current])

  const control = (
    <div className={opts.className ?? "w-full sm:w-[200px]"}>
      <Label className="text-xs text-slate-500">{opts.label}</Label>
      <Select value={current} onValueChange={setValue}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{opts.allLabel}</SelectItem>
          {options.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}
          {hasBlank && <SelectItem value={NONE}>{opts.noneLabel ?? "Not recorded"}</SelectItem>}
        </SelectContent>
      </Select>
    </div>
  )

  return { active: current !== ALL, control, apply, clear: () => setValue(ALL) }
}
