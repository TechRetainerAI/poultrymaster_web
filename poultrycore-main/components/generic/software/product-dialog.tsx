"use client"

// Add / change a software product (migration 735), and its logo.

import { useEffect, useState } from "react"
import { Laptop, Loader2, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PictureButton, PRIMARY } from "@/components/generic/software/software-shell"
import { saveSoftwareProduct, type SoftwareLookups, type SoftwareProduct } from "@/lib/api/generic-software"
import { PRODUCT_STAGES, PRODUCT_TYPES } from "@/lib/generic/software"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { cn } from "@/lib/utils"

export function ProductLogo({ url, name }: { url: string | null; name: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (url) return <img src={toReceiptViewUrl(url) ?? ""} alt={`${name} logo`} className="h-11 w-11 shrink-0 rounded-md border object-contain" />
  return <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-violet-100 font-semibold text-violet-800">{name.slice(0, 1).toUpperCase()}</span>
}

const BLANK = { name: "", code: "", description: "", category: "", logoUrl: null as string | null, type: "WebApp", stage: "Live", currentVersion: "", ownerStaffId: "", websiteUrl: "", docsUrl: "", codeUrl: "" }

export function ProductDialog({ open, onClose, onSaved, lookups, product }: {
  open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; product?: SoftwareProduct | null
}) {
  const { toast } = useToast()
  const [f, setF] = useState(BLANK)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setF(product ? {
      name: product.name, code: product.code ?? "", description: product.description ?? "", category: product.category ?? "", logoUrl: product.logoUrl, type: product.type, stage: product.stage,
      currentVersion: product.currentVersion ?? "", ownerStaffId: String(product.ownerStaffId ?? ""), websiteUrl: product.websiteUrl ?? "", docsUrl: product.docsUrl ?? "", codeUrl: product.codeUrl ?? "",
    } : BLANK)
  }, [open, product])
  const text = (k: keyof typeof BLANK) => ({ value: f[k] ?? "", onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })

  const save = async () => {
    setBusy(true)
    try {
      const r = await saveSoftwareProduct({ ...f, productId: product?.productId ?? null, ownerStaffId: f.ownerStaffId ? Number(f.ownerStaffId) : null })
      toast({ title: product ? "Product saved" : "Product added" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={Laptop} color="purple">{product ? `Change ${product.name}` : "Add a product"}</FormDialogTitle>
          <DialogDescription>Only the name is needed. The rest can come later.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Name"><Input id="sp-name" placeholder="e.g. School Manager" {...text("name")} /></F>
          <F label="Short code"><Input placeholder="e.g. SM" {...text("code")} /></F>
          <F label="What it does" className="sm:col-span-2"><Textarea rows={2} {...text("description")} /></F>
          <F label="Type"><NativeSelect value={f.type} onChange={(v) => setF({ ...f, type: v })}>{PRODUCT_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
          <F label="Stage"><NativeSelect value={f.stage} onChange={(v) => setF({ ...f, stage: v })}>{PRODUCT_STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
          <F label="Category"><Input placeholder="e.g. Education" {...text("category")} /></F>
          <F label="Current version" hint="Customers on another version are marked"><Input id="sp-version" placeholder="e.g. 2.4.1" {...text("currentVersion")} /></F>
          <F label="Who looks after it">
            <NativeSelect value={f.ownerStaffId} onChange={(v) => setF({ ...f, ownerStaffId: v })}>
              <option value="">Nobody yet</option>
              {lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}
            </NativeSelect>
          </F>
          <F label="Website"><Input inputMode="url" placeholder="schoolmanager.com" {...text("websiteUrl")} /></F>
          <F label="User guide"><Input inputMode="url" placeholder="docs.schoolmanager.com" {...text("docsUrl")} /></F>
          <F label="Where the code is"><Input inputMode="url" placeholder="github.com/you/school" {...text("codeUrl")} /></F>
          <div className="flex items-center gap-3 sm:col-span-2">
            <ProductLogo url={f.logoUrl} name={f.name || "?"} />
            <PictureButton multiple={false} label={f.logoUrl ? "Change the logo" : "Add a logo"} onAdded={([p]) => setF((x) => ({ ...x, logoUrl: p }))} />
            {f.logoUrl && <Button variant="ghost" onClick={() => setF({ ...f, logoUrl: null })}>Remove</Button>}
          </div>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          <Button id="sp-save" className={PRIMARY} disabled={busy || !f.name.trim()} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
