"use client"

// "+ Add new" inside a dropdown. AddSelect is the ordinary NativeSelect with one more choice; it opens a
// small form over the one being filled in, saves, and picks the new record. What each form asks is in
// lib/generic/software-quick-add.ts. The choice is only there for people who may add that kind of record.

import { Children, isValidElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { ArrowRight, Loader2, PlusCircle, Save, UserCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY, useSharedRights, type useSoftwareRights } from "@/components/generic/software/software-shell"
import { createCashAccount, createStaff } from "@/lib/api/generic"
import { createServicePlan } from "@/lib/api/generic-subscriptions"
import { createProject } from "@/lib/api/generic-projects"
import { addSoftwareOption, getSoftwareLookups, saveClientContact, saveProductPart, saveProductPlan, saveSoftwareClient, saveSoftwareProduct, type SoftwareLookups } from "@/lib/api/generic-software"
import { connectMe, saveBoardItem, saveRelease, saveSprint } from "@/lib/api/generic-software-work"
import { saveLead, saveReseller } from "@/lib/api/generic-software-sales"
import { saveHosting } from "@/lib/api/generic-software-running"
import { leaveFor } from "@/lib/generic/form-return"
import { listsChanged } from "@/lib/generic/software-lists"
import { QUICK_FORMS, quickProblem, quickStart, type AddContext, type AddKind, type QuickField, type QuickValues } from "@/lib/generic/software-quick-add"
import { addDaysIso, companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

type Rights = ReturnType<typeof useSoftwareRights>
/** The same right the full page asks for; the server checks again. */
function mayAdd(kind: AddKind, r: Rights | null, c: AddContext): boolean {
  if (!r) return false
  switch (kind) {
    case "customer": case "lead": case "reseller": case "ticketType": case "industry": case "leadSource": return r.addClients
    case "contact": return r.addClients && !!c.customerId
    case "product": return r.addProducts
    case "module": return r.addProducts && !!c.productId
    // A plan put on a product at the same time also changes that product.
    case "plan": return r.addPlans && (!c.productId || r.editProducts)
    case "staff": return r.addStaff
    case "hosting": return r.spend
    case "sprint": case "item": case "project": return r.addWork
    case "release": return r.addWork && !!c.productId
    case "account": return r.addAccounts
  }
}

const num = (s: string) => (s.trim() === "" ? null : Number(s))
/** Saves through the same calls as the full pages. Returns what the dropdown holds: the id, or the word itself. */
async function store(kind: AddKind, v: QuickValues, c: AddContext): Promise<string> {
  const product = c.productId ? Number(c.productId) : null, customer = c.customerId ? Number(c.customerId) : null
  const made = (id: number | null | undefined) => { if (!id) throw new Error("It was saved, but its number did not come back. Look for it in the list."); return String(id) }
  switch (kind) {
    case "customer": return made((await saveSoftwareClient({ ...v, customerId: null, clientSince: companyToday(), tags: [] })).id)
    case "product": return made((await saveSoftwareProduct({ ...v, productId: null, stage: "Live" })).id)
    case "module": return made((await saveProductPart(product!, "modules", { name: v.name })).id)
    case "contact": return made((await saveClientContact(customer!, { ...v, contactId: null, isPrimary: false })).id)
    case "staff": return made((await createStaff({ firstName: v.firstName, lastName: v.lastName, phoneNumber: v.phone || null, email: v.email || null, role: "Other", salaryType: "Monthly", basePay: 0, isActive: true }))?.genericStaffId)
    case "hosting": return made((await saveHosting(null, { ...v, price: num(v.price), renewalDate: v.renewalDate || null, productId: product, customerId: null, shares: [] })).id)
    case "sprint": return made((await saveSprint(null, v)).id)
    case "release": return made((await saveRelease(null, { ...v, productId: product })).id)
    case "reseller": return made((await saveReseller(null, { ...v, percent: num(v.percent), isActive: true })).id)
    case "plan": {
      const id = made(await createServicePlan({ serviceName: v.name, defaultPrice: Number(v.price), planType: "Recurring", billingFrequency: v.frequency }))
      if (product) await saveProductPlan(product, Number(id), { featureIds: [], moduleIds: [], limits: {}, targets: null })
      return id
    }
    case "project": return made((await createProject({ name: v.name, kind: "Project", status: "Active", customerId: customer, startDate: v.startDate || null, expectedEndDate: v.expectedEndDate || null })).projectId)
    case "account": return made((await createCashAccount({ accountName: v.name, accountType: v.accountType, openingBalance: Number(v.openingBalance) || 0, allowNegativeBalance: false }))?.genericCashAccountId)
    case "lead": return made((await saveLead(null, { company: v.name, contactName: v.contactName, phone: v.phone, email: v.email, productId: Number(v.productId) })).id)
    case "item": return made((await saveBoardItem(null, { title: v.name, kind: v.kind, priority: "Normal", productId: product, labels: [], checklist: [], files: [] })).id)
    case "ticketType": case "industry": case "leadSource": {
      const word = v.name.trim().replace(/\s+/g, " ")
      await addSoftwareOption(kind === "ticketType" ? "ticketTypes" : kind === "industry" ? "industries" : "leadSources", word)
      return word
    }
  }
}

interface Added { id: string; name: string; link: string | null; /** Go to its own page now. */ leave: boolean }

/** Goes to the full page in the same tab. The open form is kept and can be opened again from there. */
function useLeave() {
  const router = useRouter(), { toast } = useToast()
  return (href: string) => {
    // A moment later, so the form already holds the record that was just chosen.
    setTimeout(() => {
      if (!leaveFor(href, (h) => router.push(h))) toast({ title: "Finish this form first", description: "It holds too much to be kept, probably pictures. The new record is saved, and you can complete it later.", variant: "destructive" })
    }, 50)
  }
}

export function QuickAddDialog({ kind, ctx, onClose, onAdded }: { kind: AddKind; ctx: AddContext; onClose: () => void; onAdded: (a: Added) => void }) {
  const { toast } = useToast()
  const base = useId()
  const form = QUICK_FORMS[kind]
  const [v, setV] = useState<QuickValues>(() => ({ ...quickStart(kind, companyToday(), addDaysIso(companyToday(), 13)), ...(kind === "lead" && ctx.productId ? { productId: String(ctx.productId) } : {}) }))
  const [products, setProducts] = useState<SoftwareLookups["products"] | null>(null)
  useEffect(() => { if (kind === "lead") getSoftwareLookups().then((l) => setProducts(l.products)).catch(() => setProducts([])) }, [kind])
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (complete: boolean) => {
    const wrong = quickProblem(kind, v)
    setProblem(wrong)
    if (wrong || busy) return
    setBusy(true)
    try {
      const clean = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim()]))
      const id = await store(kind, clean, ctx), link = form.complete?.(id, ctx) ?? null
      toast({ title: `${form.noun[0].toUpperCase()}${form.noun.slice(1)} added` })
      onAdded({ id, name: kind === "staff" ? `${clean.firstName} ${clean.lastName}` : clean.name ?? clean.version ?? id, link, leave: complete && !!link })
    } catch (e: any) { setProblem(e?.message ?? "It was not saved."); setBusy(false) }
  }
  const field = (f: QuickField, i: number) => {
    const p = { id: `${base}-${f.key}`, value: v[f.key] ?? "" }, change = (x: string) => { setV((o) => ({ ...o, [f.key]: x })); setProblem(null) }
    return (
      <F key={f.key} label={f.needed ? `${f.label} *` : f.label} className={i === 0 && !(form.fields[1]?.needed && kind === "staff") ? "sm:col-span-2" : undefined}>
        {f.type === "product" ? <NativeSelect {...p} onChange={change}><option value="">{products?.length === 0 ? "Add your software on the Software products page first" : "Choose the software"}</option>{products?.map((x) => <option key={x.productId} value={x.productId}>{x.name}</option>)}</NativeSelect>
          : f.type === "select" ? <NativeSelect {...p} onChange={change}>{f.options?.map(([k, l]) => <option key={k} value={k}>{l ?? k}</option>)}</NativeSelect>
          : <Input {...p} data-quick={f.key} autoFocus={i === 0} type={f.type === "money" ? "number" : f.type ?? "text"} {...(f.type === "money" ? { min: "0", step: "0.01" } : f.type === "number" ? { min: "0", max: f.max, step: "0.1" } : { maxLength: f.max ?? 200 })} placeholder={f.placeholder} onChange={(e) => change(e.target.value)} />}
      </F>
    )
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent data-testid="quick-add" className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
        <DialogHeader><FormDialogTitle icon={PlusCircle} color="purple">Add new {form.noun}</FormDialogTitle><DialogDescription>{form.text}{form.complete ? " Fill in what you know now. The rest can wait." : ""}</DialogDescription></DialogHeader>
        {/* stopPropagation: in React this form sits inside the form underneath, which must not be sent too. */}
        <form className="contents" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); void save(false) }}>
          <div className="grid gap-3 sm:grid-cols-2">{form.fields.map(field)}</div>
          {problem && <p role="alert" className="text-sm text-rose-700">{problem}</p>}
          <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
            {form.complete && <Button type="button" id="quick-more" variant="outline" disabled={busy} onClick={() => save(true)}><ArrowRight className="h-4 w-4" /> Save and complete the details</Button>}
            <Button type="submit" id="quick-save" className={PRIMARY} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
          </FormDialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type OptionProps = { value?: string | number; children?: ReactNode }
