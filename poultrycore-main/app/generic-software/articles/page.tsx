"use client"

// Help articles (migration 735): how-to answers by product, for the team to read out or copy to a
// client. A draft is being written; a published one is ready to use.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import { BookOpen, ChevronDown, Copy, Loader2, Pencil, PlusCircle, Save, Search, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, F, fmtMoment, Loading, NativeSelect, Pill, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AddSelect } from "@/components/generic/software/quick-add"
import { deleteHelpArticle, getHelpArticles, saveHelpArticle, type HelpArticle } from "@/lib/api/generic-software"
import { cn } from "@/lib/utils"

interface Form { articleId: number | null; title: string; body: string; productId: string; isPublished: boolean }

export default function HelpArticlesPage() {
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [items, setItems] = useState<HelpArticle[] | null>(null)
  const [failed, setFailed] = useState("")
  const [find, setFind] = useState("")
  const [product, setProduct] = useState("")
  const [form, setForm] = useState<Form | null>(null)
  useKeptState("article", form, setForm)
  const [remove, setRemove] = useState<HelpArticle | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => { getHelpArticles().then((a) => { setItems(a); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the articles")) }, [])
  useEffect(() => { load() }, [load])
  const q = find.trim().toLowerCase()
  const shown = (items ?? []).filter((a) => (!product || String(a.productId ?? "") === product) && (!q || `${a.title} ${a.body}`.toLowerCase().includes(q)))

  const save = async () => {
    if (!form) return
    setBusy(true)
    try { await saveHelpArticle({ ...form, productId: form.productId ? Number(form.productId) : null }); toast({ title: "Article saved" }); setForm(null); load() }
    catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  const copy = async (a: HelpArticle) => {
    try { await navigator.clipboard.writeText(`${a.title}\n\n${a.body}`); toast({ title: "Copied. Paste it to the customer." }) }
    catch { toast({ title: "Could not copy", description: "Select the text and copy it by hand.", variant: "destructive" }) }
  }

  return (
    <SoftwareShell title="Help articles" subtitle="Answers your team gives often. Copy one and send it to the customer."
      actions={rights.addClients && <Button id="new-article" className={PRIMARY} onClick={() => setForm({ articleId: null, title: "", body: "", productId: "", isPublished: true })}><PlusCircle className="h-4 w-4" /> Write an article</Button>}>
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[200px] flex-1"><Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" /><Input className="bg-white pl-8" placeholder="Find an answer" value={find} onChange={(e) => setFind(e.target.value)} /></div>
        <NativeSelect className="w-auto max-w-[200px]" value={product} onChange={setProduct}><option value="">All products</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</NativeSelect>
      </div>
      {failed ? <Card><p className="text-sm text-rose-700">{failed}</p><Button variant="outline" onClick={load}>Try again</Button></Card>
        : items === null ? <Loading />
        : items.length === 0 ? <Card title="No articles yet"><p className="text-sm text-slate-600">Write down the answer to a question you get every week, such as how to reset a password.</p></Card>
        : shown.length === 0 ? <p className="text-sm text-slate-500">No article matches.</p>
        : (
          <div className="divide-y rounded-lg border bg-white">
            {shown.map((a) => (
              <details key={a.articleId} className="group px-4 py-3">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm">
                  <ChevronDown className="h-4 w-4 text-slate-400 transition group-open:rotate-180" />
                  <span className="min-w-[160px] flex-1 font-medium text-slate-900">{a.title}</span>
                  {a.productName && <span className="text-slate-500">{a.productName}</span>}
                  {!a.isPublished && <Pill tone="bg-amber-100 text-amber-800">Draft</Pill>}
                </summary>
                <div className="space-y-3 pl-6 pt-2">
                  <p className="max-w-prose whitespace-pre-wrap break-words text-sm text-slate-800">{a.body}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => copy(a)}><Copy className="h-4 w-4" /> Copy</Button>
                    {rights.editClients && <Button size="sm" variant="outline" onClick={() => setForm({ articleId: a.articleId, title: a.title, body: a.body, productId: String(a.productId ?? ""), isPublished: a.isPublished })}><Pencil className="h-4 w-4" /> Change</Button>}
                    {rights.deleteClients && <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => setRemove(a)}><Trash2 className="h-4 w-4" /> Delete</Button>}
                    <span className="text-xs text-slate-500">Last changed {fmtMoment(a.updatedAt)}{a.updatedBy ? ` by ${a.updatedBy}` : ""}</span>
                  </div>
                </div>
              </details>
            ))}
          </div>
        )}
      <ConfirmDeleteDialog open={!!remove} onOpenChange={(o) => !o && setRemove(null)} itemLabel={remove?.title} onConfirm={() => deleteHelpArticle(remove!.articleId)} onSuccess={() => { setRemove(null); load() }} />
      <Dialog open={!!form} onOpenChange={(o) => !o && !busy && setForm(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
          <DialogHeader><FormDialogTitle icon={BookOpen} color="purple">{form?.articleId ? "Change the article" : "Write an article"}</FormDialogTitle><DialogDescription>Write it as you would tell the customer, step by step.</DialogDescription></DialogHeader>
          {form && <>
            <F label="Title"><Input id="ar-title" placeholder="e.g. How to reset a password" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></F>
            <F label="The answer"><Textarea id="ar-body" rows={8} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></F>
            <F label="Product"><AddSelect add="product" value={form.productId} onChange={(productId) => setForm({ ...form, productId })}><option value="">For every product</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={form.isPublished} onCheckedChange={(v) => setForm({ ...form, isPublished: !!v })} /> Ready to use (leave empty while it is a draft)</label>
            <FormDialogFooter onCancel={() => setForm(null)} cancelDisabled={busy}>
              <Button id="ar-save" className={PRIMARY} disabled={busy || !form.title.trim() || !form.body.trim()} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
            </FormDialogFooter>
          </>}
        </DialogContent>
      </Dialog>
    </SoftwareShell>
  )
}
