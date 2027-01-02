"use client"

// "When did you finish?" for a session that was forgotten or ended too late. Company time.

import { useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { GO } from "@/components/generic/work/work-ui"
import { cn } from "@/lib/utils"
import { companyLocalDateTimeInput } from "@/lib/regional/business-time"

export function EndTimeForm({ id, startedAt, label, onSave, onCancel }: {
  id: string; startedAt: string; label: string; onSave: (endedAt: string) => Promise<void>; onCancel?: () => void
}) {
  // Starts on the day the session began, so usually only the time has to be changed.
  const [at, setAt] = useState(() => companyLocalDateTimeInput(new Date(startedAt)))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState("")
  const save = async () => {
    setBusy(true); setProblem("")
    try { await onSave(at) } catch (e: any) { setProblem(e?.message ?? "It was not saved.") } finally { setBusy(false) }
  }
  return (
    <div className="space-y-2">
      <label className="block space-y-1" htmlFor={id}>
        <span className="block text-sm font-medium text-slate-800">{label}</span>
        <Input id={id} type="datetime-local" className="h-11 w-full rounded-xl bg-white sm:w-64" value={at} onChange={(e) => setAt(e.target.value)} />
      </label>
      {problem && <p role="alert" className="text-sm text-rose-700">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button id={`${id}-save`} type="button" className={cn(GO, "rounded-xl")} disabled={busy || !at} onClick={save}>
          {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Save the end time
        </Button>
        {onCancel && <Button type="button" variant="ghost" className="rounded-xl" disabled={busy} onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  )
}