/** Is this value one of the choices, also inside groups? */
export function hasOption(children: ReactNode, value: string): boolean {
  return Children.toArray(children).some((c) => {
    if (!isValidElement(c)) return false
    const p = (c as ReactElement<OptionProps>).props
    return c.type === "option" ? String(p.value ?? Children.toArray(p.children).join("")) === value : hasOption(p.children, value)
  })
}

const PREFIX = "+add:"
export function AddSelect({ add, ctx = {}, asValue, value, onChange, children, className, id, disabled }: {
  add: AddKind | AddKind[]
  /** The product or customer already chosen in the form: a module, person, version or project belongs to it. */
  ctx?: AddContext
  /** What the dropdown holds for a new record. Usually its id. */
  asValue?: (kind: AddKind, id: string) => string
  value: string; onChange: (v: string) => void; children: ReactNode; className?: string; id?: string; disabled?: boolean
}) {
  const rights = useSharedRights()
  const kinds = (Array.isArray(add) ? add : [add]).filter((k) => mayAdd(k, rights, ctx))
  const [adding, setAdding] = useState<AddKind | null>(null)
  /** Saved, but the lists are still on their way. */
  const [waiting, setWaiting] = useState<{ value: string; name: string; leaveTo: string | null } | null>(null)
  const [added, setAdded] = useState<{ value: string; name: string; link: string } | null>(null)
  const leave = useLeave()
  const pick = useRef(onChange), go = useRef(leave)
  useEffect(() => { pick.current = onChange; go.current = leave })
  const arrived = !!waiting && hasOption(children, waiting.value)
  // Chosen once the list has it, because some forms read more of the record (its price, its people) from the list.
  useEffect(() => {
    if (!waiting) return
    const choose = () => { pick.current(waiting.value); setWaiting(null); if (waiting.leaveTo) go.current(waiting.leaveTo) }
    if (arrived) { choose(); return }
    const t = setTimeout(choose, 8000)
    return () => clearTimeout(t)
  }, [waiting, arrived])

  const all = Children.toArray(children)
  const first = isValidElement(all[0]) && all[0].type === "option" && String((all[0] as ReactElement<OptionProps>).props.value ?? "x") === "" ? all[0] : null
  const now = waiting?.value ?? value
  const lost = !hasOption(children, now) && (waiting ?? (added?.value === now ? added : null))
  return (
    <span className={cn("block", className)}>
      <NativeSelect id={id} value={now} disabled={disabled || !!waiting} onChange={(x) => { if (x.startsWith(PREFIX)) setAdding(x.slice(PREFIX.length) as AddKind); else onChange(x) }}>
        {first}
        {kinds.map((k) => <option key={PREFIX + k} value={PREFIX + k}>+ Add new {QUICK_FORMS[k].noun}</option>)}
        {lost && <option value={lost.value}>{lost.name}</option>}
        {first ? all.slice(1) : all}
      </NativeSelect>
      {added && added.value === now && <button type="button" onClick={() => leave(added.link)} className="mt-1 inline-flex items-center gap-1 text-left text-xs text-violet-700 hover:underline">Complete the details of {added.name} <ArrowRight className="h-3 w-3" /></button>}
      {adding && <QuickAddDialog kind={adding} ctx={ctx} onClose={() => setAdding(null)} onAdded={(a) => {
        const v = asValue ? asValue(adding, a.id) : a.id
        setAdding(null); setWaiting({ value: v, name: a.name, leaveTo: a.leave ? a.link : null }); setAdded(a.link ? { value: v, name: a.name, link: a.link } : null); listsChanged()
      }} />}
    </span>
  )
}

