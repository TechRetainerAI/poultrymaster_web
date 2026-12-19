"use client"

import { useState } from "react"
import { Check, ChevronsUpDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { findBusinessType, groupedBusinessTypes } from "@/lib/companies/business-types"
import { cn } from "@/lib/utils"

// ---------------------------------------------------------------------------
// The one "business type" picker for every "Create new company" dialog
// (Business Office page, Business Office companies panel, /companies).
// The open list matches the sign-up page's picker (app/register/page.tsx):
// dark slate list, orange group headings, orange tick.
//
// `modal` matters: the picker sits inside a Dialog, whose scroll lock swallowed
// mouse-wheel events on the (portalled) list. A modal popover takes over the
// scroll lock, so the wheel scrolls the list.
// ---------------------------------------------------------------------------
const groups = groupedBusinessTypes()

// tone="dark": the trigger matches the dark list too (the dark Create new company card).
export function BusinessTypeSelector({ value, onSelect, tone = "light" }: { value: string; onSelect: (id: string) => void; tone?: "light" | "dark" }) {
  const [open, setOpen] = useState(false)
  const selected = findBusinessType(value)

  return (
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className={cn("w-full justify-between font-normal h-auto min-h-9 py-1.5",
          tone === "dark" && "min-h-10 border-slate-600 bg-slate-800/80 text-white hover:bg-slate-800 hover:text-white hover:border-slate-500 focus-visible:border-orange-400 focus-visible:ring-orange-500/30 data-[state=open]:border-orange-400")}>
          <span className={`truncate text-left ${selected ? "" : tone === "dark" ? "text-slate-500" : "text-muted-foreground"}`}>
            {selected?.label ?? "Select or search your business type..."}
          </span>
          <ChevronsUpDown className={cn("ml-2 h-4 w-4 shrink-0", tone === "dark" ? "text-orange-400" : "opacity-50")} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0 w-[var(--radix-popover-trigger-width)] bg-slate-800 border-slate-600"
        align="start"
        sideOffset={4}
      >
        <Command
          className="bg-slate-800"
          filter={(value, search) => {
            const t = findBusinessType(value)
            if (!t) return 0
            const s = search.toLowerCase()
            if (t.label.toLowerCase().includes(s)) return 1
            if (t.description.toLowerCase().includes(s)) return 0.5
            if (t.searchAliases?.some((a) => a.toLowerCase().includes(s))) return 0.5
            return 0
          }}
        >
          <CommandInput
            placeholder="Search for your business type..."
            className="text-white placeholder:text-slate-400 border-slate-600"
          />
          <CommandList className="max-h-[280px] overscroll-contain">
            <CommandEmpty className="py-6 px-3 text-center text-sm text-slate-400">
              No matching business type found. Try another search or choose General Business.
            </CommandEmpty>
            {groups.map((g) => (
              <CommandGroup
                key={g.id}
                heading={g.label}
                className="[&_[cmdk-group-heading]]:text-orange-400/80 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:font-semibold"
              >
                {g.items.map((t) => (
                  <CommandItem
                    key={t.id}
                    value={t.id}
                    onSelect={(v) => { onSelect(v); setOpen(false) }}
                    className="items-start text-slate-200 data-[selected=true]:bg-slate-700 data-[selected=true]:text-white aria-selected:bg-slate-700"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium text-sm">{t.label}</span>
                      <span className="text-xs text-slate-400">{t.description}</span>
                    </span>
                    {value === t.id && <Check className="ml-auto h-4 w-4 shrink-0 text-orange-400" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
