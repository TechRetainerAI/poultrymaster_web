"use client"

// 701: the product form's "Inventory Tracking Method" section.
// The method decides how stock of this item is identified on purchases, sales,
// adjustments and transfers. Changing it needs the item to have no stock; an
// item that already holds stock is converted instead (Convert tracking).

import { Plus, Trash2, Lock, Boxes, Layers, Hash } from "lucide-react"
import { FormSection, FormField } from "@/components/ui/form-section"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import {
  IDENTIFIER_PRESETS, TRACKING_METHODS,
  type TrackingMethod, type TrackingSettings, type ExtraIdentifier,
} from "@/lib/api/generic-inventory-tracking"

const ICONS: Record<TrackingMethod, typeof Boxes> = { Quantity: Boxes, Batch: Layers, Serial: Hash }

export function TrackingMethodSection({
  method, onMethodChange, settings, onSettingsChange, lockedReason, identifierLocked, onConvert,
}: {
  method: TrackingMethod
  onMethodChange: (m: TrackingMethod) => void
  settings: TrackingSettings
  onSettingsChange: (patch: Partial<TrackingSettings>) => void
  /** why the method cannot change now (the item holds stock); null = free to change */
  lockedReason: string | null
  /** items already exist: the identifier type is part of their identity */
  identifierLocked: boolean
  onConvert?: () => void
}) {
  const setExtra = (i: number, patch: Partial<ExtraIdentifier>) =>
    onSettingsChange({ extraIdentifiers: settings.extraIdentifiers.map((x, j) => (j === i ? { ...x, ...patch } : x)) })

  return (
    <FormSection title="Inventory Tracking Method" color="indigo" columns={1}>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Inventory tracking method">
        {TRACKING_METHODS.map((m) => {
          const Icon = ICONS[m.value]
          const active = method === m.value
          const disabled = lockedReason != null && !active
          return (
            <button
              key={m.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onMethodChange(m.value)}
              className={cn(
                "rounded-lg border p-3 text-left transition-colors",
                active ? "border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500" : "border-slate-200 bg-white hover:bg-slate-50",
                disabled && "cursor-not-allowed opacity-50 hover:bg-white",
              )}
            >
              <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                <Icon className="h-4 w-4 text-indigo-600" /> {m.label}
              </div>
              <p className="mt-1 text-xs text-slate-600">{m.description}</p>
              <p className="mt-1 text-xs text-slate-400">{m.examples}</p>
            </button>
          )
        })}
      </div>
      {lockedReason && (
        <div className="flex items-start gap-2 rounded-md bg-amber-50 p-2 text-xs text-amber-800">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {lockedReason}
            {onConvert && method === "Quantity" && (
              <> <button type="button" className="font-medium underline" onClick={onConvert}>Convert tracking</button></>
            )}
          </span>
        </div>
      )}

      {method === "Batch" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <ToggleRow id="trk-lot" label="Require a batch / lot number" checked={settings.requireLotNumber}
            hint="Without it, each batch still gets an internal reference (B0001…)."
            onChange={(v) => onSettingsChange({ requireLotNumber: v })} />
          <ToggleRow id="trk-exp" label="Require an expiry date" checked={settings.requireExpiry}
            onChange={(v) => onSettingsChange({ requireExpiry: v })} />
          <ToggleRow id="trk-mfg" label="Require a manufacturing date" checked={settings.requireMfgDate}
            onChange={(v) => onSettingsChange({ requireMfgDate: v })} />
          <ToggleRow id="trk-block" label="Stop expired stock being sold" checked={settings.blockExpiredSales}
            hint="Expired stock stays on record until written off or returned."
            onChange={(v) => onSettingsChange({ blockExpiredSales: v })} />
          <FormField label="Suggest batches on sales by">
            <Select value={settings.pickMethod} onValueChange={(v) => onSettingsChange({ pickMethod: v as TrackingSettings["pickMethod"] })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="FEFO">Earliest expiry first (FEFO)</SelectItem>
                <SelectItem value="FIFO">Earliest received first</SelectItem>
                <SelectItem value="Manual">No suggestion: pick by hand</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Warn when expiry is within (days)">
            <NumberInput min="0" step="1" value={String(settings.expiryWarnDays)}
              onChange={(e) => onSettingsChange({ expiryWarnDays: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
          </FormField>
          <p className="text-xs text-slate-500 sm:col-span-2">
            Picking batches decides which physical stock leaves. The cost of what leaves still follows the item&apos;s costing method.
          </p>
        </div>
      )}

      {method === "Serial" && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Identifier type" hint={identifierLocked ? "Fixed: items of this product already use it." : undefined}>
              <Select
                value={IDENTIFIER_PRESETS.some((p) => p.key === settings.identifierKey) ? settings.identifierKey : "custom"}
                disabled={identifierLocked}
                onValueChange={(v) => {
                  if (v === "custom") return onSettingsChange({ identifierKey: "custom", identifierLabel: "" })
                  const p = IDENTIFIER_PRESETS.find((x) => x.key === v)!
                  onSettingsChange({ identifierKey: p.key, identifierLabel: p.label, identifierScope: p.scope })
                }}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {IDENTIFIER_PRESETS.map((p) => <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>)}
                  <SelectItem value="custom">Other (name it)</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Label shown on screens">
              <Input value={settings.identifierLabel} maxLength={60}
                onChange={(e) => onSettingsChange({ identifierLabel: e.target.value })} placeholder="e.g. Frame number" />
            </FormField>
            <FormField label="Must be unique across" hint={identifierLocked ? "Fixed once items exist." : undefined}>
              <Select value={settings.identifierScope} disabled={identifierLocked}
                onValueChange={(v) => onSettingsChange({ identifierScope: v as "Product" | "Company" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Product">This product only</SelectItem>
                  <SelectItem value="Company">Every product in the company (VIN, IMEI)</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between">
              <Label className="text-sm">Other identifiers (optional)</Label>
              <Button type="button" variant="ghost" size="sm"
                onClick={() => onSettingsChange({ extraIdentifiers: [...settings.extraIdentifiers, { key: "", label: "", unique: false }] })}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add
              </Button>
            </div>
            {settings.extraIdentifiers.length === 0 && (
              <p className="text-xs text-slate-500">For example IMEI 2 on a phone, or registration number on a vehicle.</p>
            )}
            {settings.extraIdentifiers.map((x, i) => (
              <div key={i} className="mb-2 flex items-center gap-2">
                <Input className="flex-1" placeholder="Label, e.g. IMEI 2" value={x.label}
                  onChange={(e) => setExtra(i, { label: e.target.value, key: x.key || slug(e.target.value) })} />
                <label className="flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-600">
                  <Switch checked={x.unique} onCheckedChange={(v) => setExtra(i, { unique: v })} /> Unique
                </label>
                <Button type="button" variant="ghost" size="icon" aria-label="Remove identifier"
                  onClick={() => onSettingsChange({ extraIdentifiers: settings.extraIdentifiers.filter((_, j) => j !== i) })}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            Each item&apos;s own cost is kept, and that exact cost is used when it is sold (specific identification).
          </p>
        </div>
      )}
    </FormSection>
  )
}

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 30)

function ToggleRow({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-slate-200 p-2">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <div>
        <Label htmlFor={id} className="cursor-pointer text-sm">{label}</Label>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
    </div>
  )
}
