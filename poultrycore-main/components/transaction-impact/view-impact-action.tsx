"use client"

// "View Impact" for row actions. Every page uses one of these two -- the menu
// item inside an existing Actions dropdown, or the icon button where a page has
// inline action buttons -- and both open the one shared drawer.

import { Activity } from "lucide-react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { openImpact } from "@/lib/transaction-impact/store"

export function ViewImpactMenuItem({ type, id }: { type: string; id: string | number | null | undefined }) {
  if (id === null || id === undefined || id === "") return null
  return (
    <DropdownMenuItem onSelect={() => openImpact(type, id)}>
      <Activity className="mr-2 h-4 w-4" />View impact
    </DropdownMenuItem>
  )
}

export function ViewImpactButton({ type, id, label = false, className }: {
  type: string; id: string | number | null | undefined; label?: boolean; className?: string
}) {
  if (id === null || id === undefined || id === "") return null
  const btn = (
    <Button type="button" variant="ghost" size={label ? "sm" : "icon"} className={className ?? (label ? "" : "h-8 w-8")}
      onClick={(e) => { e.stopPropagation(); openImpact(type, id) }} aria-label="View impact">
      <Activity className={label ? "mr-1.5 h-4 w-4" : "h-4 w-4"} />{label && "View impact"}
    </Button>
  )
  if (label) return btn
  return (
    <Tooltip>
      <TooltipTrigger asChild>{btn}</TooltipTrigger>
      <TooltipContent>View impact</TooltipContent>
    </Tooltip>
  )
}
