"use client"

// What a software sold and what was bought for it (migration 753). Both lists are read from the normal
// sales and expenses. Buying here uses the same two forms as the Hosting page.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Banknote, Link2, ShoppingCart } from "lucide-react"
import { Button } from "@/components/ui/button"
import { HostingDialog } from "@/components/generic/software/hosting-dialog"
import { LinkHostingDialog } from "@/components/generic/software/link-hosting-dialog"
import { PayHostingDialog } from "@/components/generic/software/pay-hosting-dialog"
import { Card, PRIMARY, useSoftwareRights } from "@/components/generic/software/software-shell"
import { getProductCosts, getProductSales, type ProductCosts, type ProductSales, type SoftwareLookups } from "@/lib/api/generic-software"
import { useKeptState } from "@/lib/generic/form-return"
import { hostingKindName, perWord } from "@/lib/generic/software-running"
import { fmtMoney } from "@/lib/currency"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const Sum = ({ label, value, bad }: { label: string; value: number; bad?: boolean }) => <div className="rounded-md border px-3 py-2"><dt className="text-xs text-slate-500">{label}</dt><dd className={cn("text-lg font-semibold tabular-nums", bad ? "text-rose-700" : "text-slate-900")}>{fmtMoney(value)}</dd></div>

export function ProductMoney({ productId, lookups, canBuy }: { productId: number; lookups: SoftwareLookups | null; canBuy: boolean }) {
  const rights = useSoftwareRights()
  const seeSales = rights.ready && rights.seeBills, seeCosts = rights.ready && rights.seeCosts
  const [sales, setSales] = useState<ProductSales | null>(null)
  const [costs, setCosts] = useState<ProductCosts | null>(null)
  const [failed, setFailed] = useState("")
  const [buying, setBuying] = useState(false)
  useKeptState("page:buying", buying, setBuying)
  const [linking, setLinking] = useState(false)
  const [paying, setPaying] = useState<number | null>(null)
  useKeptState("page:paying", paying, setPaying)
  const load = useCallback(() => {
    setFailed("")
    const no = (e: any) => setFailed(e?.message ?? "Could not load the money of this software")
    if (seeSales) getProductSales(productId).then(setSales).catch(no)
    if (seeCosts) getProductCosts(productId).then(setCosts).catch(no)
  }, [productId, seeSales, seeCosts])
  useEffect(() => { load() }, [load])
  if (!seeSales && !seeCosts) return null
  return (
    <>
      <Card title="Sales and purchases">
        {failed && <p className="text-sm text-rose-700">{failed} <Button size="sm" variant="outline" onClick={load}>Try again</Button></p>}
        <dl id="pm-sums" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {sales && <><Sum label="Sold" value={sales.sold} /><Sum label="Paid by customers" value={sales.received} /></>}
          {costs && <Sum label="Bought for it" value={costs.bought} />}
          {sales && costs && <Sum label="Left (paid minus bought)" value={sales.received - costs.bought} bad={sales.received < costs.bought} />}
        </dl>
        {sales && costs && <p className="text-xs text-slate-500">Salaries and other costs of the company are not counted here.</p>}
      </Card>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {sales && <Card title={`Sales (${sales.count})`} actions={<Link className="text-sm text-violet-700 hover:underline" href="/generic-sales">Sales page</Link>}>
          {sales.list.length === 0 ? <p className="text-sm text-slate-500">Nothing is sold yet. Bills of its plans, quotes and extra work, and of the price a customer agreed, are listed here by themselves.</p>
            : <ul id="pm-sales" className="divide-y text-sm">{sales.list.map((s) => <li key={s.saleId} className="flex flex-wrap items-center gap-x-3 py-2">
              <span className="min-w-[150px] flex-1">{s.customerId ? <Link className="font-medium text-violet-700 hover:underline" href={`/generic-software/clients/${s.customerId}`}>{s.customerName}</Link> : "No customer named"}<span className="block text-xs text-slate-500">{[fmtBusinessDate(s.date), s.number ?? `#${s.saleId}`, s.what].filter(Boolean).join(", ")}</span></span>
              <span className="text-right tabular-nums">{fmtMoney(s.amount)}<span className={cn("block text-xs", s.paid < s.amount ? "text-amber-800" : "text-emerald-700")}>{s.paid < s.amount ? `${fmtMoney(s.amount - s.paid)} not paid yet` : "paid"}</span></span></li>)}</ul>}
          {sales.count > sales.list.length && <p className="text-xs text-slate-500">The latest {sales.list.length} are shown. The total counts all of them.</p>}
        </Card>}
        {costs && <Card title="Bought for it" actions={canBuy && <>{rights.editCosts && <Button id="pm-link" size="sm" variant="outline" onClick={() => setLinking(true)}><Link2 className="h-4 w-4" /> Use something you have</Button>}{rights.spend && <Button id="pm-buy" size="sm" className={PRIMARY} onClick={() => setBuying(true)}><ShoppingCart className="h-4 w-4" /> Buy something for it</Button>}</>}>
          {costs.things.length === 0 ? <p className="text-sm text-slate-500">Nothing yet. Add the domain, database, server or hosting plan you buy for this software.</p>
            : <ul id="pm-things" className="divide-y text-sm">{costs.things.map((h) => <li key={h.hostingId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="min-w-[150px] flex-1"><Link className="break-words font-medium text-violet-700 hover:underline" href={`/generic-software/hosting/${h.hostingId}`}>{h.name}</Link>
                <span className="block text-xs text-slate-500">{[hostingKindName(h.kind), h.provider, h.price != null && `${h.currency ? `${h.currency} ${h.price.toFixed(2)}` : fmtMoney(h.price)} ${perWord(h.per)}`, h.percent < 100 && `${h.percent}% is for this software`, h.endedOn ? "not used any more" : h.renewalDate && `renews ${fmtBusinessDate(h.renewalDate)}`].filter(Boolean).join(", ")}</span></span>
              <span className="tabular-nums">{h.paid > 0 ? `${fmtMoney(h.paid)} paid` : "Not paid yet"}</span>
              {rights.spend && !h.endedOn && <Button size="sm" variant="outline" title={`Record a payment for ${h.name}`} onClick={() => setPaying(h.hostingId)}><Banknote className="h-4 w-4" /> Pay</Button>}</li>)}</ul>}
          {costs.payments.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-violet-700">Payments ({costs.payments.length === 50 ? "latest 50" : costs.payments.length})</summary>
            <ul className="divide-y">{costs.payments.map((y) => <li key={y.expenseId} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 break-words">{fmtBusinessDate(y.date)}, {y.name}</span><span className="tabular-nums">{fmtMoney(y.amount)}</span></li>)}</ul></details>}
        </Card>}
      </div>
      <HostingDialog open={buying} onClose={() => setBuying(false)} lookups={lookups} productId={productId} onSaved={(id) => { setBuying(false); setPaying(id); load() }} />
      <LinkHostingDialog open={linking} productId={productId} onClose={() => setLinking(false)} onLinked={() => { setLinking(false); load() }} />
      <PayHostingDialog hostingId={paying} onClose={() => setPaying(null)} onPaid={() => { setPaying(null); load() }} />
    </>
  )
}
