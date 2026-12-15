"use client"

// Small forms that open on the job card (user, 10 Dec), so a service or a part can be added without
// leaving the page. Only the essentials; the rest can be filled in later under Setup / Products.
//   QuickServiceDialog  new service package -> Generic services
//   QuickPartDialog     new part with its stock -> Generic products
//   BuyPartDialog       a part bought outside for this job -> purchase from that shop, then the job line

import { useEffect, useState, type ReactNode } from "react"
import { Loader2, PackagePlus, ShoppingBag, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect } from "@/components/generic/garage/garage-shell"
import {
  getCashAccounts, type GenericCashAccount, type GenericProduct, type GenericService, type GenericSupplier,
} from "@/lib/api/generic"
import { buyPartForJob, quickAddPart, quickAddService } from "@/lib/generic/garage-actions"
import { PAY_METHODS } from "@/lib/generic/garage"
import { fmtMoney } from "@/lib/currency"
import { companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

function Shell({ open, onClose, icon, title, sub, testId, children, footer }: {
  open: boolean; onClose: () => void; icon: ReactNode; title: string; sub: string; testId: string; children: ReactNode; footer: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent data-testid={testId} className="sm:max-w-lg rounded-2xl p-0 gap-0 overflow-hidden max-h-[92vh] flex flex-col">
        <div className="h-1.5 w-full shrink-0 bg-gradient-to-r from-teal-500 via-teal-400 to-emerald-400" />
        <DialogHeader className="flex-row items-start gap-3 space-y-0 px-5 pt-5 text-left">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-50 text-teal-700 ring-4 ring-teal-100">{icon}</span>
          <div className="space-y-1">
            <DialogTitle className="text-base font-semibold text-slate-900">{title}</DialogTitle>
            <DialogDescription className="text-sm text-slate-600">{sub}</DialogDescription>
          </div>
        </DialogHeader>
        <div className="space-y-3 overflow-y-auto px-5 py-4">{children}</div>
        <div className="grid shrink-0 grid-cols-2 gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3">{footer}</div>
      </DialogContent>
    </Dialog>
  )
}

const n = (s: string) => Number(s) || 0

// ---------------------------------------------------------------------------------------------
export function QuickServiceDialog({ open, onClose, onCreated, initialName }: {
  open: boolean; onClose: () => void; onCreated: (s: GenericService) => void; initialName?: string
}) {
  const { toast } = useToast()
  const [f, setF] = useState({ name: "", price: "", perHour: false, description: "" })
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setF({ name: initialName ?? "", price: "", perHour: false, description: "" }) }, [open, initialName])
  const save = async () => {
    if (!f.name.trim()) { toast({ title: "Write the name of the service", variant: "destructive" }); return }
    setBusy(true)
    try {
      const s = await quickAddService({ name: f.name, price: n(f.price), perHour: f.perHour, description: f.description })
      toast({ title: `Service “${s.serviceName}” added`, description: "You can change it later under Setup → Products & services." })
      onCreated(s); onClose()
    } catch (e: any) { toast({ title: "Could not add the service", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Shell open={open} onClose={onClose} testId="quick-service" icon={<Wrench className="h-5 w-5" />} title="Add a service"
      sub="A service package you offer, e.g. Full service or Wheel alignment. It is saved to your services list and used on this job."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button id="qs-save" onClick={save} disabled={busy} className="bg-teal-600 hover:bg-teal-700">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save service</Button>
      </>}>
      <F label="Service name *"><Input id="qs-name" autoFocus value={f.name} placeholder="e.g. Full service" onChange={(e) => setF({ ...f, name: e.target.value })} /></F>
      <div className="grid grid-cols-2 gap-3">
        <F label="Price"><Input id="qs-price" type="number" min={0} value={f.price} placeholder="0" onChange={(e) => setF({ ...f, price: e.target.value })} /></F>
        <F label="Charged">
          <NativeSelect id="qs-unit" value={f.perHour ? "hour" : "job"} onChange={(v) => setF({ ...f, perHour: v === "hour" })}>
            <option value="job">Per job (fixed price)</option><option value="hour">Per hour</option>
          </NativeSelect>
        </F>
      </div>
      <F label="What it includes (optional)"><Input id="qs-desc" value={f.description} placeholder="e.g. Oil, oil filter, air filter, checks" onChange={(e) => setF({ ...f, description: e.target.value })} /></F>
    </Shell>
  )
}

// ---------------------------------------------------------------------------------------------
export function QuickPartDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (p: GenericProduct) => void }) {
  const { toast } = useToast()
  const empty = { name: "", partNumber: "", cost: "", price: "", stock: "", alert: "" }
  const [f, setF] = useState(empty)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setF(empty) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (!f.name.trim()) { toast({ title: "Write the name of the part", variant: "destructive" }); return }
    if (!(n(f.price) > 0)) { toast({ title: "Enter the selling price", variant: "destructive" }); return }
    setBusy(true)
    try {
      const p = await quickAddPart({ name: f.name, partNumber: f.partNumber, costPrice: n(f.cost), sellingPrice: n(f.price), openingStock: n(f.stock), lowStockAlert: n(f.alert) })
      toast({ title: `Part “${p.productName}” added`, description: "You can add more details later under Products." })
      onCreated(p); onClose()
    } catch (e: any) { toast({ title: "Could not add the part", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Shell open={open} onClose={onClose} testId="quick-part" icon={<PackagePlus className="h-5 w-5" />} title="Add a new part to stock"
      sub="A part you keep and sell. It is saved to Products with the stock you have now, and picked on this job."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button id="qp-save" onClick={save} disabled={busy} className="bg-teal-600 hover:bg-teal-700">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save part</Button>
      </>}>
      <F label="Part name *"><Input id="qp-name" autoFocus value={f.name} placeholder="e.g. Brake pads (front), Toyota Corolla" onChange={(e) => setF({ ...f, name: e.target.value })} /></F>
      <F label="Part number (optional)"><Input id="qp-sku" value={f.partNumber} placeholder="e.g. 04465-02220" onChange={(e) => setF({ ...f, partNumber: e.target.value })} /></F>
      <div className="grid grid-cols-2 gap-3">
        <F label="Cost price (what you pay)"><Input id="qp-cost" type="number" min={0} value={f.cost} placeholder="0" onChange={(e) => setF({ ...f, cost: e.target.value })} /></F>
        <F label="Selling price *"><Input id="qp-price" type="number" min={0} value={f.price} placeholder="0" onChange={(e) => setF({ ...f, price: e.target.value })} /></F>
        <F label="How many you have now"><Input id="qp-stock" type="number" min={0} value={f.stock} placeholder="0" onChange={(e) => setF({ ...f, stock: e.target.value })} /></F>
        <F label="Warn me when stock falls to"><Input id="qp-alert" type="number" min={0} value={f.alert} placeholder="0" onChange={(e) => setF({ ...f, alert: e.target.value })} /></F>
      </div>
    </Shell>
  )
}

// ---------------------------------------------------------------------------------------------
export function BuyPartDialog({ open, onClose, products, suppliers, jobNumber, onBought }: {
  open: boolean; onClose: () => void; products: GenericProduct[]; suppliers: GenericSupplier[]; jobNumber: string
  onBought: (r: { productId: number; description: string; quantity: number; priceEach: number }) => Promise<void>
}) {
  const { toast } = useToast()
  const empty = { productId: "", newName: "", partNumber: "", shopId: "", shopName: "", qty: "1", cost: "", price: "", paidNow: true, method: "Cash", accountId: "" }
  const [f, setF] = useState(empty)
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    getCashAccounts().then((a) => {
      const act = a.filter((x) => x.isActive); setAccounts(act)
      const cash = act.find((x) => /cash/i.test(x.accountType) || /cash|till/i.test(x.accountName)) ?? act[0]
      setF({ ...empty, accountId: cash ? String(cash.genericCashAccountId) : "" })
    }).catch(() => setF(empty))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (p: Partial<typeof empty>) => setF({ ...f, ...p })
  const isNew = f.productId === "__new" || (!f.productId && !products.length)
  const total = n(f.qty) * n(f.cost)
  const profit = n(f.qty) * (n(f.price) - n(f.cost))

  const save = async () => {
    if (!f.productId && products.length) { toast({ title: "Choose the part, or “A part not in my list”", variant: "destructive" }); return }
    if (!(n(f.qty) > 0) || !(n(f.cost) >= 0) || !(n(f.price) > 0)) { toast({ title: "Enter how many, what you paid and your price", variant: "destructive" }); return }
    if (f.paidNow && !f.accountId) { toast({ title: "Choose where the money came from", variant: "destructive" }); return }
    setBusy(true)
    try {
      const shopName = f.shopId ? suppliers.find((s) => String(s.genericSupplierId) === f.shopId)?.supplierName ?? "" : f.shopName.trim()
      const r = await buyPartForJob({
        productId: isNew ? null : Number(f.productId), newName: f.newName, partNumber: f.partNumber,
        shopId: f.shopId ? Number(f.shopId) : null, shopName: f.shopName, quantity: n(f.qty), costEach: n(f.cost), priceEach: n(f.price),
        paid: f.paidNow ? { cashAccountId: Number(f.accountId), method: f.method } : null, date: companyToday(), jobNumber,
      })
      const name = isNew ? f.newName.trim() : products.find((p) => String(p.genericProductId) === f.productId)?.productName ?? "Part"
      await onBought({ productId: r.productId, description: `${name} (bought from ${shopName})`, quantity: n(f.qty), priceEach: n(f.price) })
      toast({ title: "Part bought and added to the job", description: `Purchase #${r.purchaseId} from ${shopName}${f.paidNow ? "" : " is owed to the shop (Supplier balances)"}.` })
      onClose()
    } catch (e: any) { toast({ title: "Could not record the part", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Shell open={open} onClose={onClose} testId="buy-part" icon={<ShoppingBag className="h-5 w-5" />} title="Part bought outside for this job"
      sub="You did not have it, so you bought it from another shop. It is recorded as a purchase from that shop, added to this job, and charged to the customer on the bill."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button id="bp-save" onClick={save} disabled={busy} className="bg-teal-600 hover:bg-teal-700">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save and add to job</Button>
      </>}>
      <F label="Part *">
        <NativeSelect id="bp-product" value={f.productId} onChange={(v) => {
          const p = products.find((x) => String(x.genericProductId) === v)
          set({ productId: v, cost: p ? String(p.costPrice || "") : f.cost, price: p ? String(p.sellingPrice || "") : f.price })
        }}>
          <option value="">{products.length ? "Choose the part…" : "A part not in my list"}</option>
          {products.map((p) => <option key={p.genericProductId} value={p.genericProductId}>{p.productName}{p.sku ? ` [${p.sku}]` : ""}</option>)}
          <option value="__new">+ A part not in my list</option>
        </NativeSelect>
      </F>
      {isNew && (
        <div className="grid grid-cols-2 gap-3">
          <F label="Part name *"><Input id="bp-name" value={f.newName} placeholder="e.g. Clutch plate, Kia Rio" onChange={(e) => set({ newName: e.target.value })} /></F>
          <F label="Part number (optional)"><Input id="bp-sku" value={f.partNumber} onChange={(e) => set({ partNumber: e.target.value })} /></F>
        </div>
      )}
      <F label="Bought from (shop) *">
        <NativeSelect id="bp-shop" value={f.shopId} onChange={(v) => set({ shopId: v, shopName: "" })}>
          <option value="">New shop / type below</option>
          {suppliers.map((s) => <option key={s.genericSupplierId} value={s.genericSupplierId}>{s.supplierName}</option>)}
        </NativeSelect>
        {!f.shopId && <Input id="bp-shop-name" className="mt-1" value={f.shopName} placeholder="e.g. Kofi Spares, Abossey Okai" onChange={(e) => set({ shopName: e.target.value })} />}
      </F>
      <div className="grid grid-cols-3 gap-3">
        <F label="How many *"><Input id="bp-qty" type="number" min={0} value={f.qty} onChange={(e) => set({ qty: e.target.value })} /></F>
        <F label="You paid, each *"><Input id="bp-cost" type="number" min={0} value={f.cost} placeholder="0" onChange={(e) => set({ cost: e.target.value })} /></F>
        <F label="Customer pays, each *"><Input id="bp-price" type="number" min={0} value={f.price} placeholder="0" onChange={(e) => set({ price: e.target.value })} /></F>
      </div>
      <div className="rounded-xl border bg-slate-50 p-3 space-y-2">
        <div className="flex gap-2">
          {[{ v: true, l: "We paid the shop now" }, { v: false, l: "We owe the shop" }].map((o) => (
            <button key={String(o.v)} type="button" id={o.v ? "bp-paid" : "bp-owe"} onClick={() => set({ paidNow: o.v })}
              className={cn("flex-1 rounded-lg border px-2 py-1.5 text-xs", f.paidNow === o.v ? "border-teal-600 bg-teal-600 text-white" : "bg-white hover:bg-slate-50")}>{o.l}</button>
          ))}
        </div>
        {f.paidNow ? (
          <div className="grid grid-cols-2 gap-3">
            <F label="Paid by"><NativeSelect id="bp-method" value={f.method} onChange={(v) => set({ method: v })}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</NativeSelect></F>
            <F label="From"><NativeSelect id="bp-account" value={f.accountId} onChange={(v) => set({ accountId: v })}>
              <option value="">Choose…</option>{accounts.map((a) => <option key={a.genericCashAccountId} value={a.genericCashAccountId}>{a.accountName}</option>)}</NativeSelect></F>
          </div>
        ) : <p className="text-xs text-slate-500">The amount is shown under Supplier balances until you pay the shop.</p>}
        <div className="flex justify-between border-t pt-2 text-sm"><span className="text-slate-600">You paid in all</span><b data-testid="bp-total">{fmtMoney(total)}</b></div>
        {n(f.price) > 0 && <div className="flex justify-between text-xs"><span className="text-slate-500">Your profit on it</span><span className={profit < 0 ? "text-rose-600" : "text-emerald-700"}>{fmtMoney(profit)}</span></div>}
      </div>
    </Shell>
  )
}
