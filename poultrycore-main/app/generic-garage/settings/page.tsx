"use client"

// Garage -> Garage settings (migration 616): the garage's own setup, filled in once.
//   - cars, motorbikes or both; the job number prefix (JC-0001);
//   - labour rate (for hours x rate lines) and whether the customer must approve the estimate;
//   - the usual deposit, and whether a vehicle may leave with money owed (credit customers);
//   - tax on labour / parts; warranty days / km; next-service reminder days / km;
//   - a note printed on every bill.
// Only the owner / an admin can save (the server checks); staff see the values.

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { CheckCircle2, Loader2, Save } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { Card, DEFAULT_GARAGE_SETTINGS, F, GarageShell } from "@/components/generic/garage/garage-shell"
import { garageSetup, getGarageSettings, saveGarageSettings, type GarageSettings, type VehicleType } from "@/lib/api/generic-garage"
import { companyCurrency } from "@/lib/currency"

type Form = Record<"jobPrefix" | "labourRate" | "depositPct" | "taxPct" | "warrantyDays" | "warrantyKm" | "serviceDays" | "serviceKm" | "invoiceNote", string> & {
  vehicleTypes: VehicleType[]; requireApproval: boolean; allowCredit: boolean; taxOnLabour: boolean; taxOnParts: boolean
}

const str = (n: number | null | undefined) => (n == null ? "" : String(n))
const toForm = (s: GarageSettings): Form => ({
  jobPrefix: s.jobPrefix, labourRate: str(s.labourRate), depositPct: str(s.depositPct), taxPct: str(s.taxPct),
  warrantyDays: str(s.warrantyDays), warrantyKm: str(s.warrantyKm), serviceDays: str(s.serviceDays), serviceKm: str(s.serviceKm),
  invoiceNote: s.invoiceNote ?? "", vehicleTypes: s.vehicleTypes, requireApproval: s.requireApproval, allowCredit: s.allowCredit,
  taxOnLabour: s.taxOnLabour, taxOnParts: s.taxOnParts,
})

function Tick({ checked, onChange, label, hint, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; id: string }) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 rounded-md border p-3 cursor-pointer hover:bg-slate-50">
      <input id={id} type="checkbox" className="mt-0.5 h-4 w-4 accent-teal-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="text-sm"><span className="font-medium text-slate-800">{label}</span>
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}</span>
    </label>
  )
}

