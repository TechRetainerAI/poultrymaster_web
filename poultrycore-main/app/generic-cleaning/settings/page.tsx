"use client"

// Cleaning -> Cleaning settings (migration 678): set up once.
//   - job number prefix, the usual start time, the usual deposit (%), tax %, a note on every bill;
//   - the service menu: every service (package or add-on) with its price, and the checklist the crew
//     works through for it (Deep clean -> Kitchen, Bathrooms, Floors...). A booking copies the
//     checklist of each service it has. New services can be added here or on Products & Services.
// Only the owner / an admin can save (the server checks); staff see the values.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { CheckCircle2, ListChecks, Loader2, Plus, Save, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, CleaningShell, DEFAULT_CLEAN_SETTINGS, F } from "@/components/generic/cleaning/cleaning-shell"
import {
  getCleanServices, getCleanSettings, saveCleanChecklist, saveCleanSettings, type CleanService, type CleanSettings,
} from "@/lib/api/generic-cleaning"
import { createService } from "@/lib/api/generic"
import { companyCurrency, fmtMoney } from "@/lib/currency"

/** Starting checklists offered for common services (the owner edits them freely). */
const SUGGESTED: Record<string, string[]> = {
  standard: ["Dust all surfaces", "Sweep and mop floors", "Clean kitchen counters and sink", "Clean toilets and bathrooms", "Empty bins"],
  deep: ["Dust high places, fans and lights", "Wash walls and switches", "Clean inside kitchen cupboards", "Degrease cooker and extractor",
    "Scrub bathroom tiles and grout", "Clean windows and frames", "Move furniture and clean under it", "Sweep and mop floors", "Empty bins"],
  office: ["Empty bins", "Dust desks and equipment", "Clean washrooms", "Clean kitchenette", "Vacuum / mop floors", "Wipe doors and glass"],
  construction: ["Remove debris and dust", "Clean paint and cement marks", "Clean windows and frames", "Clean fittings and sockets", "Scrub floors", "Clean bathrooms"],
}
const suggestFor = (name: string) => {
  const n = name.toLowerCase()
  if (n.includes("deep")) return SUGGESTED.deep
  if (n.includes("office")) return SUGGESTED.office
  if (n.includes("construct") || n.includes("move")) return SUGGESTED.construction
  return SUGGESTED.standard
}

