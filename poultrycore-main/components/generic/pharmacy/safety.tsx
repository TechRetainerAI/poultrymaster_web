"use client"

// 539: who a medicine is for. The fields (New medicine and Medicines), the small badges and the
// "about this medicine" panel at the Pharmacy till, so the person at the counter can check before
// selling: age group, pregnancy, breastfeeding, warnings, and what it is for.

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { Medicine, MedicineAgeGroup, MedicineSafety } from "@/lib/api/generic-pharmacy"
import { AGE_GROUPS, MEDICINE_CLASSES, SAFETY_LEVELS, safetyNotes, type SafetyNote } from "@/lib/generic/pharmacy"
import { ClassBadge } from "./badges"

export type SafetyForm = { ageGroup: MedicineAgeGroup | ""; pregnancy: MedicineSafety | ""; breastfeeding: MedicineSafety | ""; warnings: string }
export const EMPTY_SAFETY: SafetyForm = { ageGroup: "", pregnancy: "", breastfeeding: "", warnings: "" }

export const safetyFormFrom = (m?: Partial<Medicine> | null): SafetyForm => ({
  ageGroup: m?.ageGroup ?? "", pregnancy: m?.pregnancy ?? "", breastfeeding: m?.breastfeeding ?? "", warnings: m?.warnings ?? "",
})
/** Always sends all four, so clearing a field on the form clears it in the database. */
export const safetyInputFrom = (f: SafetyForm) => ({
  ageGroup: f.ageGroup || null, pregnancy: f.pregnancy || null, breastfeeding: f.breastfeeding || null,
  warnings: f.warnings.trim() || null,
})

const NONE = "__none"

/** The four fields, laid out for a 2-column form grid (each child is one grid cell). */
export function SafetyFields({ value, onChange }: { value: SafetyForm; onChange: (patch: Partial<SafetyForm>) => void }) {
  const pick = <T extends string>(v: string) => (v === NONE ? "" : v) as T | ""
  return (
    <>
      <div>
        <Label className="text-sm">Who it is for</Label>
        <Select value={value.ageGroup || NONE} onValueChange={(v) => onChange({ ageGroup: pick<MedicineAgeGroup>(v) })}>
          <SelectTrigger><SelectValue placeholder="Not set" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not set</SelectItem>
            {AGE_GROUPS.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label className="text-sm">Pregnancy</Label>
        <Select value={value.pregnancy || NONE} onValueChange={(v) => onChange({ pregnancy: pick<MedicineSafety>(v) })}>
          <SelectTrigger><SelectValue placeholder="Not set" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not set</SelectItem>
            {SAFETY_LEVELS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label} in pregnancy</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label className="text-sm">Breastfeeding</Label>
        <Select value={value.breastfeeding || NONE} onValueChange={(v) => onChange({ breastfeeding: pick<MedicineSafety>(v) })}>
          <SelectTrigger><SelectValue placeholder="Not set" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not set</SelectItem>
            {SAFETY_LEVELS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label} when breastfeeding</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label className="text-sm">Warnings</Label>
        <Input value={value.warnings} maxLength={500} placeholder="e.g. Take with food. Not for people with asthma or ulcers."
          onChange={(e) => onChange({ warnings: e.target.value })} />
      </div>
    </>
  )
}

const TONE: Record<SafetyNote["tone"], string> = {
  ok: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  warn: "bg-amber-50 text-amber-800 ring-amber-200",
  stop: "bg-rose-50 text-rose-700 ring-rose-200",
}

export function SafetyBadges({ m, className }: { m: Partial<Medicine>; className?: string }) {
  const notes = safetyNotes(m)
  if (!notes.length) return null
  return (
    <div className={`flex flex-wrap gap-1 ${className ?? ""}`}>
      {notes.map((n) => <span key={n.text} className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ${TONE[n.tone]}`}>{n.text}</span>)}
    </div>
  )
}

/** "About this medicine" at the till. */
export function MedicineInfoDialog({ m, onClose }: { m: Medicine | null; onClose: () => void }) {
  const row = (label: string, value?: string | null) => value ? (
    <div className="grid grid-cols-[120px_1fr] gap-2 border-t py-1.5 text-sm"><span className="text-slate-500">{label}</span><span>{value}</span></div>
  ) : null
  const safety = (v?: MedicineSafety | null) => SAFETY_LEVELS.find((s) => s.value === v)?.label
  return (
    <Dialog open={!!m} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        {m && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">{m.productName} {m.isMedicine && <ClassBadge cls={m.medicineClass} />}</DialogTitle>
              <DialogDescription>{[m.genericName, m.strength, m.dosageForm].filter(Boolean).join(" · ") || "About this medicine"}</DialogDescription>
            </DialogHeader>
            <SafetyBadges m={m} />
            <div>
              {row("What it is for", m.description)}
              {row("Who it is for", AGE_GROUPS.find((a) => a.value === m.ageGroup)?.label)}
              {row("Pregnancy", safety(m.pregnancy))}
              {row("Breastfeeding", safety(m.breastfeeding))}
              {row("Warnings", m.warnings)}
              {row("Class", m.isMedicine ? MEDICINE_CLASSES.find((c) => c.value === m.medicineClass)?.label : null)}
              {row("Storage", m.storageNote)}
              {row("Manufacturer", m.manufacturer)}
            </div>
            {!m.description && !m.ageGroup && !m.pregnancy && !m.breastfeeding && !m.warnings && (
              <p className="text-xs text-slate-500">Nothing set yet. Add it in Pharmacy → Medicines (Edit), or on the item in Products &amp; Services.</p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