/** The same pop-up behind a button, where the form has tick boxes and no dropdown. */
export function AddButton({ add, ctx = {}, label, className, onAdded }: { add: AddKind; ctx?: AddContext; label?: string; className?: string; onAdded: (id: string) => void }) {
  const rights = useSharedRights()
  const [open, setOpen] = useState(false)
  const leave = useLeave()
  if (!mayAdd(add, rights, ctx)) return null
  return (
    <>
      <Button type="button" size="sm" variant="outline" className={className} id={`add-${add}`} onClick={() => setOpen(true)}><PlusCircle className="h-4 w-4" /> {label ?? `Add new ${QUICK_FORMS[add].noun}`}</Button>
      {open && <QuickAddDialog kind={add} ctx={ctx} onClose={() => setOpen(false)} onAdded={(a) => { setOpen(false); listsChanged(); onAdded(a.id); if (a.leave && a.link) leave(a.link) }} />}
    </>
  )
}

/** A small mark on a list row for a record that is not finished. */
export const IncompleteMark = ({ gaps }: { gaps: string[] }) => gaps.length === 0 ? null
  : <span title={`Still missing: ${gaps.join(", ")}`} className="whitespace-nowrap text-xs font-normal text-amber-700">Details not complete</span>
/** The same on the record's own page, saying what is missing, with a way to fill it in. */
export function IncompleteNote({ gaps, onComplete, children }: { gaps: string[]; onComplete?: () => void; children?: ReactNode }) {
  if (gaps.length === 0) return null
  return (
    <div id="incomplete" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <span><b>Details not complete.</b> Still missing: {gaps.join(", ")}.</span>{children}
      {onComplete && <Button size="sm" variant="outline" onClick={onComplete}>Complete them</Button>}
    </div>
  )
}

