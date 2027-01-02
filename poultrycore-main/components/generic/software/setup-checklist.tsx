"use client"

// "Set up your software company": the steps from an empty company to a first supported client, on the
// Overview. Steps tick themselves (lib/generic/software-setup.ts). Goes away when all are done; Hide is
// remembered on this device, for this company.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { CheckCircle2, ChevronRight, Circle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/generic/software/software-shell"
import { usePermissions } from "@/hooks/use-permissions"
import { getUserContext } from "@/lib/api/config"
import { getSoftwareLookups, getSoftwareProducts, getSoftwareSettings, getSoftwareTickets } from "@/lib/api/generic-software"
import { getAgreements } from "@/lib/api/generic-software-lifecycle"
import { getBoard } from "@/lib/api/generic-software-work"
import { setupSteps, type SetupStep } from "@/lib/generic/software-setup"
import { cn } from "@/lib/utils"

const hideKey = () => `vc.software.setupHidden.${getUserContext().farmId}`

export function SetupChecklist() {
  const { canOpen } = usePermissions()
  const [steps, setSteps] = useState<SetupStep[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [hidden, setHidden] = useState(() => typeof window !== "undefined" && localStorage.getItem(hideKey()) === "1")

  const load = useCallback(() => {
    setFailed(false)
    Promise.all([getSoftwareSettings(), getSoftwareLookups(), getSoftwareProducts(), getAgreements(false), canOpen("/generic-software/board") ? getBoard(3650) : [], getSoftwareTickets(3650)])
      .then(([settings, lookups, products, agreements, tasks, tickets]) => setSteps(setupSteps({
        settingsSaved: settings.saved, products, staff: lookups.staff.length, clients: lookups.clients.length,
        agreementStages: agreements.map((a) => a.stage), tasks: tasks.length, tickets: tickets.length,
      })))
      .catch(() => setFailed(true))
    // canOpen is a new function on every draw; the frame only shows this card once the rights are read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { if (!hidden) load() }, [hidden, load])

  const hide = (on: boolean) => {
    if (on) localStorage.setItem(hideKey(), "1")
    else localStorage.removeItem(hideKey())
    setHidden(on)
  }

  if (hidden) return <button type="button" onClick={() => hide(false)} className="text-sm text-violet-700 hover:underline">Show the setup steps</button>
  if (failed) return <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Could not load the setup steps. <Button size="sm" variant="outline" onClick={load}>Try again</Button></div>
  // A step on a page this person may not open is somebody else's to do.
  const mine = steps?.filter((s) => canOpen(s.href)) ?? []
  const done = mine.filter((s) => s.done).length
  if (done === mine.length) return null
  const next = mine.find((s) => !s.done)

  return (
    <Card title={`Set up your software company (${done} of ${mine.length} done)`} actions={<Button size="sm" variant="ghost" onClick={() => hide(true)}>Hide</Button>}>
      <ol id="ov-setup" className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
        {mine.map((s) => (
          <li key={s.key}>
            <Link href={s.href} className={cn("flex items-start gap-2 rounded-md px-2 py-2 text-sm hover:bg-slate-50", s === next && "bg-violet-50 hover:bg-violet-100")}>
              {s.done ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <Circle className={cn("mt-0.5 h-4 w-4 shrink-0", s === next ? "text-violet-600" : "text-slate-300")} />}
              <span className="min-w-0 flex-1">
                <span className={cn("block", s.done ? "text-slate-500" : "font-medium text-slate-900")}>{s.title}<span className="sr-only">{s.done ? " (done)" : s === next ? " (next)" : ""}</span></span>
                {!s.done && <span className="block text-xs text-slate-500">{s.hint}</span>}
              </span>
              {s === next && <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-violet-600" />}
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  )
}