export default function GarageSettingsPage() {
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState<GarageSettings | null>(null)
  const [f, setF] = useState<Form>(toForm(DEFAULT_GARAGE_SETTINGS))
  const [busy, setBusy] = useState(false)
  const cur = companyCurrency().code

  useEffect(() => {
    getGarageSettings().then((s) => { setSaved(s); setF(toForm(s)) })
      .catch((e) => toast({ title: "Could not load the settings", description: e?.message, variant: "destructive" }))
      .finally(() => setLoading(false))
  }, [toast])

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }))
  const toggleType = (t: VehicleType) =>
    set("vehicleTypes", f.vehicleTypes.includes(t) ? f.vehicleTypes.filter((x) => x !== t) : [...f.vehicleTypes, t])

  const save = async () => {
    if (f.vehicleTypes.length === 0) { toast({ title: "Choose cars, motorbikes or both", variant: "destructive" }); return }
    const n = (s: string) => (s.trim() === "" ? null : Number(s))
    setBusy(true)
    try {
      await saveGarageSettings({
        jobPrefix: f.jobPrefix.trim() || "JC", vehicleTypes: f.vehicleTypes, labourRate: n(f.labourRate) ?? 0,
        requireApproval: f.requireApproval, depositPct: n(f.depositPct) ?? 0, allowCredit: f.allowCredit,
        taxPct: n(f.taxPct) ?? 0, taxOnLabour: f.taxOnLabour, taxOnParts: f.taxOnParts,
        warrantyDays: n(f.warrantyDays) ?? 0, warrantyKm: n(f.warrantyKm), serviceDays: n(f.serviceDays), serviceKm: n(f.serviceKm),
        invoiceNote: f.invoiceNote.trim() || null,
      })
      await garageSetup().catch(() => undefined)   // the Workmanship / Outside work records the bill uses
      const s = await getGarageSettings()
      setSaved(s); setF(toForm(s))
      toast({ title: "Garage settings saved" })
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <GarageShell title="Garage settings" subtitle="How your workshop works. Filled in once; change it any time." settings={saved}>
      {loading ? (
        <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="What you repair">
            <div className="grid grid-cols-2 gap-2">
              <Tick id="gs-car" checked={f.vehicleTypes.includes("Car")} onChange={() => toggleType("Car")} label="Cars" hint="Saloon, SUV, pick-up, bus…" />
              <Tick id="gs-moto" checked={f.vehicleTypes.includes("Motorbike")} onChange={() => toggleType("Motorbike")} label="Motorbikes" hint="Okada, scooter, tricycle…" />
            </div>
            <F label="Job number starts with" hint={`Job cards are numbered ${(f.jobPrefix || "JC").toUpperCase()}-0001, -0002…`}>
              <Input id="gs-prefix" maxLength={8} value={f.jobPrefix} onChange={(e) => set("jobPrefix", e.target.value)} />
            </F>
          </Card>

          <Card title="Estimate and labour">
            <Tick id="gs-approve" checked={f.requireApproval} onChange={(v) => set("requireApproval", v)}
              label="The customer must approve the estimate before work starts"
              hint="Extra work found later also waits for the customer's yes." />
            <F label={`Labour rate per hour (${cur})`} hint="Used when a labour line is charged by the hour. Fixed-price work ignores it.">
              <Input id="gs-rate" type="number" min={0} value={f.labourRate} onChange={(e) => set("labourRate", e.target.value)} />
            </F>
          </Card>

          <Card title="Money">
            <F label="Usual deposit (% of the estimate)" hint="Suggested when the customer approves. 0 = no deposit.">
              <Input id="gs-deposit" type="number" min={0} max={100} value={f.depositPct} onChange={(e) => set("depositPct", e.target.value)} />
            </F>
            <Tick id="gs-credit" checked={f.allowCredit} onChange={(v) => set("allowCredit", v)}
              label="A vehicle may leave with money still owed"
              hint="For trusted customers (fleets, taxi owners, companies). The balance goes to Customer balances. Off = pay in full before release." />
            <div className="grid grid-cols-3 gap-2 items-end">
              <F label="Tax %"><Input id="gs-tax" type="number" min={0} max={100} value={f.taxPct} onChange={(e) => set("taxPct", e.target.value)} /></F>
              <Tick id="gs-taxl" checked={f.taxOnLabour} onChange={(v) => set("taxOnLabour", v)} label="On labour" />
              <Tick id="gs-taxp" checked={f.taxOnParts} onChange={(v) => set("taxOnParts", v)} label="On parts" />
            </div>
          </Card>

          <Card title="After the job">
            <div className="grid grid-cols-2 gap-2">
              <F label="Warranty (days)" hint="0 = no warranty"><Input id="gs-wdays" type="number" min={0} value={f.warrantyDays} onChange={(e) => set("warrantyDays", e.target.value)} /></F>
              <F label="Warranty (km)" hint="Optional"><Input id="gs-wkm" type="number" min={0} value={f.warrantyKm} onChange={(e) => set("warrantyKm", e.target.value)} /></F>
              <F label="Next service after (days)" hint="Optional reminder"><Input id="gs-sdays" type="number" min={0} value={f.serviceDays} onChange={(e) => set("serviceDays", e.target.value)} /></F>
              <F label="Next service after (km)" hint="Optional reminder"><Input id="gs-skm" type="number" min={0} value={f.serviceKm} onChange={(e) => set("serviceKm", e.target.value)} /></F>
            </div>
            <F label="Note printed on every bill" hint="e.g. your warranty terms, or “Parts removed are returned to the customer”.">
              <Textarea id="gs-note" rows={3} value={f.invoiceNote} onChange={(e) => set("invoiceNote", e.target.value)} />
            </F>
          </Card>

          <div className="lg:col-span-2 flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 mb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:mb-0">
            {saved?.saved && <span className="flex items-center gap-1 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Saved</span>}
            <span className="flex-1 text-xs text-slate-500">Only the owner or an admin can save these settings.</span>
            <Button id="gs-save" onClick={save} disabled={busy} className="bg-teal-600 hover:bg-teal-700">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save settings
            </Button>
          </div>
        </div>
      )}
    </GarageShell>
  )
}