/** Hours belong to a person: choose who you are on the Staff page, or put yourself there. */
export function ConnectMe({ staff, onDone }: { staff: SoftwareLookups["staff"]; onDone?: () => void }) {
  const rights = useSharedRights()
  const { toast } = useToast()
  const [who, setWho] = useState("")
  const [f, setF] = useState({ firstName: "", lastName: "" })
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  if (!rights?.editStaff) return <p className="text-sm text-slate-700">Hours belong to a person. Ask whoever looks after the Staff page to connect your login to your name there. Then you can write down your hours here.</p>
  const isNew = who === "new"
  const go = async () => {
    setBusy(true); setProblem("")
    try { await connectMe(isNew ? f : { staffId: Number(who) }); toast({ title: "Your login is connected to your name" }); listsChanged(); onDone?.() }
    catch (e: any) { setProblem(e?.message ?? "It was not saved."); setBusy(false) }
  }
  return (
    <div id="connect-me" className="space-y-3">
      <p className="text-sm text-slate-700">Hours belong to a person, and your login is not connected to anybody on the Staff page yet. You only do this once.</p>
      <F label="Who are you?"><NativeSelect id="me-who" value={who} onChange={setWho}><option value="">Choose your name</option>{staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}{rights.addStaff && <option value="new">My name is not here, add me</option>}</NativeSelect></F>
      {isNew && <div className="grid grid-cols-2 gap-3"><F label="First name *"><Input id="me-first" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></F><F label="Last name *"><Input id="me-last" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></F></div>}
      {problem && <p role="alert" className="text-sm text-rose-700">{problem}</p>}
      <Button id="me-save" type="button" className={PRIMARY} disabled={busy || !who || (isNew && (!f.firstName.trim() || !f.lastName.trim()))} onClick={go}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />} This is me</Button>
    </div>
  )
}
