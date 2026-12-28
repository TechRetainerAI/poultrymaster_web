"use client"

// Cars can be bought for, moved to and reported by project, but only when the company uses Projects &
// Contracts. While it is off, this says so where people look for it, with the way to switch it on.

import Link from "next/link"
import { cn } from "@/lib/utils"

export function ProjectsOffNote({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-amber-700", className)} data-testid="projects-off-note">
      Projects &amp; Contracts is switched off for this company, so every car is General. Switch it on under{" "}
      <Link className="underline" href="/generic-business-features">Business features</Link> to get “Move to project” on each car and a project filter on
      Vehicle stock, the overview and these reports.
    </p>
  )
}
