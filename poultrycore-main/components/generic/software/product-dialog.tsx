"use client"

// Add / change a software product (migration 735), and its logo.

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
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
import { FormSection } from "@/components/ui/form-section"
import { TeamPicker } from "@/components/generic/software/team-picker"
import { NO_TEAM, teamOf, type TeamChoice } from "@/lib/generic/software-team"
import { cn } from "@/lib/utils"

export function ProductLogo({ url, name }: { url: string | null; name: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (url) return <img src={toReceiptViewUrl(url) ?? ""} alt={`${name} logo`} className="h-11 w-11 shrink-0 rounded-md border object-contain" />
  return <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-violet-100 font-semibold text-violet-800">{name.slice(0, 1).toUpperCase()}</span>
}

const BLANK = { name: "", code: "", description: "", category: "", logoUrl: null as string | null, type: "WebApp", stage: "Live", currentVersion: "", team: NO_TEAM as TeamChoice, price: "", websiteUrl: "", docsUrl: "", codeUrl: "" }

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
      currentVersion: product.currentVersion ?? "", team: teamOf(product.team), price: String(product.price ?? ""), websiteUrl: product.websiteUrl ?? "", docsUrl: product.docsUrl ?? "", codeUrl: product.codeUrl ?? "",
    } : BLANK)
    // Only when it opens: the page may load its record again while somebody is typing here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("product", open, f, setF)
  const text = (k: Exclude<keyof typeof BLANK, "team">) => ({ value: f[k] ?? "", onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })

  const save = async () => {
    setBusy(true)
    try {
      const { team, ...rest } = f
      const r = await saveSoftwareProduct({ ...rest, productId: product?.productId ?? null, staffIds: team.ids, leadId: team.lead, ownerStaffId: team.lead })
      toast({ title: product ? "Product saved" : "Product added" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-5xl")}>
        <DialogHeader>
          <FormDialogTitle icon={Laptop} color="purple">{product ? `Change ${product.name}` : "Add a product"}</FormDialogTitle>
          <DialogDescription>Only the name is needed. The rest can come later.</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-5">
          <div className="min-w-0 space-y-4 lg:col-span-3">
            <FormSection title="About the software" color="purple" columns={1}>
              <div className="flex flex-wrap items-center gap-3">
                <ProductLogo url={f.logoUrl} name={f.name || "?"} />
                <PictureButton multiple={false} label={f.logoUrl ? "Change the logo" : "Add a logo"} onAdded={([p]) => setF((x) => ({ ...x, logoUrl: p }))} />
                {f.logoUrl && <Button variant="ghost" onClick={() => setF({ ...f, logoUrl: null })}>Remove</Button>}
              </div>
              <div className="grid gap-3 sm:grid-cols-6">
                <F label="Name *" className="sm:col-span-4"><Input id="sp-name" placeholder="e.g. School Manager" {...text("name")} /></F>
                <F label="Short code" className="sm:col-span-2"><Input placeholder="e.g. SM" {...text("code")} /></F>
                <F label="What it does" className="sm:col-span-6"><Textarea rows={2} {...text("description")} /></F>
                <F label="Type" className="sm:col-span-2"><NativeSelect value={f.type} onChange={(v) => setF({ ...f, type: v })}>{PRODUCT_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
                <F label="Stage" className="sm:col-span-2"><NativeSelect value={f.stage} onChange={(v) => setF({ ...f, stage: v })}>{PRODUCT_STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
                <F label="Category" className="sm:col-span-2"><Input placeholder="e.g. Education" {...text("category")} /></F>
                <F label="Price" className="sm:col-span-3" hint="What you sell it for, once. Plans have their own price"><Input id="sp-price" type="number" min="0" step="0.01" {...text("price")} /></F>
                <F label="Current version" className="sm:col-span-3" hint="Customers on another version are marked"><Input id="sp-version" placeholder="e.g. 2.4.1" {...text("currentVersion")} /></F>
              </div>
            </FormSection>
            <FormSection title="Links" color="purple" columns={3} stackOnMobile>
              <F label="Website"><Input inputMode="url" placeholder="schoolmanager.com" {...text("websiteUrl")} /></F>
              <F label="User guide"><Input inputMode="url" placeholder="docs.schoolmanager.com" {...text("docsUrl")} /></F>
              <F label="Where the code is"><Input inputMode="url" placeholder="github.com/you/school" {...text("codeUrl")} /></F>
            </FormSection>
          </div>
          <div className="min-w-0 lg:col-span-2">
            <FormSection title="The team" color="purple" columns={1}>
              <TeamPicker value={f.team} onChange={(change) => setF((x) => ({ ...x, team: change(x.team) }))} staff={lookups?.staff} team={product?.team} />
            </FormSection>
          </div>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          <Button id="sp-save" className={PRIMARY} disabled={busy || !f.name.trim()} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
