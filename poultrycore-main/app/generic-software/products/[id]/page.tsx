"use client"

// One software product (migration 735): modules, features, what each existing plan includes,
// the clients who use it (and who is on an old version), and its open tickets.
// A plan's name, price and billing belong to the existing Plans page and are only shown here.

import { useCallback, useEffect, useState } from "react"
import { useAsked } from "@/hooks/use-asked"
import { useKeptState } from "@/lib/generic/form-return"
import { useListsChanged } from "@/lib/generic/software-lists"
import { productGaps } from "@/lib/generic/software-quick-add"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Archive, ArchiveRestore, Check, ExternalLink, KanbanSquare, Layers, PlusCircle, Loader2, Package, Pencil, Plus, Save, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, F, Loading, NativeSelect, Pill, PRIMARY, SoftwareShell, TicketRows, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AddSelect, IncompleteNote } from "@/components/generic/software/quick-add"
import { TeamCard } from "@/components/generic/software/team-card"
import { ProductMoney } from "@/components/generic/software/product-money"
import { RunningCard } from "@/components/generic/software/running-bits"
import { ProductDialog, ProductLogo } from "@/components/generic/software/product-dialog"
import { LeadDialog } from "@/components/generic/software/lead-dialog"
import { DemoRows, LeadRows, useSalesLookups } from "@/components/generic/software/sales-bits"
import { getLeads, type Lead } from "@/lib/api/generic-software-sales"
import { isOpenLead } from "@/lib/generic/software-sales"
import { TargetsEditor } from "@/components/generic/software/targets-editor"
import {
  archiveSoftwareProduct, deleteProductPart, deleteSoftwareProduct, getSoftwareProduct, getSoftwareSettings, removeProductPlan, saveProductPart, saveProductPlan,
  type PartKind, type SoftwareProductDetail,
} from "@/lib/api/generic-software"
import { LIMITS, PRODUCT_STAGES, PRODUCT_TYPES, productStatusName, safeUrl, wordFor, type Targets } from "@/lib/generic/software"
import { fmtMoney } from "@/lib/currency"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

interface PlanForm { serviceId: string; isNew: boolean; featureIds: number[]; moduleIds: number[]; limits: Record<string, string>; targets: Targets | null }

