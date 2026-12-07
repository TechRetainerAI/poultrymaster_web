"use client"

// Generic Stock by project (587) -- what each project / contract, General
// company inventory and Unassigned holds, per item, valued from its own stock,
// and correcting who unassigned or wrongly entered stock belongs to.
// IAM: generic.stock (view; edit = the correction). ?product=123 opens an item.

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, ArrowUpDown, Boxes } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { usePermissions } from "@/hooks/use-permissions"
import { StockByProjectView } from "@/components/generic/stock-movements/stock-by-project-view"
import { getProducts, type GenericProduct } from "@/lib/api/generic"

export default function GenericStockByProjectPage() {
  const router = useRouter()
  const logout = useLogout()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const { can } = usePermissions()
  const canEdit = can("generic.stock.edit" as any)
  const canTransfer = can("generic.stock.create" as any)
  const canReverse = can("generic.stock.reverse" as any)
  const [products, setProducts] = useState<GenericProduct[]>([])
  useEffect(() => { if (canTransfer) getProducts().then(setProducts).catch(() => {}) }, [canTransfer])
  const [productId, setProductId] = useState<number | null | undefined>(undefined)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    const p = Number(new URLSearchParams(window.location.search).get("product"))
    setProductId(p > 0 ? p : null)
  }, [activeFarmType, router])

  // keep ?product= in step so a refresh or a shared link opens the same item
  const onProductChange = (id: number | null) => {
    const url = new URL(window.location.href)
    if (id) url.searchParams.set("product", String(id)); else url.searchParams.delete("product")
    window.history.replaceState(null, "", url.toString())
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-3 md:p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <button onClick={() => router.back()} className="rounded-full p-1 hover:bg-slate-200 transition" title="Go back"><ArrowLeft className="w-5 h-5 text-slate-600" /></button>
              <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
                <Boxes className="h-6 w-6 text-blue-600" /> Stock by project
              </h1>
              <p className="text-xs text-slate-500">
                Which project, General company inventory or Unassigned holds each item, valued from its own stock.
                A project only sells, uses or loses its own stock.
              </p>
            </div>
            <Button size="sm" variant="outline" asChild>
              <Link href="/generic-stock-movements"><ArrowUpDown className="h-4 w-4 mr-1" /> Stock Movements</Link>
            </Button>
          </div>

          {productId !== undefined && (
            <StockByProjectView canEdit={canEdit} canTransfer={canTransfer} canReverse={canReverse} products={products} initialProductId={productId} onProductChange={onProductChange} />
          )}
        </main>
      </div>
    </div>
  )
}
