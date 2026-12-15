"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { ArrowLeft, DollarSign, Loader2 } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"

export default function ProductionCostsPage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard")
  }, [activeFarmType, router])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <Link href="/generic-crop-production" className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700 mb-2">
            <ArrowLeft className="h-3 w-3 mr-1" /> Crop Production
          </Link>
          <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2 mb-4">
            <DollarSign className="h-6 w-6 text-amber-600" /> Production Costs
          </h1>
          <Card>
            <CardContent className="py-12 text-center">
              <DollarSign className="h-10 w-10 mx-auto text-slate-300 mb-3" />
              <p className="text-slate-500">Production cost attribution and allocation coming in Module 3.</p>
              <p className="text-xs text-slate-400 mt-2">Use the Production Cycle detail page to view costs per cycle.</p>
            </CardContent>
          </Card>
        </main>
      </div>
    </div>
  )
}
