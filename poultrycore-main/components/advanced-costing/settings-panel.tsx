"use client"

// Advanced Flock Costing -- company settings (owner / admin to change).

import { useEffect, useState } from "react"
import { Loader2, Save, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { Section } from "@/components/egg-cost/bits"
import { Checkbox } from "@/components/ui/checkbox"
import {
  categoryLabel, ESTABLISHMENT_CATEGORIES, saveAdvancedCostingSettings, saveEstablishmentPolicy,
  type AdvancedCostingSettings, type AllocationMode, type AmortisationMethod, type MortalityPolicy, type ParticipationScope,
} from "@/lib/api/advanced-costing"

const MODES: { value: AllocationMode; label: string; help: string }[] = [
  { value: "Manual", label: "Manual", help: "People split every shared cost. No suggestions." },
  { value: "Assisted", label: "Assisted (recommended)", help: "The system suggests a split; a person approves it." },
  { value: "Automatic", label: "Automatic", help: "Approved rules split costs without review. The rest goes to review." },
]
const MORTALITY: { value: MortalityPolicy; label: string; help: string }[] = [
  { value: "AbsorbNormalWriteOffExcess", label: "Write off only above expected (recommended)",
    help: "Deaths within expected mortality are carried by the survivors; deaths above it are written off as a loss." },
  { value: "WriteOffAll", label: "Write off every death", help: "Every death writes off its share of the flock cost when it happens." },
  { value: "AbsorbAll", label: "Absorb every death", help: "Survivors carry all the cost. Large losses are not shown separately." },
]
const AMORT: { value: AmortisationMethod; label: string; help: string }[] = [
  { value: "StraightLine", label: "Evenly per month of laying", help: "Flock cost less spent-layer value, spread evenly over the laying months." },
  { value: "Production", label: "By eggs laid", help: "Flock cost less spent-layer value, charged per egg laid." },
]

export function SettingsPanel({ settings, canManage, onSaved }: {
  settings: AdvancedCostingSettings | null
  canManage: boolean
  onSaved: (s: AdvancedCostingSettings) => void
}) {
  const { toast } = useToast()
  const [draft, setDraft] = useState<AdvancedCostingSettings | null>(settings)
  const [saving, setSaving] = useState(false)
  useEffect(() => { setDraft(settings) }, [settings])
  if (!draft) return null

  const set = <K extends keyof AdvancedCostingSettings>(k: K, v: AdvancedCostingSettings[K]) => setDraft({ ...draft, [k]: v })
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings)

  async function save() {
    if (!draft) return
    setSaving(true)
    const r = await saveAdvancedCostingSettings({
      enabled: draft.enabled, allocationMode: draft.allocationMode, participationScope: draft.participationScope,
      newBatchesDefault: draft.newBatchesDefault, mortalityPolicy: draft.mortalityPolicy, amortisationMethod: draft.amortisationMethod,
      rearingWeight: draft.rearingWeight, layingWeight: draft.layingWeight,
    })
    setSaving(false)
    if (!r.success || !r.data) { toast({ title: "Not saved", description: r.message, variant: "destructive" }); return }
    let saved = r.data
    if (JSON.stringify([...draft.establishmentCategories].sort()) !== JSON.stringify([...(settings?.establishmentCategories ?? [])].sort())) {
      const p = await saveEstablishmentPolicy(draft.establishmentCategories)
      if (!p.success || !p.data) { toast({ title: "Establishment policy not saved", description: p.message, variant: "destructive" }); return }
      saved = p.data
    }
    toast({ title: "Settings saved", description: "Nothing in the Profit & Loss, cash or stock changed." })
    onSaved(saved)
  }

  const help = (list: { value: string; help: string }[], v: string) => list.find((x) => x.value === v)?.help
  const disabled = !canManage

  return (
    <Section title="Advanced Flock Costing settings" icon={ShieldCheck}
      description="Runs beside your Profit & Loss. Nothing you set here changes a sale, expense, payment, stock or the P&L."
      actions={canManage ? (
        <div className="flex items-center gap-2">
          {dirty && <span className="text-xs text-amber-700">Unsaved changes</span>}
          <Button size="sm" onClick={save} disabled={!dirty || saving}>
            {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}Save
          </Button>
        </div>
      ) : undefined}>
      {!canManage && <p className="mb-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">Only the company owner or an administrator can change these settings.</p>}

      <div className="flex items-center justify-between gap-4 rounded-lg border border-emerald-200 bg-emerald-50/50 p-4">
        <div>
          <Label htmlFor="afc-enabled" className="text-sm font-semibold text-slate-900">Advanced Flock Costing</Label>
          <p className="text-xs text-slate-600">
            {draft.enabled ? "On" : "Off"}
            {draft.enabledAt && <> · first switched on {draft.enabledAt.slice(0, 10)}{draft.enabledBy ? ` by ${draft.enabledBy}` : ""}</>}
          </p>
        </div>
        <Switch id="afc-enabled" checked={draft.enabled} disabled={disabled} onCheckedChange={(v) => set("enabled", v)} />
      </div>

      {draft.enabled && (
        <div className="mt-4 space-y-4">
          <Group title="Batches">
            <Row label="Which batches are analysed" help="Reports always say whether they cover every batch or only some.">
              <Select value={draft.participationScope} disabled={disabled} onValueChange={(v) => set("participationScope", v as ParticipationScope)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="AllBatches">All batches</SelectItem>
                  <SelectItem value="SelectedBatches">Only the batches I select</SelectItem>
                </SelectContent>
              </Select>
            </Row>
            {draft.participationScope === "SelectedBatches" && (
              <Row label="Include new batches automatically" help="Batches started after the feature was switched on.">
                <Switch checked={draft.newBatchesDefault} disabled={disabled} onCheckedChange={(v) => set("newBatchesDefault", v)} />
              </Row>
            )}
          </Group>

          <Group title="Shared costs">
            <Row label="How shared costs are split" help={help(MODES, draft.allocationMode)}>
              <Select value={draft.allocationMode} disabled={disabled} onValueChange={(v) => set("allocationMode", v as AllocationMode)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
            </Row>
            <Row label="Bird-day weights" help="Only for splits by bird-days. Use 1 and 1 unless growing birds use less, e.g. 0.5 and 1.">
              <div className="flex items-center gap-3 text-sm">
                <span className="flex items-center gap-1.5">Rearing
                  <Input type="number" min={0} max={100} step="0.1" className="h-8 w-16" disabled={disabled}
                    value={draft.rearingWeight} onChange={(e) => set("rearingWeight", Number(e.target.value))} /></span>
                <span className="flex items-center gap-1.5">Laying
                  <Input type="number" min={0} max={100} step="0.1" className="h-8 w-16" disabled={disabled}
                    value={draft.layingWeight} onChange={(e) => set("layingWeight", Number(e.target.value))} /></span>
              </div>
            </Row>
          </Group>

          <Group title="Flock cost">
            <Row label="Costs counted before laying starts" help="Ticked costs build the flock's cost while it is rearing. Unticked ones stay ordinary costs.">
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {ESTABLISHMENT_CATEGORIES.map((c) => (
                  <label key={c} className="flex items-center gap-1.5 text-sm">
                    <Checkbox checked={draft.establishmentCategories.includes(c)} disabled={disabled}
                      onCheckedChange={(v) => set("establishmentCategories", v === true ? [...draft.establishmentCategories, c] : draft.establishmentCategories.filter((x) => x !== c))} />
                    {categoryLabel(c)}
                  </label>
                ))}
              </div>
            </Row>
            <Row label="Spread the flock cost" help={help(AMORT, draft.amortisationMethod)}>
              <Select value={draft.amortisationMethod} disabled={disabled} onValueChange={(v) => set("amortisationMethod", v as AmortisationMethod)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{AMORT.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
            </Row>
            <Row label="Deaths" help={help(MORTALITY, draft.mortalityPolicy)}>
              <Select value={draft.mortalityPolicy} disabled={disabled} onValueChange={(v) => set("mortalityPolicy", v as MortalityPolicy)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{MORTALITY.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
            </Row>
          </Group>
        </div>
      )}

      <p className="mt-4 text-[11px] text-slate-400">
        Management analysis, not a statutory accounting policy (not IFRS, IFRS for SMEs or US GAAP).
      </p>
    </Section>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200">
      <p className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-600">{title}</p>
      <div className="divide-y divide-slate-100">{children}</div>
    </div>
  )
}

function Row({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] md:items-center md:gap-6">
      <div>
        <p className="text-sm font-medium text-slate-900">{label}</p>
        {help && <p className="text-xs text-slate-500">{help}</p>}
      </div>
      <div>{children}</div>
    </div>
  )
}
