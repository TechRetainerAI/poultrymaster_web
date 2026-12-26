"use client"

// Generic Financial Settings -- the ONE company-level place for inventory
// costing, like /poultry-financial-settings. Three levels (557):
//   company default (here) -> product override (product form)
//   -> purchase-line override (only when this page allows it).
// The treatment is fixed on the cost layer when the purchase is approved.

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Coins } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { usePermissions } from "@/hooks/use-permissions"
import { CostingSettingsPanel } from "@/components/generic/inventory-costing"
import { AdjustmentApprovalSetting } from "@/components/generic/stock-movements/adjustment-approval-setting"
import { BooksLockSetting, DeferExtraCostsSetting } from "@/components/generic/inventory-costs/inventory-cost-settings"

export default function GenericFinancialSettingsPage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const permissions = usePermissions()
  const canView = permissions.isAdmin || permissions.can("generic.inventory-costing.view")
  const canEdit = permissions.isAdmin || permissions.can("generic.inventory-costing.edit")

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard")
  }, [activeFarmType, router])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4">
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
              <Coins className="h-6 w-6 text-emerald-600" /> Financial Settings
            </h1>
            <p className="text-sm text-slate-500 max-w-3xl mt-1">
              Company-wide inventory costing. Every product follows these settings unless it has its own on the
              product form; a purchase line can override its product only if you allow it below.
            </p>
          </div>
          <div className="max-w-3xl">
            {permissions.isLoading ? null : !canView ? (
              <Card><CardContent className="p-8 text-center text-slate-500">You do not have access to financial settings.</CardContent></Card>
            ) : (
              <>
                <CostingSettingsPanel canEdit={canEdit} />
                <AdjustmentApprovalSetting canEdit={canEdit} />
                <DeferExtraCostsSetting canEdit={canEdit} />
                <BooksLockSetting canEdit={permissions.isAdmin || permissions.can("generic.setup.edit")} />
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
