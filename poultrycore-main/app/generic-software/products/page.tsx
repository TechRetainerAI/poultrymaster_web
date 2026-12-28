"use client"

// Software products (migration 735): what the company builds and sells, with who uses it.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Laptop, PlusCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, Loading, Pill, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { IncompleteMark } from "@/components/generic/software/quick-add"
import { productGaps } from "@/lib/generic/software-quick-add"
import { ProductDialog, ProductLogo } from "@/components/generic/software/product-dialog"
import { getAllProductCosts, getAllProductSales, getSoftwareProducts, type SoftwareProduct } from "@/lib/api/generic-software"
import { fmtMoney } from "@/lib/currency"
import { PRODUCT_STAGES, PRODUCT_TYPES, wordFor } from "@/lib/generic/software"

export default function SoftwareProductsPage() {
  const router = useRouter()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [products, setProducts] = useState<SoftwareProduct[] | null>(null)
  const [failed, setFailed] = useState("")
  const [sold, setSold] = useState<Map<number, number> | null>(null)
  const [bought, setBought] = useState<Map<number, number> | null>(null)
  const seeSales = rights.ready && rights.seeBills, seeCosts = rights.ready && rights.seeCosts
  useEffect(() => {
    if (seeSales) getAllProductSales().then((l) => setSold(new Map(l.map((x) => [x.productId, x.sold])))).catch(() => setSold(null))
    if (seeCosts) getAllProductCosts().then((l) => setBought(new Map(l.map((x) => [x.productId, x.bought])))).catch(() => setBought(null))
  }, [seeSales, seeCosts])
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)
  const [archived, setArchived] = useState(false)

  const load = useCallback(() => { getSoftwareProducts().then((p) => { setProducts(p); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the products")) }, [])
  useEffect(() => { load() }, [load])

  const hidden = (products ?? []).filter((p) => p.isArchived).length
  const shown = (products ?? []).filter((p) => archived || !p.isArchived)

  return (
    <SoftwareShell title="Software products" subtitle="What you build, who uses it, and what each plan includes."
      actions={rights.addProducts && <Button id="new-product" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> Add a product</Button>}>
      {failed ? <Card><p className="text-sm text-rose-700">{failed}</p><Button variant="outline" onClick={load}>Try again</Button></Card>
        : products === null ? <Loading />
        : products.length === 0 ? (
          <Card title="No products yet"><p className="text-sm text-slate-600">Add the first app, website or system you sell. Then you can say which customers use it and take tickets about it.</p></Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((p) => (
              <Link key={p.productId} href={`/generic-software/products/${p.productId}`} className="space-y-3 rounded-lg border bg-white p-4 transition hover:border-violet-300 hover:shadow-sm">
                <div className="flex items-start gap-3">
                  <ProductLogo url={p.logoUrl} name={p.name} />
                  <div className="min-w-0 flex-1">
                    <div className="break-words font-semibold text-slate-900">{p.name}</div>
                    <div className="text-sm text-slate-500">{wordFor(PRODUCT_TYPES, p.type)}{p.currentVersion ? `, version ${p.currentVersion}` : ""}</div>
                    {!p.isArchived && <IncompleteMark gaps={productGaps(p)} />}
                  </div>
                  <Pill tone={p.isArchived ? "bg-slate-200 text-slate-700" : p.stage === "Live" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700"}>{p.isArchived ? "Archived" : wordFor(PRODUCT_STAGES, p.stage)}</Pill>
                </div>
                <dl className="grid grid-cols-3 gap-2 text-sm">
                  <div><dt className="text-xs text-slate-500">Customers</dt><dd className="tabular-nums">{p.clients}</dd></div>
                  <div><dt className="text-xs text-slate-500">Users</dt><dd className="tabular-nums">{p.users}</dd></div>
                  <div><dt className="text-xs text-slate-500">Open tickets</dt><dd className="tabular-nums">{p.openTickets}</dd></div>
                  {sold && <div><dt className="text-xs text-slate-500">Sold</dt><dd className="tabular-nums">{fmtMoney(sold.get(p.productId) ?? 0)}</dd></div>}
                  {bought && <div><dt className="text-xs text-slate-500">Bought for it</dt><dd className="tabular-nums">{fmtMoney(bought.get(p.productId) ?? 0)}</dd></div>}
                </dl>
                {p.team.length > 0 && <p className="break-words text-xs text-slate-500">Team: {p.team.map((t) => (t.isLead ? `${t.name} (lead)` : t.name)).join(", ")}</p>}
              </Link>
            ))}
          </div>
        )}
      {hidden > 0 && <Button variant="ghost" onClick={() => setArchived(!archived)}><Laptop className="h-4 w-4" /> {archived ? "Hide archived products" : `Show ${hidden} archived`}</Button>}
      <ProductDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} onSaved={(id) => { setAdding(false); router.push(`/generic-software/products/${id}`) }} />
    </SoftwareShell>
  )
}
