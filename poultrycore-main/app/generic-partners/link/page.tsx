"use client"

// Link older Owner Money entries to partners (Partners & Capital, 546).

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Link2 } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { useLogout } from "@/hooks/use-logout"
import { listPartners, type Partner } from "@/lib/api/generic-partners"
import { HistoricalLinkView } from "@/components/generic/partners/historical-link"

export default function LinkOwnerMoneyPage() {
  const logout = useLogout()
  const [partners, setPartners] = useState<Partner[]>([])
  const load = () => listPartners().then((l) => setPartners(l.partners)).catch(() => setPartners([]))
  useEffect(() => { load() }, [])
  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
          <Link href="/generic-partners?tab=contributions" className="text-sm text-slate-600 hover:underline inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4" />Partners &amp; Capital</Link>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><Link2 className="h-6 w-6 text-emerald-600" />Link older Owner Money to partners</h1>
          <HistoricalLinkView partners={partners} onChanged={load} />
        </main>
      </div>
    </div>
  )
}