export default function SoftwareProductPage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [p, setP] = useState<SoftwareProductDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [removing, setRemoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState<PlanForm | null>(null)
  useKeptState("plan", plan, setPlan)

  const load = useCallback(() => getSoftwareProduct(id).then((x) => { setP(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the product")), [id])
  useEffect(() => { load() }, [load])
  const { sales } = useSalesLookups()
  const [leads, setLeads] = useState<Lead[]>([])
  const [offering, setOffering] = useState(false)
  useKeptState("page:offering", offering, setOffering)
  const loadLeads = useCallback(() => { getLeads(30).then((all) => setLeads(all.filter((l) => l.productId === id && isOpenLead(l.stage)))).catch(() => setLeads([])) }, [id])
  useEffect(() => { if (rights.seeClients) loadLeads() }, [rights.seeClients, loadLeads])
  useListsChanged(load)
  useAsked("edit", !!p && rights.editProducts, () => setEditing(true))

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await action(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }

  if (failed) return <SoftwareShell title="Software product"><Card><p className="text-sm text-rose-700">{failed}</p><Button variant="outline" onClick={load}>Try again</Button></Card></SoftwareShell>
  if (!p) return <SoftwareShell title="Software product"><Loading /></SoftwareShell>

  const edit = rights.editProducts
  const links = ([["Website", p.websiteUrl], ["User guide", p.docsUrl], ["Code", p.codeUrl]] as const).filter(([, u]) => safeUrl(u))
  const freePlans = (lookups?.plans ?? []).filter((x) => !p.planDetails.some((d) => d.serviceId === x.serviceId))
  const behind = p.clientList.filter((c) => c.behind && c.status !== "Stopped").length

  return (
    <SoftwareShell title={p.name}
      subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><Pill tone="bg-slate-100 text-slate-700">{p.isArchived ? "Archived" : wordFor(PRODUCT_STAGES, p.stage)}</Pill>{wordFor(PRODUCT_TYPES, p.type)}{p.currentVersion && <span>Version {p.currentVersion}</span>}</span>}
      actions={<>
        {rights.seeWork && <><Button variant="outline" asChild><Link href={`/generic-software/board?product=${p.productId}`}><KanbanSquare className="h-4 w-4" /> Board</Link></Button><Button variant="outline" asChild><Link href={`/generic-software/releases?product=${p.productId}`}><Package className="h-4 w-4" /> Releases</Link></Button></>}
        {edit && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {edit && <Button variant="outline" disabled={busy} onClick={() => run(() => archiveSoftwareProduct(id, !p.isArchived), p.isArchived ? "Back in use" : "Archived")}>{p.isArchived ? <><ArchiveRestore className="h-4 w-4" /> Use again</> : <><Archive className="h-4 w-4" /> Archive</>}</Button>}
        {rights.deleteProducts && <Button variant="outline" className="text-rose-700" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4" /> Delete</Button>}
      </>}>

      {!p.isArchived && <IncompleteNote gaps={productGaps(p)} onComplete={edit ? () => setEditing(true) : undefined} />}
      <Card>
        <div className="flex flex-wrap items-start gap-4">
          <ProductLogo url={p.logoUrl} name={p.name} />
          <div className="min-w-[200px] flex-1 space-y-1 text-sm text-slate-700">
            <p className="whitespace-pre-wrap break-words">{p.description || "No description yet."}</p>
            <p className="text-slate-500">{[p.code && `Code ${p.code}`, p.category, p.price != null && `Price ${fmtMoney(p.price)}`].filter(Boolean).join(", ")}</p>
            <div className="flex flex-wrap gap-3">{links.map(([l, u]) => <a key={l} href={safeUrl(u)!} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-violet-700 hover:underline">{l} <ExternalLink className="h-3.5 w-3.5" /></a>)}</div>
          </div>
        </div>
      </Card>

      <TeamCard product={p} lookups={lookups} canEdit={edit} onSaved={load} />
      <ProductMoney productId={id} lookups={lookups} canBuy={!p.isArchived} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Parts title="Modules" hint="The big parts, e.g. Fees, Exams, Payroll. Tickets can name one." kind="modules" productId={id} canEdit={edit} canDelete={rights.deleteProducts} run={run}
          items={p.modules.map((m) => ({ id: m.moduleId, name: m.name }))} />
        <Parts title="Features" hint="What a customer can do with it. Tick them per plan below." kind="features" productId={id} canEdit={edit} canDelete={rights.deleteProducts} run={run}
          items={p.features.map((f) => ({ id: f.featureId, name: f.name, moduleId: f.moduleId }))} modules={p.modules} />
      </div>

      <Card title="What each plan includes" actions={edit && (freePlans.length > 0 || rights.addPlans) && (
        <Button size="sm" variant="outline" id="add-plan" onClick={() => setPlan({ serviceId: "", isNew: true, featureIds: [], moduleIds: p.modules.map((m) => m.moduleId), limits: {}, targets: null })}><Plus className="h-4 w-4" /> Add a plan</Button>)}>
        {p.planDetails.length === 0 ? (
          <p className="text-sm text-slate-500">{lookups && lookups.plans.length === 0
            ? <>You have no plans yet. {edit && rights.addPlans ? "Press “Add a plan” to make the first one here, or make" : "Make"} them on the <Link className="text-violet-700 underline" href="/generic-service-plans">Plans</Link> page.</>
            : "No plan is connected to this product yet."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="align-bottom text-left"><th className="py-1 pr-3 text-xs font-medium text-slate-500">Included</th>
                {p.planDetails.map((d) => (
                  <th key={d.serviceId} className="min-w-[130px] px-2 py-1">
                    <div className="font-semibold text-slate-900">{d.name}</div>
                    <div className="text-xs font-normal text-slate-500">{fmtMoney(d.price)} {(d.frequency ?? "").toLowerCase()}, {d.subscribers} customer{d.subscribers === 1 ? "" : "s"}</div>
                    {edit && <div className="flex gap-1">
                      <Button size="sm" variant="ghost" className="h-7 px-1.5" onClick={() => setPlan({ serviceId: String(d.serviceId), isNew: false, featureIds: d.featureIds, moduleIds: d.moduleIds, limits: Object.fromEntries(Object.entries(d.limits).map(([k, v]) => [k, String(v)])), targets: d.targets })}>Change</Button>
                      {rights.deleteProducts && <Button size="sm" variant="ghost" className="h-7 px-1.5 text-rose-700" disabled={busy} onClick={() => run(() => removeProductPlan(id, d.serviceId), "Plan removed from this product")}>Remove</Button>}
                    </div>}
                  </th>
                ))}</tr></thead>
              <tbody>
                {p.modules.map((m) => <tr key={`m${m.moduleId}`} className="border-t"><td className="py-1.5 pr-3 font-medium">{m.name}</td>{p.planDetails.map((d) => <Tick key={d.serviceId} on={d.moduleIds.includes(m.moduleId)} />)}</tr>)}
                {p.features.map((f) => <tr key={`f${f.featureId}`} className="border-t"><td className="py-1.5 pr-3">{f.name}</td>{p.planDetails.map((d) => <Tick key={d.serviceId} on={d.featureIds.includes(f.featureId)} />)}</tr>)}
                {LIMITS.map(([k, l]) => <tr key={k} className="border-t"><td className="py-1.5 pr-3 text-slate-600">{l}</td>{p.planDetails.map((d) => <td key={d.serviceId} className="px-2 tabular-nums">{d.limits[k] != null ? Number(d.limits[k]).toLocaleString() : "No limit"}</td>)}</tr>)}
                <tr className="border-t"><td className="py-1.5 pr-3 text-slate-600">Support times</td>{p.planDetails.map((d) => <td key={d.serviceId} className="px-2">{d.targets ? `Urgent: reply ${d.targets.Urgent.reply} h` : "The usual ones"}</td>)}</tr>
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {rights.seeClients && !p.isArchived && <Card title={`People you are offering it to (${leads.length})`} actions={rights.addClients && <Button id="offer-it" size="sm" variant="outline" onClick={() => setOffering(true)}><PlusCircle className="h-4 w-4" /> Offer it to someone</Button>}>
        <LeadRows list={leads} empty="Nobody yet. Think of others like the ones who already use it, and add them here as leads." />
      </Card>}

      {rights.seeClients && p.demos.length > 0 && <Card title={`Demos of it (${p.demos.length})`}><DemoRows list={p.demos} names="who" empty="" /></Card>}

      <Card title={`Customers who have it (${p.clients})`}>
        {behind > 0 && <p className="text-sm text-amber-800">{behind} customer{behind === 1 ? " is" : "s are"} not on version {p.currentVersion}.</p>}
        {p.clientList.length === 0 ? <p className="text-sm text-slate-500">Nobody yet. A lead you win is added here by itself.</p> : (
          <ul className="divide-y text-sm">
            {p.clientList.map((c) => (
              <li key={c.customerId} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <Link className="min-w-[160px] flex-1 font-medium text-violet-700 hover:underline" href={`/generic-software/clients/${c.customerId}`}>{c.name}</Link>
                <span className="text-slate-600">{productStatusName(c)}{c.boughtOn && `, bought ${fmtBusinessDate(c.boughtOn)}`}</span>
                <span className={cn(c.behind ? "text-amber-800" : "text-slate-600")}>{c.version ? `Version ${c.version}` : "Version not known"}</span>
                {c.users != null && <span className="text-slate-600">{c.users} user{c.users === 1 ? "" : "s"}</span>}
                {safeUrl(c.appUrl) && <a className="inline-flex items-center gap-1 text-violet-700 hover:underline" href={safeUrl(c.appUrl)!} target="_blank" rel="noopener noreferrer">Open <ExternalLink className="h-3.5 w-3.5" /></a>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <RunningCard kind="product" id={id} />

      <Card title="Open tickets"><TicketRows tickets={p.tickets} empty="No open ticket about this product." /></Card>

      <LeadDialog open={offering} onClose={() => setOffering(false)} lookups={lookups} sales={sales} productId={id} onSaved={() => { setOffering(false); loadLeads() }} />
      <ProductDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} product={p} onSaved={() => { setEditing(false); load() }} />
      <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} title={`Delete ${p.name}?`} description="Its modules, features and plan lists go too. A product that customers or tickets use cannot be deleted; archive it instead."
        onConfirm={() => deleteSoftwareProduct(id)} onSuccess={() => router.push("/generic-software/products")} />

      <Dialog open={!!plan} onOpenChange={(o) => !o && !busy && setPlan(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
          <DialogHeader><FormDialogTitle icon={Layers} color="purple">What the plan includes</FormDialogTitle><DialogDescription>The plan’s name, price and billing are not changed here.</DialogDescription></DialogHeader>
          {plan && <>
            {plan.isNew
              ? <F label="Plan"><AddSelect add="plan" id="pl-service" value={plan.serviceId} onChange={(v) => setPlan({ ...plan, serviceId: v })}><option value="">Choose a plan</option>{freePlans.map((x) => <option key={x.serviceId} value={x.serviceId}>{x.name} ({fmtMoney(x.price)})</option>)}</AddSelect></F>
              : <p className="font-medium">{p.planDetails.find((d) => String(d.serviceId) === plan.serviceId)?.name}</p>}
            <Ticks title="Modules" items={p.modules.map((m) => [m.moduleId, m.name])} value={plan.moduleIds} onChange={(moduleIds) => setPlan({ ...plan, moduleIds })} />
            <Ticks title="Features" items={p.features.map((f) => [f.featureId, f.name])} value={plan.featureIds} onChange={(featureIds) => setPlan({ ...plan, featureIds })} />
            <div>
              <p className="pb-1 text-sm font-medium text-slate-700">Limits <span className="font-normal text-slate-500">(empty means no limit)</span></p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{LIMITS.map(([k, l]) => <F key={k} label={l}><Input type="number" min="0" value={plan.limits[k] ?? ""} onChange={(e) => setPlan({ ...plan, limits: { ...plan.limits, [k]: e.target.value } })} /></F>)}</div>
            </div>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={!!plan.targets} onCheckedChange={async (on) => {
              if (!on) { setPlan({ ...plan, targets: null }); return }
              const s = await getSoftwareSettings().catch(() => null)
              if (s) setPlan({ ...plan, targets: s.targets })
            }} /> This plan has its own support times</label>
            {plan.targets && <TargetsEditor value={plan.targets} onChange={(targets) => setPlan({ ...plan, targets })} />}
            <FormDialogFooter onCancel={() => setPlan(null)} cancelDisabled={busy}>
              <Button id="pl-save" className={PRIMARY} disabled={busy || !plan.serviceId} onClick={async () => {
                const limits = Object.fromEntries(Object.entries(plan.limits).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)]))
                if (await run(() => saveProductPlan(id, Number(plan.serviceId), { featureIds: plan.featureIds, moduleIds: plan.moduleIds, limits, targets: plan.targets }), "Plan saved")) setPlan(null)
              }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
            </FormDialogFooter>
          </>}
        </DialogContent>
      </Dialog>
    </SoftwareShell>
  )
}

const Tick = ({ on }: { on: boolean }) => <td className="px-2">{on ? <Check aria-label="Included" className="h-4 w-4 text-emerald-700" /> : <X aria-label="Not included" className="h-4 w-4 text-slate-300" />}</td>

function Ticks({ title, items, value, onChange }: { title: string; items: [number, string][]; value: number[]; onChange: (v: number[]) => void }) {
  if (items.length === 0) return null
  return (
    <fieldset>
      <legend className="pb-1 text-sm font-medium text-slate-700">{title}</legend>
      <div className="grid gap-1 sm:grid-cols-2">
        {items.map(([id, name]) => <label key={id} className="flex items-center gap-2 py-1 text-sm"><Checkbox checked={value.includes(id)} onCheckedChange={(on) => onChange(on ? [...value, id] : value.filter((x) => x !== id))} /> {name}</label>)}
      </div>
    </fieldset>
  )
}

function Parts({ title, hint, kind, productId, items, modules, canEdit, canDelete, run }: {
  title: string; hint: string; kind: PartKind; productId: number; items: { id: number; name: string; moduleId?: number | null }[]; modules?: { moduleId: number; name: string }[]
  canEdit: boolean; canDelete: boolean; run: (a: () => Promise<unknown>, done: string) => Promise<boolean>
}) {
  const [edit, setEdit] = useState<{ id: number | null; name: string; moduleId: string }>({ id: null, name: "", moduleId: "" })
  useKeptState(kind === "modules" ? "module" : "feature", edit, setEdit)
  const save = async () => {
    if (edit.name.trim() && await run(() => saveProductPart(productId, kind, { id: edit.id, name: edit.name.trim(), moduleId: edit.moduleId ? Number(edit.moduleId) : null }), edit.id ? "Saved" : "Added"))
      setEdit({ id: null, name: "", moduleId: edit.id ? "" : edit.moduleId })
  }
  return (
    <Card title={title}>
      <p className="text-xs text-slate-500">{hint}</p>
      <ul className="divide-y text-sm">
        {items.map((x) => (
          <li key={x.id} className="flex items-center gap-1 py-1">
            <span className="min-w-0 flex-1 break-words">{x.name}{x.moduleId ? <span className="text-slate-500">, {modules?.find((m) => m.moduleId === x.moduleId)?.name}</span> : null}</span>
            {canEdit && <Button size="icon" variant="ghost" className="h-8 w-8" title={`Change ${x.name}`} onClick={() => setEdit({ id: x.id, name: x.name, moduleId: String(x.moduleId ?? "") })}><Pencil className="h-3.5 w-3.5" /></Button>}
            {canDelete && <Button size="icon" variant="ghost" className="h-8 w-8" title={`Delete ${x.name}`} onClick={() => run(() => deleteProductPart(productId, kind, x.id), `${x.name} deleted`)}><Trash2 className="h-3.5 w-3.5 text-rose-600" /></Button>}
          </li>
        ))}
      </ul>
      {canEdit && (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); save() }}>
          <Input className="min-w-[140px] flex-1" aria-label={`Name of the ${kind === "modules" ? "module" : "feature"}`} placeholder={kind === "modules" ? "Add a module" : "Add a feature"} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          {modules && <AddSelect add="module" ctx={{ productId }} className="w-auto max-w-[150px]" value={edit.moduleId} onChange={(v) => setEdit({ ...edit, moduleId: v })}><option value="">No module</option>{modules.map((m) => <option key={m.moduleId} value={m.moduleId}>{m.name}</option>)}</AddSelect>}
          <Button type="submit" variant="outline" disabled={!edit.name.trim()}>{edit.id ? "Save" : <><Plus className="h-4 w-4" /> Add</>}</Button>
          {edit.id && <Button type="button" variant="ghost" onClick={() => setEdit({ id: null, name: "", moduleId: "" })}>Cancel</Button>}
        </form>
      )}
    </Card>
  )
}
