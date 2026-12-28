"use client"

// Agreements (migration 736): with clients and other parties, and, for people who may see Staff,
// with staff and contractors. Also the templates they start from.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import { useRouter } from "next/navigation"
import { Pencil, Plus, PlusCircle, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Card, Loading, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AgreementRows, Failed, Views } from "@/components/generic/software/lifecycle-bits"
import { AgreementDialog, TemplateDialog } from "@/components/generic/software/agreement-dialog"
import { deleteAgreementTemplate, getAgreements, getAgreementTemplates, type Agreement, type AgreementTemplate } from "@/lib/api/generic-software-lifecycle"
import { agreementTypeName } from "@/lib/generic/software-lifecycle"

type View = "current" | "attention" | "drafts" | "closed" | "templates"
const MATCH: Record<Exclude<View, "templates">, (a: Agreement) => boolean> = {
  current: (a) => a.stage === "Active" || a.stage === "Signed", attention: (a) => !!a.alert, drafts: (a) => a.stage === "Draft" || a.stage === "Sent", closed: (a) => a.stage === "Ended" || a.stage === "Cancelled",
}

export default function AgreementsPage() {
  const router = useRouter()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [staff, setStaff] = useState(false)
  const [list, setList] = useState<Agreement[] | null>(null)
  const [templates, setTemplates] = useState<AgreementTemplate[]>([])
  const [failed, setFailed] = useState("")
  const [view, setView] = useState<View>("current")
  const [search, setSearch] = useState("")
  const [adding, setAdding] = useState(false)
  useKeptState("page:adding", adding, setAdding)
  const [template, setTemplate] = useState<null | { t: AgreementTemplate | null }>(null)
  const [remove, setRemove] = useState<AgreementTemplate | null>(null)

  useEffect(() => { if (new URLSearchParams(window.location.search).get("side") === "staff") setStaff(true) }, [])
  const load = useCallback(async () => {
    setList(null)
    try { const [a, t] = await Promise.all([getAgreements(staff), getAgreementTemplates(staff)]); setList(a); setTemplates(t); setFailed("") }
    catch (e: any) { setFailed(e?.message ?? "Could not load the agreements") }
  }, [staff])
  useEffect(() => { load() }, [load])

  const add = staff ? rights.addStaff : rights.addClients, edit = staff ? rights.editStaff : rights.editClients, del = staff ? rights.deleteStaff : rights.deleteClients
  const shown = useMemo(() => {
    if (!list || view === "templates") return []
    const q = search.trim().toLowerCase()
    return list.filter(MATCH[view]).filter((a) => !q || [a.number, a.title, a.party, a.productName].some((x) => x?.toLowerCase().includes(q)))
  }, [list, view, search])
  const count = (v: Exclude<View, "templates">) => list?.filter(MATCH[v]).length

  return (
    <SoftwareShell title="Agreements" subtitle="What you and your customers promised each other, and when it ends."
      actions={add && <Button id="ag-new" className={PRIMARY} onClick={() => setAdding(true)}><PlusCircle className="h-4 w-4" /> New agreement</Button>}>
      {rights.seeStaff && <Views value={staff ? "staff" : "clients"} onChange={(k) => setStaff(k === "staff")} views={[{ key: "clients", label: "With customers and others" }, { key: "staff", label: "With staff" }]} />}
      {failed ? <Failed message={failed} onRetry={load} /> : !list ? <Loading /> : <>
        <div className="flex flex-wrap items-center gap-2">
          <Views value={view} onChange={setView} views={[{ key: "current", label: "Signed", count: count("current") }, { key: "attention", label: "Need attention", count: count("attention") }, { key: "drafts", label: "Not signed yet", count: count("drafts") }, { key: "closed", label: "Closed", count: count("closed") }, { key: "templates", label: "Templates" }]} />
          {view !== "templates" && <Input aria-label="Search" className="w-full bg-white sm:w-64" placeholder="Name, title or number" value={search} onChange={(e) => setSearch(e.target.value)} />}
        </div>
        {view === "templates" ? (
          <Card title="Templates" actions={add && <Button id="tp-new" size="sm" variant="outline" onClick={() => setTemplate({ t: null })}><Plus className="h-4 w-4" /> New template</Button>}>
            {templates.length === 0 ? <p className="text-sm text-slate-500">Save the words you use often, once. Names and dates are filled in for you.</p> : (
              <ul className="divide-y text-sm">{templates.map((t) => (
                <li key={t.templateId} className="flex items-start gap-2 py-2.5"><div className="min-w-0 flex-1"><div className="font-medium text-slate-900">{t.name}</div><div className="text-slate-600">{[agreementTypeName(t.type), t.months ? `${t.months} months` : "no end", t.renews && "renews by itself", t.noticeDays > 0 && `${t.noticeDays} days’ notice`].filter(Boolean).join(", ")}</div></div>
                  {edit && <Button size="icon" variant="ghost" title={`Change ${t.name}`} onClick={() => setTemplate({ t })}><Pencil className="h-4 w-4" /></Button>}
                  {del && <Button size="icon" variant="ghost" title={`Delete ${t.name}`} onClick={() => setRemove(t)}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}</li>))}</ul>
            )}
          </Card>
        ) : <Card>{shown.length === 0 ? <p className="text-sm text-slate-500">{search ? "Nothing matches your search." : view === "attention" ? "No end or notice date is near." : "None here yet."}</p> : <AgreementRows list={shown} />}</Card>}
      </>}
      <AgreementDialog open={adding} onClose={() => setAdding(false)} lookups={lookups} staff={staff} onSaved={(id) => { setAdding(false); router.push(`/generic-software/agreements/${id}${staff ? "?side=staff" : ""}`) }} />
      <TemplateDialog open={!!template} template={template?.t ?? null} staff={staff} onClose={() => setTemplate(null)} onSaved={() => { setTemplate(null); load() }} />
      <ConfirmDeleteDialog open={!!remove} onOpenChange={(o) => !o && setRemove(null)} title={`Delete ${remove?.name ?? ""}?`} onConfirm={() => deleteAgreementTemplate(staff, remove!.templateId)} onSuccess={() => { setRemove(null); load() }} />
    </SoftwareShell>
  )
}