function Checklist({ svc, onSaved }: { svc: CleanService; onSaved: () => void }) {
  const { toast } = useToast()
  const [tasks, setTasks] = useState<string[]>(svc.tasks)
  const [add, setAdd] = useState("")
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(tasks) !== JSON.stringify(svc.tasks)
  useEffect(() => setTasks(svc.tasks), [svc.tasks])

  const save = async () => {
    setBusy(true)
    try { await saveCleanChecklist(svc.serviceId, tasks); toast({ title: `Checklist for “${svc.serviceName}” saved` }); onSaved() }
    catch (e: any) { toast({ title: "Could not save", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  const push = () => { if (add.trim()) { setTasks([...tasks, add.trim()]); setAdd("") } }

  return (
    <div className="rounded-md border p-3 space-y-2" data-testid={`checklist-${svc.serviceId}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 font-medium text-sm text-slate-800">{svc.serviceName}</span>
        <span className="text-xs text-slate-500">{fmtMoney(svc.price)}{svc.pricingUnit ? ` ${svc.pricingUnit.toLowerCase()}` : ""}</span>
      </div>
      {tasks.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          No checklist yet.
          <button type="button" className="text-teal-700 underline" onClick={() => setTasks(suggestFor(svc.serviceName))}>Start from a suggested list</button>
        </div>
      ) : (
        <ol className="space-y-1">
          {tasks.map((t, i) => (
            <li key={i} className="flex items-center gap-2 text-sm">
              <span className="w-5 text-right text-xs text-slate-400">{i + 1}.</span>
              <Input value={t} className="h-8" onChange={(e) => setTasks(tasks.map((x, k) => (k === i ? e.target.value : x)))} />
              <button type="button" title="Remove" onClick={() => setTasks(tasks.filter((_, k) => k !== i))} className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex gap-2">
        <Input value={add} className="h-8" placeholder="Add a task, e.g. Clean the fridge" onChange={(e) => setAdd(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); push() } }} />
        <Button type="button" size="sm" variant="outline" onClick={push}><Plus className="h-4 w-4" /></Button>
        <Button type="button" size="sm" disabled={!dirty || busy} onClick={save} className="bg-teal-600 hover:bg-teal-700">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
        </Button>
      </div>
    </div>
  )
}

export default function CleaningSettingsPage() {
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState<CleanSettings | null>(null)
  const [f, setF] = useState({ jobPrefix: "CL", depositPct: "0", taxPct: "0", startTime: "08:00", invoiceNote: "" })
  const [services, setServices] = useState<CleanService[]>([])
  const [nsv, setNsv] = useState({ name: "", price: "", unit: "Per Job" })
  const [busy, setBusy] = useState(false)
  const cur = companyCurrency().code

  const loadServices = useCallback(() => { getCleanServices().then(setServices).catch(() => undefined) }, [])
  useEffect(() => {
    getCleanSettings().then((s) => {
      const x = s ?? DEFAULT_CLEAN_SETTINGS
      setSaved(x)
      setF({ jobPrefix: x.jobPrefix, depositPct: String(x.depositPct), taxPct: String(x.taxPct), startTime: x.startTime, invoiceNote: x.invoiceNote ?? "" })
    }).catch((e) => toast({ title: "Could not load the settings", description: e?.message, variant: "destructive" }))
      .finally(() => setLoading(false))
    loadServices()
  }, [toast, loadServices])

  const save = async () => {
    setBusy(true)
    try {
      await saveCleanSettings({
        jobPrefix: f.jobPrefix.trim() || "CL", depositPct: Number(f.depositPct) || 0, taxPct: Number(f.taxPct) || 0,
        startTime: f.startTime || "08:00", invoiceNote: f.invoiceNote.trim() || null,
      })
      setSaved(await getCleanSettings())
      toast({ title: "Cleaning settings saved" })
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  const addService = async () => {
    if (!nsv.name.trim()) { toast({ title: "Write the service name", variant: "destructive" }); return }
    try {
      await createService({ serviceName: nsv.name.trim(), defaultPrice: Number(nsv.price) || 0, pricingUnit: nsv.unit, isActive: true })
      setNsv({ name: "", price: "", unit: "Per Job" })
      loadServices()
      toast({ title: "Service added to your menu" })
    } catch (e: any) { toast({ title: "Could not add the service", description: e?.message, variant: "destructive" }) }
  }

  return (
    <CleaningShell title="Cleaning settings" subtitle="How your cleaning service works. Filled in once; change it any time." settings={saved}>
      {loading ? (
        <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <Card title="Bookings">
              <div className="grid grid-cols-2 gap-2">
                <F label="Job number starts with" hint={`Jobs are numbered ${(f.jobPrefix || "CL").toUpperCase()}-0001, -0002…`}>
                  <Input id="cs-prefix" maxLength={8} value={f.jobPrefix} onChange={(e) => setF({ ...f, jobPrefix: e.target.value })} />
                </F>
                <F label="Usual start time" hint="Filled in on new bookings">
                  <Input id="cs-start" type="time" value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} />
                </F>
              </div>
            </Card>
            <Card title="Money">
              <div className="grid grid-cols-2 gap-2">
                <F label="Usual deposit (% of the job)" hint="Suggested when booking. 0 = no deposit.">
                  <Input id="cs-deposit" type="number" min={0} max={100} value={f.depositPct} onChange={(e) => setF({ ...f, depositPct: e.target.value })} />
                </F>
                <F label="Tax %" hint="Added to every bill. 0 = no tax.">
                  <Input id="cs-tax" type="number" min={0} max={100} value={f.taxPct} onChange={(e) => setF({ ...f, taxPct: e.target.value })} />
                </F>
              </div>
              <F label="Note printed on every bill" hint="e.g. “Report any problem within 24 hours for a free re-clean.”">
                <Textarea id="cs-note" rows={2} value={f.invoiceNote} onChange={(e) => setF({ ...f, invoiceNote: e.target.value })} />
              </F>
              <p className="text-xs text-slate-500">
                How the money flows: a deposit goes into the cash account you choose and waits as the client's credit. Finishing a job
                makes one sale (Sales, Profit & Loss, Customer balances) and uses the deposit. Clients on a service contract are billed
                by the contract, so their visits only charge add-ons and extras.
              </p>
            </Card>
            <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
              {saved?.saved && <span className="flex items-center gap-1 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Saved</span>}
              <span className="flex-1 text-xs text-slate-500">Only the owner or an admin can save these settings.</span>
              <Button id="cs-save" onClick={save} disabled={busy} className="bg-teal-600 hover:bg-teal-700">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save settings
              </Button>
            </div>
          </div>

          <Card title={<span className="flex items-center gap-2"><ListChecks className="h-4 w-4 text-teal-600" /> Service menu and checklists</span>}
            className="mb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:mb-0">
            <p className="text-xs text-slate-500">
              Each service's checklist is copied onto every job that has it, so the crew knows what to do and the supervisor ticks it off.
              Prices and names are edited on <Link href="/generic-products" className="text-teal-700 underline">Products & Services</Link>.
            </p>
            <div className="rounded-md border border-dashed p-3 space-y-2">
              <div className="text-xs font-medium text-slate-600">Add a service or add-on</div>
              <div className="grid grid-cols-[1fr_7rem_7rem_auto] gap-2">
                <Input id="cs-svc-name" placeholder="e.g. Deep clean, Sofa washing" value={nsv.name} onChange={(e) => setNsv({ ...nsv, name: e.target.value })} />
                <Input id="cs-svc-price" type="number" min={0} placeholder={`Price (${cur})`} value={nsv.price} onChange={(e) => setNsv({ ...nsv, price: e.target.value })} />
                <select value={nsv.unit} onChange={(e) => setNsv({ ...nsv, unit: e.target.value })} className="h-9 rounded-md border border-input bg-white px-2 text-sm">
                  <option>Per Job</option><option>Per Room</option><option>Per Hour</option><option>Per Item</option><option>Per Square Metre</option>
                </select>
                <Button id="cs-svc-add" variant="outline" onClick={addService}><Plus className="h-4 w-4" /> Add</Button>
              </div>
            </div>
            {services.length === 0
              ? <p className="text-sm text-slate-500">No services yet. Add your packages (Standard clean, Deep clean…) and add-ons (Window cleaning, Carpet wash…) above.</p>
              : services.map((s) => <Checklist key={s.serviceId} svc={s} onSaved={loadServices} />)}
          </Card>
        </div>
      )}
    </CleaningShell>
  )
}
