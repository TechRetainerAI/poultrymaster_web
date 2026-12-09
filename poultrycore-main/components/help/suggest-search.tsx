"use client"

import { useState, type ReactNode } from "react"
import { Search, X } from "lucide-react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { Highlighted } from "./help-entry-card"

export interface Suggestion {
  /** Unique across the list. */
  key: string
  /** Rows of one group sit together under its heading. */
  group: string
  title: string
  /** Words to highlight in the title. */
  matched: string[]
  /** One short line under the title. */
  sub?: string
  /** The tile on the left. */
  icon: ReactNode
}

/**
 * A search box that suggests while typing: a list under the box, grouped,
 * with ↑ ↓ to move, Enter to pick the highlighted row, Esc or a click away to
 * close. Picking calls `onPick`; Enter with no row highlighted calls
 * `onSubmit` (e.g. to show every result) -- it never opens anything by itself.
 *
 * The list is absolutely positioned: give the box's container room (no
 * overflow-hidden) and a stacking level above what follows it.
 */
export function SuggestSearch({
  query, onQueryChange, suggestions, onPick, onSubmit, placeholder, label, emptyText = "No matches. Try other words.", size = "md",
}: {
  query: string
  onQueryChange: (q: string) => void
  suggestions: Suggestion[]
  onPick: (s: Suggestion) => void
  onSubmit?: () => void
  placeholder: string
  label: string
  emptyText?: string
  size?: "md" | "lg"
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const searching = query.trim().length > 0
  const listId = `suggest-${label.replace(/\W+/g, "-").toLowerCase()}`

  const pick = (s: Suggestion) => { setOpen(false); setActive(-1); onPick(s) }

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const n = suggestions.length
    if (e.key === "ArrowDown" && n) { e.preventDefault(); setOpen(true); setActive((i) => (i + 1) % n) }
    else if (e.key === "ArrowUp" && n) { e.preventDefault(); setOpen(true); setActive((i) => (i <= 0 ? n - 1 : i - 1)) }
    else if (e.key === "Escape") {
      if (open) { setOpen(false); setActive(-1) } else onQueryChange("")
    } else if (e.key === "Enter") {
      e.preventDefault()
      const s = open ? suggestions[active] : undefined
      if (s) pick(s)
      else { setOpen(false); onSubmit?.() }
    }
  }

  return (
    <div
      className="relative"
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setOpen(false); setActive(-1) } }}
    >
      <Search className={cn("pointer-events-none absolute top-1/2 -translate-y-1/2 text-slate-400", size === "lg" ? "left-4 h-5 w-5" : "left-3.5 h-4 w-4")} />
      <Input
        type="search"
        value={query}
        onChange={(e) => { onQueryChange(e.target.value); setOpen(true); setActive(-1) }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
        placeholder={placeholder}
        aria-label={label}
        role="combobox"
        aria-expanded={open && searching}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        className={cn(
          "rounded-xl bg-white pr-10 shadow-sm [&::-webkit-search-cancel-button]:hidden",
          size === "lg" ? "h-14 pl-12 text-base" : "h-12 pl-10 text-sm",
        )}
      />
      {searching && (
        <button
          type="button"
          onClick={() => { onQueryChange(""); setActive(-1) }}
          aria-label="Clear the search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      )}

      {open && searching && (
        <div
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 top-full z-50 mt-2 max-h-[26rem] overflow-y-auto rounded-xl border border-slate-200 bg-white py-2 text-left shadow-xl"
        >
          {suggestions.length === 0 ? (
            <p className="px-4 py-3 text-sm text-slate-500">{emptyText}</p>
          ) : (
            suggestions.map((s, i) => (
              <div key={s.key}>
                {(i === 0 || suggestions[i - 1].group !== s.group) && (
                  <div className="px-4 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{s.group}</div>
                )}
                <button
                  id={`${listId}-${i}`}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(s)}
                  className={cn("flex w-full items-center gap-3 px-4 py-2 text-left", i === active ? "bg-indigo-50" : "hover:bg-slate-50")}
                >
                  {s.icon}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-slate-900"><Highlighted text={s.title} matched={s.matched} /></span>
                    {s.sub && <span className="block truncate text-[11px] text-slate-500">{s.sub}</span>}
                  </span>
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}

/** The small square tile a suggestion row starts with. */
export function SuggestTile({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border", className)}>{children}</span>
  )
}
