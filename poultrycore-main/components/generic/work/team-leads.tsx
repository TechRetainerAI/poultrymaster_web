"use client"

// Who leads which software (760). A lead gives out and checks the tasks of that software; only the owner and admins choose.

import { useState } from "react"
import { Crown } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { NativeSelect } from "@/components/generic/garage/garage-shell"
import { Chip, Panel } from "@/components/generic/work/work-ui"
import { saveProductTeam } from "@/lib/api/generic-software"
import type { TeamProduct, TeamWork } from "@/lib/api/generic-tasks"

export function TeamLeads({ team, onChanged }: { team: TeamWork; onChanged: () => Promise<void> }) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const choose = async (p: TeamProduct, id: string) => {
    const leadId = Number(id), name = team.people.find((x) => x.staffId === leadId)?.name
    setBusy(true)
    try { await saveProductTeam(p.productId, { staffIds: [...new Set([...p.staffIds, leadId])], leadId }); toast({ title: `${name} leads ${p.name}` }); await onChanged() }
    catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  if (team.products.length === 0) return null
  return (
    <Panel id="team-leads" icon={Crown} tone="amber" title="Team leads" hint="A team lead can assign, check and approve the tasks of their software, and read those reports. Other employees cannot.">
      <ul className="grid gap-3 sm:grid-cols-2">{team.products.map((p) => (
        <li key={p.productId} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 p-3">
          <span className="min-w-0 flex-1 basis-32 break-words text-sm font-medium text-slate-900">{p.name}{p.leadId == null && <Chip tone="amber" className="ml-2">No lead yet</Chip>}</span>
          <label className="w-full sm:w-48"><span className="sr-only">Lead of {p.name}</span>
            <NativeSelect id={`lead-${p.productId}`} className="h-10" disabled={busy} value={String(p.leadId ?? "")} onChange={(v) => v && choose(p, v)}>{p.leadId == null && <option value="">Choose a lead</option>}{team.people.map((x) => <option key={x.staffId} value={x.staffId}>{x.name}{x.isMe ? " (me)" : ""}</option>)}</NativeSelect></label>
        </li>))}</ul>
    </Panel>
  )
}
