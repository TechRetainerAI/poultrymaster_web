"use client"

// Budget phase 4 (667): the plain-English summary at the top of the tab, and
// saving a budget version as a company template (with the list of templates,
// so old ones can be removed).

import { useEffect, useMemo, useState } from "react"
import { BookmarkPlus, Loader2, MessageSquareText, Trash2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import {
  deleteBudgetTemplate, getBudgetStarts, saveBudgetTemplate, type BudgetStarts, type ProjectBudgetOverview,
} from "@/lib/api/generic-projects"
import { budgetWarnings, cashRunway, forecastAtCompletion, summarizeBudget } from "@/lib/generic-projects/budget-intelligence"

export function BudgetSummaryText({ o }: { o: ProjectBudgetOverview }) {
  const fmt = useFmt()
  const sentences = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10)
    const f = forecastAtCompletion(o, today)
    return summarizeBudget(o, f, budgetWarnings(o, f, today, fmt), cashRunway(o, today), fmt)
  }, [o, fmt])
  if (!sentences.length) return null
  return (
    <Card>
      <CardContent className="flex gap-3 p-4">
        <MessageSquareText className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
        <div className="space-y-1 text-sm text-slate-800">
          {sentences.map((s, i) => <p key={i} className={cn(i === 0 && "font-medium")}>{s}</p>)}
        </div>
      </CardContent>
    </Card>
  )
}

export function SaveTemplateDialog({ projectId, version, onClose }: { projectId: number; version: number; onClose: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [starts, setStarts] = useState<BudgetStarts | null>(null)
  useEffect(() => { getBudgetStarts(projectId).then(setStarts).catch(() => setStarts(null)) }, [projectId])

  const save = async () => {
    setBusy("save")
    try {
      await saveBudgetTemplate(projectId, version, name.trim(), description.trim() || undefined)
      toast({ title: `Template "${name.trim()}" saved`, description: "Choose it under Start from when setting another project's budget." })
      onClose()
    } catch (e: any) {
      toast({ title: "Could not save the template", description: e?.message, variant: "destructive" })
    } finally { setBusy(null) }
  }
  const remove = async (id: number, n: string) => {
    if (!window.confirm(`Remove the template "${n}"? Budgets already made from it are not changed.`)) return
    setBusy(`del${id}`)
    try {
      await deleteBudgetTemplate(id)
      setStarts((s) => s && { ...s, templates: s.templates.filter((t) => t.templateId !== id) })
    } catch (e: any) {
      toast({ title: "Could not remove it", description: e?.message, variant: "destructive" })
    } finally { setBusy(null) }
  }

  return (
    <Dialog open onOpenChange={(x) => !x && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
        <DialogHeader>
          <FormDialogTitle icon={BookmarkPlus} color="blue">Save version {version} as a template</FormDialogTitle>
          <DialogDescription>
            Keeps its amounts and line items for the whole company, not the spread over time.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="tpl-name">Name *</Label>
            <Input id="tpl-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="e.g. 3-bedroom house" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="tpl-desc">Description</Label>
            <Input id="tpl-desc" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
          </div>
          {starts && starts.templates.length > 0 && (
            <div className="space-y-1">
              <div className="text-xs font-medium uppercase text-slate-500">Templates you have</div>
              {starts.templates.map((t) => (
                <div key={t.templateId} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm">
                  <span className="min-w-0 flex-1 truncate">{t.name}</span>
                  <span className="tabular-nums text-slate-500">{fmt(Number(t.costTotal ?? 0))}</span>
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-slate-400 hover:text-rose-600"
                          aria-label={`Remove template ${t.name}`} disabled={!!busy} onClick={() => remove(t.templateId, t.name)}>
                    {busy === `del${t.templateId}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
        <FormDialogFooter onCancel={onClose}>
          <Button className={FORM_DIALOG_PRIMARY.blue} disabled={!name.trim() || !!busy} onClick={save}>
            {busy === "save" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save template
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
