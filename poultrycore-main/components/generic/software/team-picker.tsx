"use client"

// Choosing the employees who work on a software: pick them in a dropdown, they form a list, and one of
// them is the team lead. Used by the form of a software and by the Team card on its page.

import { useState } from "react"
import { Check, ChevronsUpDown, Crown, UserPlus, Users, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { AddButton } from "@/components/generic/software/quick-add"
import type { SoftwareLookups, SoftwareProduct } from "@/lib/api/generic-software"
import { initials, toggleMember, type TeamChoice } from "@/lib/generic/software-team"
import { cn } from "@/lib/utils"

const Initials = ({ name, lead }: { name: string; lead?: boolean }) => (
  <span aria-hidden className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold", lead ? "bg-violet-600 text-white" : "bg-violet-100 text-violet-800")}>{initials(name)}</span>
)

export function TeamPicker({ value, onChange, staff, team = [] }: {
  value: TeamChoice
  /** Takes the change, not the result: a new employee is added while the form may have moved on. */
  onChange: (change: (t: TeamChoice) => TeamChoice) => void
  staff: SoftwareLookups["staff"] | undefined
  /** The team as saved: somebody no longer active is not in the staff list, but still has a name here. */
  team?: SoftwareProduct["team"]
}) {
  const [open, setOpen] = useState(false)
  const nameOf = (id: number) => staff?.find((s) => s.staffId === id)?.name ?? team.find((t) => t.staffId === id)?.name ?? "New employee"
  const toggle = (id: number) => onChange((t) => toggleMember(t, id))
  const none = value.ids.length === 0
  return (
    <div className="min-w-0 space-y-3">
      {/* modal: inside a dialog the list does not scroll with the wheel otherwise. */}
      <Popover modal open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" id="team-pick" variant="outline" role="combobox" aria-expanded={open} aria-label="Choose employees" className="h-10 w-full justify-between bg-white font-normal">
            <span className="flex min-w-0 items-center gap-2 text-slate-700"><UserPlus className="h-4 w-4 text-violet-600" /><span className="truncate">{none ? "Choose employees" : "Add another employee"}</span></span>
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
          <Command>
            <CommandInput placeholder="Search by name" />
            <CommandList className="max-h-60 overscroll-contain">
              <CommandEmpty className="px-3 py-6 text-center text-sm text-slate-500">{staff?.length === 0 ? "You have no employees yet." : "Nobody with that name."}</CommandEmpty>
              <CommandGroup>
                {staff?.map((s) => { const on = value.ids.includes(s.staffId); return (
                  <CommandItem key={s.staffId} data-staff={s.staffId} value={`${s.name} ${s.staffId}`} onSelect={() => toggle(s.staffId)} className="min-h-11 gap-2.5">
                    <Initials name={s.name} /><span className="min-w-0 flex-1 break-words">{s.name}</span>
                    {on && <Check className="h-4 w-4 text-violet-600" aria-label="In the team" />}
                  </CommandItem>) })}
              </CommandGroup>
            </CommandList>
            <div className="border-t p-2"><Button type="button" id="team-done" size="sm" variant="ghost" className="w-full text-violet-700" onClick={() => setOpen(false)}>Done{none ? "" : `, ${value.ids.length} chosen`}</Button></div>
          </Command>
        </PopoverContent>
      </Popover>
      {none ? (
        <div className="flex flex-col items-center gap-1 rounded-lg border border-dashed border-violet-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
          <Users className="h-6 w-6 text-violet-300" /><p>Nobody chosen yet. Choose everyone who works on this software.</p>
        </div>
      ) : (
        <ul id="team-chosen" aria-label="The team" className="max-h-[26rem] divide-y overflow-y-auto rounded-lg border bg-white text-sm">
          {value.ids.map((id) => { const lead = value.lead === id, name = nameOf(id); return (
            <li key={id} className={cn("flex min-h-12 items-center gap-2.5 px-3 py-2", lead && "bg-violet-50")}>
              <Initials name={name} lead={lead} />
              <span className="min-w-0 flex-1 break-words font-medium text-slate-900">{name}</span>
              <button type="button" id={`lead-${id}`} aria-pressed={lead} aria-label={lead ? `${name} is the team lead` : `Make ${name} the team lead`} onClick={() => onChange((t) => ({ ...t, lead: id }))}
                className={cn("inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition", lead ? "border-violet-600 bg-violet-600 text-white" : "bg-white text-slate-600 hover:border-violet-300 hover:text-violet-700")}>
                <Crown className="h-3.5 w-3.5" /> {lead ? "Team lead" : "Make lead"}
              </button>
              <button type="button" id={`out-${id}`} aria-label={`Take ${name} out of the team`} onClick={() => toggle(id)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"><X className="h-4 w-4" /></button>
            </li>) })}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">{none ? "" : value.ids.length === 1 ? "1 person in the team" : `${value.ids.length} people in the team`}</p>
        <AddButton add="staff" label="Add a new employee" onAdded={(id) => onChange((t) => (t.ids.includes(Number(id)) ? t : toggleMember(t, Number(id))))} />
      </div>
    </div>
  )
}
