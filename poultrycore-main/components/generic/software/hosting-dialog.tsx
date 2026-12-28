"use client"

// Add or change a server, domain, certificate or tool (migration 739). It keeps where the login is
// kept, never the password.

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { Loader2, Plus, Save, Server, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { saveHosting, type Hosting } from "@/lib/api/generic-software-running"
import { BACKUP_EVERY, HOSTING_KINDS, HOSTING_PER, shareProblem, sharesOut, type ShareRow } from "@/lib/generic/software-running"
import { companyCurrency, ORG_CURRENCIES } from "@/lib/currency"
import { AddSelect } from "@/components/generic/software/quick-add"
import { cn } from "@/lib/utils"

const BLANK = { name: "", kind: "Server", provider: "", plan: "", productId: "", customerId: "", price: "", currency: "", per: "Monthly", renewalDate: "", renewsItself: false, staffId: "", webUrl: "", loginPlace: "", backupEvery: "", backupCheckDays: "30", notes: "", forSale: false, sellPrice: "" }
const num = (s: string) => (s ? Number(s) : null)

export function HostingDialog({ open, onClose, onSaved, lookups, hosting, productId }: { open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; hosting?: Hosting | null; /** Bought for this software, when opened from it. */ productId?: number }) {
  const { toast } = useToast()
  const [f, setF] = useState(BLANK)
  const [shares, setShares] = useState<ShareRow[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    const h = hosting, s = (x: unknown) => (x == null ? "" : String(x))
    setF(h ? { name: h.name, kind: h.kind, provider: s(h.provider), plan: s(h.plan), productId: s(h.productId), customerId: s(h.customerId), price: s(h.price), currency: s(h.currency), per: h.per, renewalDate: s(h.renewalDate), forSale: !!h.forSale, sellPrice: s(h.sellPrice), renewsItself: h.renewsItself, staffId: s(h.staffId), webUrl: s(h.webUrl), loginPlace: s(h.loginPlace), backupEvery: s(h.backupEvery), backupCheckDays: s(h.backupCheckDays), notes: s(h.notes) } : { ...BLANK, productId: s(productId) })
    setShares(h?.shares.map((x) => ({ who: x.productId ? `p${x.productId}` : `c${x.customerId}`, percent: String(x.percent) })) ?? [])
    // Only when it opens: the page may load its record again while somebody is typing here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("hosting", open, { f, shares }, (k) => { setF(k.f); setShares(k.shares) })
  const set = (x: Partial<typeof BLANK>) => setF((o) => ({ ...o, ...x }))
  const own = companyCurrency().code, codes = [...new Set([...ORG_CURRENCIES.map((c) => c.code as string), f.currency])].filter((c) => c && c !== own)
  const problem = shareProblem(shares.filter((r) => r.who[0] !== "c")) ?? shareProblem(shares.filter((r) => r.who[0] === "c"))
  const save = async () => {
    setBusy(true)
    try {
      const r = await saveHosting(hosting?.hostingId ?? null, { ...f, productId: num(f.productId), customerId: num(f.customerId), staffId: num(f.staffId), price: num(f.price), sellPrice: f.sellPrice, renewalDate: f.renewalDate || null, backupCheckDays: num(f.backupCheckDays), shares: sharesOut(shares) })
      toast({ title: "Saved" }); onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader><FormDialogTitle icon={Server} color="purple">{hosting ? "Change this service" : "Add a server, domain or tool"}</FormDialogTitle><DialogDescription>What you pay for to keep your software running. You are warned before it renews.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <F label="Name" className="col-span-2"><Input id="ho-name" placeholder="e.g. schoolpro.com or Main server" value={f.name} onChange={(e) => set({ name: e.target.value })} /></F>
          <F label="What it is"><NativeSelect id="ho-kind" value={f.kind} onChange={(kind) => set({ kind })}>{HOSTING_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
          <F label="Provider"><Input id="ho-provider" placeholder="e.g. Hetzner" value={f.provider} onChange={(e) => set({ provider: e.target.value })} /></F>
          <F label="Plan"><Input value={f.plan} onChange={(e) => set({ plan: e.target.value })} /></F>
          <F label="Website"><Input type="url" placeholder="https://" value={f.webUrl} onChange={(e) => set({ webUrl: e.target.value })} /></F>
          <F label="For product"><AddSelect add="product" id="ho-product" value={f.productId} onChange={(productId) => set({ productId })}><option value="">Not one product</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
          <F label="Belongs to customer"><AddSelect add="customer" value={f.customerId} onChange={(customerId) => set({ customerId })}><option value="">No, it is ours</option>{lookups?.clients.map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</AddSelect></F>
          <F label="Paid"><NativeSelect value={f.per} onChange={(per) => set({ per })}>{HOSTING_PER.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
          <div className="grid grid-cols-[1fr_90px] gap-2"><F label="Price"><Input id="ho-price" type="number" min="0" step="0.01" value={f.price} onChange={(e) => set({ price: e.target.value })} /></F>
            <F label="Money"><NativeSelect value={f.currency} onChange={(currency) => set({ currency })}><option value="">{own}</option>{codes.map((c) => <option key={c}>{c}</option>)}</NativeSelect></F></div>
          <F label="Next renewal"><Input id="ho-renewal" type="date" value={f.renewalDate} onChange={(e) => set({ renewalDate: e.target.value })} /></F>
          <F label="Who looks after it"><AddSelect add="staff" value={f.staffId} onChange={(staffId) => set({ staffId })}><option value="">Nobody yet</option>{lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}</AddSelect></F>
          <label className="col-span-2 flex items-center gap-2 text-sm"><Checkbox checked={f.renewsItself} onCheckedChange={(x) => set({ renewsItself: !!x })} /> The provider renews it and takes the money by itself</label>
          <label className="col-span-2 flex items-center gap-2 text-sm"><Checkbox id="ho-forsale" checked={f.forSale} onCheckedChange={(x) => set({ forSale: !!x })} /> We want to sell it to customers</label>
          {f.forSale && <F label="Selling price"><Input id="ho-sellprice" type="number" min="0" step="0.01" value={f.sellPrice} onChange={(e) => set({ sellPrice: e.target.value })} /></F>}
          <F label="Where the login is kept (never write the password here)" className="col-span-2"><Input id="ho-login" placeholder="e.g. In the password manager, Ama has it" value={f.loginPlace} onChange={(e) => set({ loginPlace: e.target.value })} /></F>
          <F label="Backed up"><NativeSelect id="ho-backup" value={f.backupEvery} onChange={(backupEvery) => set({ backupEvery })}><option value="">No backup</option>{BACKUP_EVERY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
          {f.backupEvery && <F label="Check that it works every (days)"><Input type="number" min="1" max="365" value={f.backupCheckDays} onChange={(e) => set({ backupCheckDays: e.target.value })} /></F>}
          <div className="col-span-2 space-y-2">
            <p className="text-xs font-medium text-slate-600">Share the cost</p>
            <p className="text-xs text-slate-500">Only when several products or customers use it. Without shares, the whole cost goes to the product and customer above. Products and customers are counted apart, each up to 100%.</p>
            {shares.map((r, i) => <div key={i} className="flex items-center gap-2">
              <div className="min-w-0 flex-1"><AddSelect add={["product", "customer"]} asValue={(k, id) => `${k === "product" ? "p" : "c"}${id}`} id={`ho-share-${i}`} value={r.who} onChange={(who) => setShares(shares.map((x, k) => (k === i ? { ...x, who } : x)))}><option value="">Choose a product or customer</option>
                <optgroup label="Products">{lookups?.products.map((p) => <option key={p.productId} value={`p${p.productId}`}>{p.name}</option>)}</optgroup><optgroup label="Customers">{lookups?.clients.map((c) => <option key={c.customerId} value={`c${c.customerId}`}>{c.name}</option>)}</optgroup></AddSelect></div>
              <Input aria-label="Percent" className="w-20" type="number" min="0" max="100" value={r.percent} onChange={(e) => setShares(shares.map((x, k) => (k === i ? { ...x, percent: e.target.value } : x)))} /><span className="text-sm text-slate-600">%</span>
              <Button size="icon" variant="ghost" title="Remove this share" onClick={() => setShares(shares.filter((_, k) => k !== i))}><X className="h-4 w-4" /></Button></div>)}
            {problem && <p className="text-xs text-rose-700">{problem}</p>}
            <Button id="ho-add-share" size="sm" variant="outline" onClick={() => setShares([...shares, { who: "", percent: "" }])}><Plus className="h-4 w-4" /> Add a share</Button>
          </div>
          <F label="Notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></F>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="ho-save" className={PRIMARY} disabled={busy || !f.name.trim() || !!problem} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
