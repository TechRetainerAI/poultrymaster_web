"use client"

// Searchable + scrollable pickers for the company's currency and time zone
// (regional settings, migration 587). One design for both:
//
//   - The search box sits at the top of the open list and stays put while the
//     results scroll underneath it (CommandInput is outside CommandList).
//   - Typing filters; scrolling works with or without a search. Nothing is
//     picked until the user picks it (no auto-select of the first match).
//   - Arrow keys move, Enter picks, Escape closes (cmdk + Radix Popover), the
//     current value is ticked and announced as selected, and rows are tall
//     enough to tap on a phone.
//
// Filtering is done here, not by cmdk, so it can match countries, aliases and
// UTC offsets in any notation (lib/regional/*-catalog.ts), and so a currency
// shared by many countries shows once with its code.

import { useEffect, useMemo, useState } from "react"
import { Check, ChevronsUpDown, Globe, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { currencyMeta, searchCurrencies, selectableCurrencies, type CurrencyMeta } from "@/lib/regional/currency-catalog"
import { buildTimeZoneOptions, searchTimeZones, timeZoneLabel, type TimeZoneOptionView } from "@/lib/regional/timezone-catalog"
import { countryMeta, searchCountries, selectableCountries, type CountryMeta } from "@/lib/regional/country-catalog"

// ---------------------------------------------------------------------------
// Currency
// ---------------------------------------------------------------------------

export function CurrencyPicker({
  value, onChange, disabled, id, className,
}: {
  value: string
  onChange: (m: CurrencyMeta) => void
  disabled?: boolean
  id?: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const all = useMemo(() => selectableCurrencies(), [])
  const shown = useMemo(() => searchCurrencies(query, all), [query, all])
  const selected = currencyMeta(value)

  useEffect(() => { if (!open) setQuery("") }, [open])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id} type="button" variant="outline" role="combobox" aria-expanded={open} aria-haspopup="listbox"
          disabled={disabled}
          className={cn("h-auto min-h-10 w-full justify-between py-2 text-left font-normal", !selected && "text-slate-500", className)}
        >
          <span className="min-w-0 truncate">
            {selected ? (
              <>
                <span className="font-medium text-slate-900">{selected.name} ({selected.code})</span>
                {selected.symbol !== selected.code && <span className="text-slate-500"> — {selected.symbol}</span>}
                {selected.countryNames[0] && (
                  <span className="text-slate-500"> — {selected.countryNames.length > 1 ? `${selected.countryNames[0]} +${selected.countryNames.length - 1}` : selected.countryNames[0]}</span>
                )}
                {!selected.current && <span className="ml-1 text-amber-700">(retired code)</span>}
              </>
            ) : (value || "Pick a currency")}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(30rem,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false} label="Currencies">
          <CommandInput value={query} onValueChange={setQuery} placeholder="Search currency, code, symbol or country…" />
          <CommandList className="max-h-72 overflow-y-auto" aria-label="Currencies">
            <CommandEmpty>No currency matches “{query}”. Try a country, a code such as GHS, or a symbol.</CommandEmpty>
            <CommandGroup>
              {shown.map((c) => {
                const isSel = selected?.code === c.code
                return (
                  <CommandItem
                    key={c.code} value={c.code} aria-selected={isSel}
                    onSelect={() => { onChange(c); setOpen(false) }}
                    className={cn("min-h-11 items-start gap-2 py-2", isSel && "bg-emerald-50")}
                  >
                    <Check className={cn("mt-0.5 h-4 w-4 shrink-0 text-emerald-600", isSel ? "opacity-100" : "opacity-0")} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">
                        <span className="font-medium">{c.name}</span> <span className="text-slate-500">({c.code})</span>
                      </span>
                      {c.countryNames.length > 0 && (
                        <span className="block truncate text-xs text-slate-500">{c.countryNames.join(", ")}</span>
                      )}
                    </span>
                    {c.symbol !== c.code && <span className="shrink-0 pl-2 font-medium text-slate-600">{c.symbol}</span>}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
          <div className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-400">{shown.length} of {all.length} currencies</div>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

// ---------------------------------------------------------------------------
// Time zone
// ---------------------------------------------------------------------------

export function TimeZonePicker({
  value, zones, onChange, disabled, loading, id, className,
}: {
  value: string
  /** Zone ids from GET /CompanyTime/zones (the server validates against the same list). */
  zones: string[]
  onChange: (id: string) => void
  disabled?: boolean
  loading?: boolean
  id?: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  // Rebuilt on open so the offsets are the ones in force right now.
  const [stamp, setStamp] = useState(() => Date.now())
  useEffect(() => { if (open) setStamp(Date.now()); else setQuery("") }, [open])
  const options = useMemo(() => buildTimeZoneOptions(zones, value, new Date(stamp)), [zones, value, stamp])
  const shown = useMemo(() => searchTimeZones(options, query), [options, query])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id} type="button" variant="outline" role="combobox" aria-expanded={open} aria-haspopup="listbox"
          disabled={disabled || loading}
          className={cn("h-auto min-h-10 w-full justify-between py-2 text-left font-normal", !value && "text-slate-500", className)}
        >
          <span className="flex min-w-0 items-center gap-2">
            {loading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-slate-400" /> : <Globe className="h-4 w-4 shrink-0 text-slate-400" />}
            <span className="min-w-0">
              <span className="block truncate font-medium text-slate-900">{value ? timeZoneLabel(value) : "Pick a time zone"}</span>
              {value && <span className="block truncate text-xs text-slate-500">{value}</span>}
            </span>
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(32rem,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false} label="Time zones">
          <CommandInput value={query} onValueChange={setQuery} placeholder="Search country, city, Africa/Accra or UTC+05:30…" />
          <CommandList className="max-h-72 overflow-y-auto" aria-label="Time zones">
            <CommandEmpty>No time zone matches “{query}”. Try a country, a city or an offset such as UTC+01:00.</CommandEmpty>
            <CommandGroup>
              {shown.map((z: TimeZoneOptionView) => {
                const isSel = z.id === value
                return (
                  <CommandItem
                    key={z.id} value={z.id} aria-selected={isSel}
                    onSelect={() => { onChange(z.id); setOpen(false) }}
                    className={cn("min-h-11 items-start gap-2 py-2", isSel && "bg-emerald-50")}
                  >
                    <Check className={cn("mt-0.5 h-4 w-4 shrink-0 text-emerald-600", isSel ? "opacity-100" : "opacity-0")} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{z.label}</span>
                      <span className="block truncate text-xs text-slate-500">{z.id}{z.legacy ? ` (old name of ${z.canonical})` : ""}</span>
                    </span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
          <div className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-400">{shown.length} of {options.length} time zones · offsets as of now</div>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

// ---------------------------------------------------------------------------
// Country
// ---------------------------------------------------------------------------

export function CountryPicker({
  value, onChange, disabled, id, className,
}: {
  /** Stored value: a display name ("Ghana", preferred) or an alpha-2 code ("GH"). */
  value: string
  onChange: (m: CountryMeta) => void
  disabled?: boolean
  id?: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const all = useMemo(() => selectableCountries(), [])
  const shown = useMemo(() => searchCountries(query, all), [query, all])
  const selected = countryMeta(value)

  useEffect(() => { if (!open) setQuery("") }, [open])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id} type="button" variant="outline" role="combobox" aria-expanded={open} aria-haspopup="listbox"
          disabled={disabled}
          className={cn("h-auto min-h-10 w-full justify-between py-2 text-left font-normal", !selected && "text-slate-500", className)}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Globe className="h-4 w-4 shrink-0 text-slate-400" />
            <span className="min-w-0 truncate">
              {selected ? (
                <><span className="font-medium text-slate-900">{selected.name}</span> <span className="text-slate-500">({selected.code})</span></>
              ) : (value || "Select country")}
            </span>
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(28rem,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false} label="Countries">
          <CommandInput value={query} onValueChange={setQuery} placeholder="Search country or code (GH)…" />
          <CommandList className="max-h-72 overflow-y-auto" aria-label="Countries">
            <CommandEmpty>No country matches “{query}”.</CommandEmpty>
            <CommandGroup>
              {shown.map((c) => {
                const isSel = selected?.code === c.code
                return (
                  <CommandItem
                    key={c.code} value={c.code} aria-selected={isSel}
                    onSelect={() => { onChange(c); setOpen(false) }}
                    className={cn("min-h-11 items-center gap-2 py-2", isSel && "bg-emerald-50")}
                  >
                    <Check className={cn("h-4 w-4 shrink-0 text-emerald-600", isSel ? "opacity-100" : "opacity-0")} />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{c.name}</span> <span className="text-slate-500">({c.code})</span>
                    </span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
          <div className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-400">{shown.length} of {all.length} countries</div>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
