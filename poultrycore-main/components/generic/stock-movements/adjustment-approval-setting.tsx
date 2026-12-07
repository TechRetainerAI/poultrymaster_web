"use client"

/**
 * 574: "Require approval for manual inventory adjustments". Off by default:
 * a manual movement posts at once. On: it is saved as Submitted and changes
 * no stock, cost or P&L until approved.
 */

import { useEffect, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { useToast } from "@/hooks/use-toast"
import { getAdjustmentApproval, saveAdjustmentApproval } from "@/lib/api/generic-stock-movements"

export function AdjustmentApprovalSetting({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast()
  const [value, setValue] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    getAdjustmentApproval().then((s) => setValue(!!s.requireApproval)).catch(() => setValue(false))
  }, [])

  async function change(next: boolean) {
    setSaving(true)
    try {
      const s = await saveAdjustmentApproval(next)
      setValue(!!s.requireApproval)
      toast({ title: next ? "Manual adjustments now need approval" : "Manual adjustments now post immediately" })
    } catch (e) {
      toast({ title: "Could not save", description: e instanceof Error ? e.message : String(e), variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Card className="mt-4">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Manual inventory adjustments</CardTitle>
        <CardDescription>
          When on, a manual stock movement is saved for approval and changes nothing until a manager approves it.
          When off (the default), it posts as soon as it is recorded.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-3">
        <span className="text-sm text-slate-700">Require approval for manual inventory adjustments</span>
        <Switch checked={!!value} disabled={value === null || saving || !canEdit} onCheckedChange={change} />
      </CardContent>
    </Card>
  )
}
