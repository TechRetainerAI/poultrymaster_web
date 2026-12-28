"use client"

// The employees who take care of a software, one of them the lead (migration 753). Nothing is divided
// between them here: it only says who is responsible.

import { useEffect, useState } from "react"
import { Loader2, Save, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { TeamPicker } from "@/components/generic/software/team-picker"
import { Card, PRIMARY } from "@/components/generic/software/software-shell"
import { saveProductTeam, type SoftwareLookups, type SoftwareProduct } from "@/lib/api/generic-software"
import { NO_TEAM, teamOf } from "@/lib/generic/software-team"
import { useKeptForm, useKeptState } from "@/lib/generic/form-return"
import { cn } from "@/lib/utils"

export function TeamCard({ product, lookups, canEdit, onSaved }: { product: SoftwareProduct; lookups: SoftwareLookups | null; canEdit: boolean; onSaved: () => void }) {
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  useKeptState("page:team", open, setOpen)
  const [f, setF] = useState(NO_TEAM)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setF(teamOf(product.team))
    // Only when it opens: the page may load its record again while somebody is choosing here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("team", open, f, setF)
  const save = async () => {
    setBusy(true)
    try { await saveProductTeam(product.productId, { staffIds: f.ids, leadId: f.lead }); toast({ title: "Team saved" }); setOpen(false); onSaved() }
    catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Card title="Team" actions={canEdit && <Button id="team-edit" size="sm" variant="outline" onClick={() => setOpen(true)}><Users className="h-4 w-4" /> {product.team.length ? "Change the team" : "Choose the team"}</Button>}>
      {product.team.length === 0 ? <p className="text-sm text-slate-500">Nobody is chosen yet. Choose the employees who work on this software.</p>
        : <ul id="team-list" className="flex flex-wrap gap-2 text-sm">{product.team.map((t) => <li key={t.staffId} className={cn("rounded-md border px-3 py-1.5", t.isLead && "border-violet-300 bg-violet-50 font-medium text-violet-900")}>{t.name}{t.isLead && ", team lead"}</li>)}</ul>}
      <Dialog open={open} onOpenChange={(o) => !o && !busy && setOpen(false)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-xl")}>
          <DialogHeader><FormDialogTitle icon={Users} color="purple">Who works on {product.name}?</FormDialogTitle><DialogDescription>Choose the employees, then mark one of them as the team lead.</DialogDescription></DialogHeader>
          <TeamPicker value={f} onChange={setF} staff={lookups?.staff} team={product.team} />
          <FormDialogFooter onCancel={() => setOpen(false)} cancelDisabled={busy}><Button id="team-save" className={PRIMARY} disabled={busy} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
