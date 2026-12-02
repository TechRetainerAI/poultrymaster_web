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
  { value: "Manual", label: "Manual", help: "Only people allocate shared costs. The system never suggests." },
  { value: "Assisted", label: "Assisted (recommended)", help: "The system suggests an allocation and shows how it worked it out; a person approves it." },
  { value: "Automatic", label: "Automatic", help: "Approved rules allocate without a review step. Anything a rule cannot cover still goes to review." },
]
const MORTALITY: { value: MortalityPolicy; label: string; help: string }[] = [
  { value: "AbsorbNormalWriteOffExcess", label: "Absorb normal, write off excess (recommended)",
    help: "Deaths up to the batch's expected mortality are carried by the surviving birds. Deaths above it write off their share of the remaining flock cost as an abnormal loss." },
  { value: "WriteOffAll", label: "Write off every death", help: "Each death writes off its share of the remaining flock cost in the period it happens." },
  { value: "AbsorbAll", label: "Absorb every death", help: "The surviving birds carry all of the cost. Large losses do not show as a separate loss." },
]
const AMORT: { value: AmortisationMethod; label: string; help: string }[] = [
  { value: "StraightLine", label: "Straight-line over productive life", help: "(Establishment cost − expected residual) ÷ months of laying, charged evenly each month." },
  { value: "Production", label: "By eggs produced", help: "(Establishment cost − expected residual) ÷ expected lifetime saleable eggs, charged per egg laid." },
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

  return (
    <Section title="Advanced Flock Costing settings" icon={ShieldCheck}
      description="A management analysis that runs beside your Profit & Loss. Turning it on or off never changes a recorded sale, expense, payment, stock movement or the P&L."
      actions={canManage ? (
        <Button size="sm" onClick={save} disabled={!dirty || saving}>
          {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}Save
        </Button>
      ) : undefined}>
      {!canManage && <p className="mb-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">Only the company owner or an administrator can change these settings.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex items-start justify-between gap-3 rounded-md border border-slate-200 p-3 md:col-span-2">
          <div>
            <Label htmlFor="afc-enabled" className="text-sm font-semibold">Enable Advanced Flock Costing &amp; Profitability</Label>
            <p className="text-xs text-slate-500">
              Off by default. When on, flock establishment cost, batch cost per egg and crate, shared-cost allocation and batch profitability become available.
              Your Standard P&amp;L keeps working exactly as it does now.
              {draft.enabledAt && <> First switched on {draft.enabledAt.slice(0, 10)}{draft.enabledBy ? ` by ${draft.enabledBy}` : ""}.</>}
            </p>
          </div>
          <Switch id="afc-enabled" checked={draft.enabled} disabled={!canManage} onCheckedChange={(v) => set("enabled", v)} />
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Shared-cost allocation</Label>
          <Select value={draft.allocationMode} disabled={!canManage} onValueChange={(v) => set("allocationMode", v as AllocationMode)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
          </Select>
          <p className="text-xs text-slate-500">{help(MODES, draft.allocationMode)}</p>
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Which batches are analysed</Label>
          <Select value={draft.participationScope} disabled={!canManage} onValueChange={(v) => set("participationScope", v as ParticipationScope)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="AllBatches">All batches (switch individual ones off)</SelectItem>
              <SelectItem value="SelectedBatches">Only the batches I select</SelectItem>
            </SelectContent>
          </Select>
          {draft.participationScope === "SelectedBatches" && (
            <label className="mt-1 flex items-center gap-2 text-xs text-slate-600">
              <Switch checked={draft.newBatchesDefault} disabled={!canManage} onCheckedChange={(v) => set("newBatchesDefault", v)} />
              Include batches started after the feature was switched on
            </label>
          )}
          <p className="text-xs text-slate-500">Reports always say whether they cover every batch or only some.</p>
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Mortality</Label>
          <Select value={draft.mortalityPolicy} disabled={!canManage} onValueChange={(v) => set("mortalityPolicy", v as MortalityPolicy)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{MORTALITY.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
          </Select>
          <p className="text-xs text-slate-500">{help(MORTALITY, draft.mortalityPolicy)}</p>
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Spreading the flock establishment cost</Label>
          <Select value={draft.amortisationMethod} disabled={!canManage} onValueChange={(v) => set("amortisationMethod", v as AmortisationMethod)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{AMORT.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
          </Select>
          <p className="text-xs text-slate-500">{help(AMORT, draft.amortisationMethod)}</p>
        </div>
        <div className="space-y-1 md:col-span-2">
          <Label className="text-xs">Stage weights for bird-day splits</Label>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="flex items-center gap-2">Rearing bird-day counts
              <Input type="number" min={0} max={100} step="0.1" className="h-8 w-20" disabled={!canManage}
                value={draft.rearingWeight} onChange={(e) => set("rearingWeight", Number(e.target.value))} /></span>
            <span className="flex items-center gap-2">Laying bird-day counts
              <Input type="number" min={0} max={100} step="0.1" className="h-8 w-20" disabled={!canManage}
                value={draft.layingWeight} onChange={(e) => set("layingWeight", Number(e.target.value))} /></span>
          </div>
          <p className="text-xs text-slate-500">
            Used only when a shared cost is split by bird-days. 1 and 1 counts every bird equally. If your growing birds use, say, half the
            power or water of your layers, enter 0.5 and 1. VisibilityCore does not assume a ratio for you.
          </p>
        </div>
        <div className="space-y-1 md:col-span-2">
          <Label className="text-xs">Costs that build a flock&apos;s establishment cost (before laying starts)</Label>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {ESTABLISHMENT_CATEGORIES.map((c) => (
              <label key={c} className="flex items-center gap-1.5 text-sm">
                <Checkbox checked={draft.establishmentCategories.includes(c)} disabled={!canManage}
                  onCheckedChange={(v) => set("establishmentCategories", v === true ? [...draft.establishmentCategories, c] : draft.establishmentCategories.filter((x) => x !== c))} />
                {categoryLabel(c)}
              </label>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            Unticked categories stay ordinary period costs even while the flock is rearing. Administrative, financing and owner items are never establishment cost.
          </p>
        </div>
      </div>
      <p className="mt-4 text-xs text-slate-500">
        This is management analysis, not a statutory accounting policy. It does not claim to follow IFRS, IFRS for SMEs or US GAAP for biological assets.
      </p>
    </Section>
  )
}
