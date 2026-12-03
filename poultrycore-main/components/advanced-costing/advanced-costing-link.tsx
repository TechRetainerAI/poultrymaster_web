"use client"

// A one-line pointer from the Standard P&L to Advanced Farm Profitability.
// Renders nothing unless the company has switched Advanced Flock Costing on
// and the person may see it: the Standard P&L itself is never changed.

import { useEffect, useState } from "react"
import Link from "next/link"
import { Scale } from "lucide-react"
import { usePermissions } from "@/hooks/use-permissions"
import { getAdvancedCostingSettings } from "@/lib/api/advanced-costing"

export function AdvancedCostingLink() {
  const { can } = usePermissions()
  const allowed = can("poultry.advanced-costing.view")
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    if (!allowed) return
    let live = true
    void getAdvancedCostingSettings().then((r) => { if (live) setEnabled(!!(r.success && r.data?.enabled)) })
    return () => { live = false }
  }, [allowed])
  if (!allowed || !enabled) return null
  return (
    <p className="flex flex-wrap items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-sm text-emerald-900 print:hidden">
      <Scale className="h-4 w-4" />
      This is the Standard P&amp;L. For the management view -- flock establishment cost spread over the laying life, feed costed when eaten, eggs carried at cost --
      <Link href="/poultry-advanced-costing" className="font-medium underline">compare it with Advanced Farm Profitability</Link>.
    </p>
  )
}
