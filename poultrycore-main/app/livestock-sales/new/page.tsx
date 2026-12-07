"use client"

// Record a sale on its own page, for links from other pages (a group, a tagged
// animal, Correct sale). The Sales page opens the same form in a dialog.

import { Suspense } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ShoppingBag } from "lucide-react"
import { LivestockPage } from "@/components/livestock/livestock-page"
import { LivestockSaleForm } from "@/components/livestock/new-sale-form"

function NewSale() {
  const router = useRouter()
  const p = useSearchParams()
  const num = (k: string) => Number(p.get(k) ?? 0) || null
  return (
    <LivestockPage title="New sale" icon={ShoppingBag} back={{ href: "/livestock-sales", label: "Sales" }}>
      <LivestockSaleForm
        start={{ groupId: num("groupId"), animalId: num("animalId"), copy: num("copy"), pending: num("pending") }}
        onDone={(r) => router.push(r.saleId ? `/livestock-sales/${r.saleId}` : "/livestock-sales")}
        onCancel={() => router.back()}
      />
    </LivestockPage>
  )
}

export default function NewLivestockSalePage() {
  return <Suspense><NewSale /></Suspense>
}
