"use client"

// The row of tabs on every Employee Management page (760): the same rows as the menu group, so the two never differ.

import { useEffect, useRef } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { usePermissions } from "@/hooks/use-permissions"
import { buildGenericNavConfig } from "@/lib/nav/generic-nav-config"
import { cn } from "@/lib/utils"

export function WorkTabs() {
  const modules = useGenericModules()
  const permissions = usePermissions()
  const path = usePathname()
  const here = useRef<HTMLAnchorElement>(null)
  const items = modules.workOn ? buildGenericNavConfig(modules, permissions).people.find((g) => g.key === "people-management")?.items ?? [] : []
  // On a phone the row scrolls sideways: bring the open tab into view, without moving the page.
  useEffect(() => { const a = here.current, row = a?.parentElement; if (a && row) row.scrollLeft = a.offsetLeft - row.offsetLeft - 16 }, [path, items.length])
  if (items.length < 2) return null
  return (
    <nav aria-label="Employee Management" className="-mx-4 flex gap-1 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:rounded-2xl md:border md:border-slate-200 md:bg-white md:p-1.5 md:shadow-sm [&::-webkit-scrollbar]:hidden">
      {items.map((i) => {
        const on = path === i.href, settings = i.href!.includes("#"), Icon = i.icon
        return (
          <Link key={i.id} href={i.href!} ref={on ? here : undefined} aria-current={on ? "page" : undefined} title={i.title}
            className={cn("inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl px-3.5 text-sm font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-emerald-500", settings && "md:ml-auto",
              on ? "bg-emerald-600 text-white shadow-sm" : "text-slate-600 hover:bg-emerald-50 hover:text-emerald-800")}>
            {Icon && <Icon className="h-4 w-4" aria-hidden />}{settings ? "Settings" : i.title}
          </Link>)
      })}
    </nav>
  )
}
