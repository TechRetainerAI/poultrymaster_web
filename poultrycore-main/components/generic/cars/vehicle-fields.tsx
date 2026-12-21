"use client"

// The car's details form (migration 553), shared by "Buy / receive a car" and "Edit" on the car
// file. Sections show only when they apply: shipping & customs for an import, the seller and
// papers for a car bought in Ghana / a trade-in / consignment, consignment terms for consignment.

import type { ReactNode } from "react"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { F, Warnings } from "./car-shell"
import type { CarVehicleInput } from "@/lib/api/generic-cars"
import {
  ACQUISITIONS, BODY_TYPES, CONDITIONS, CURRENCIES, DRIVETRAINS, FUEL_TYPES, PLATE_COUNTRIES, SOURCE_COUNTRIES, TRANSMISSIONS,
  ghanaCardProblem, importWarnings, localBuyWarnings, toCedis, vinProblem,
} from "@/lib/generic/cars"

import { companyCurrency } from "@/lib/currency"
export type VehicleForm = CarVehicleInput

export const emptyVehicle = (): VehicleForm => ({
  vin: "", make: "", model: "", condition: "ForeignUsed", acquisition: "Import", steering: "LHD", mileageUnit: "km",
  currency: "USD", hasVrc: false, hasTitle: false, hasCustomsPapers: false, customsVerified: false,
  lienCleared: false, policeCleared: false,
})

const num = (s: string) => (s.trim() === "" ? null : Number(s))

export function Section({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <section className="rounded-lg border bg-white p-4 space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
        {note && <p className="text-xs text-slate-500">{note}</p>}
      </div>
      {children}
    </section>
  )
}

function Pick({ value, onChange, options, placeholder }: {
  value: string | null | undefined; onChange: (v: string) => void
  options: readonly (string | { value: string; label: string })[]; placeholder?: string
}) {
  return (
    <Select value={value ?? ""} onValueChange={onChange}>
      <SelectTrigger><SelectValue placeholder={placeholder ?? "Choose"} /></SelectTrigger>
      <SelectContent>
        {options.map((o) => typeof o === "string"
          ? <SelectItem key={o} value={o}>{o}</SelectItem>
          : <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

function Tick({ checked, onChange, label }: { checked?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700">
      <Checkbox checked={!!checked} onCheckedChange={(v) => onChange(v === true)} /> {label}
    </label>
  )
}

export function VehicleFields({ v, set, hideAcquisition, showPrices = true, canSeeCost }: {
  v: VehicleForm
  set: (patch: Partial<VehicleForm>) => void
  /** The buy page picks how the car comes in itself. */
  hideAcquisition?: boolean
  showPrices?: boolean
  canSeeCost?: boolean
}) {
  const isImport = v.acquisition === "Import"
  const fromPerson = v.acquisition === "LocalPurchase" || v.acquisition === "TradeIn" || v.acquisition === "Consignment"
  const vinErr = v.vin ? vinProblem(v.vin) : null
  const cardErr = ghanaCardProblem(v.ownerGhanaCard)
  const warnings = [...importWarnings(v), ...localBuyWarnings(v)]

  return (
    <div className="space-y-4">
      {!hideAcquisition && (
        <Section title="Condition and how we got it">
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Condition"><Pick value={v.condition} onChange={(x) => set({ condition: x as VehicleForm["condition"] })} options={CONDITIONS} /></F>
            <F label="How we got it"><Pick value={v.acquisition} onChange={(x) => set({ acquisition: x as VehicleForm["acquisition"] })} options={ACQUISITIONS} /></F>
          </div>
        </Section>
      )}

      <Section title="The car">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <F label="Chassis number (VIN) *" className="sm:col-span-2" hint={vinErr ?? "17 characters on most cars since 1981"}>
            <Input value={v.vin} onChange={(e) => set({ vin: e.target.value.toUpperCase() })} maxLength={40} className="font-mono" />
          </F>
          <F label="Make *"><Input value={v.make} onChange={(e) => set({ make: e.target.value })} placeholder="Toyota" maxLength={60} /></F>
          <F label="Model *"><Input value={v.model} onChange={(e) => set({ model: e.target.value })} placeholder="Corolla" maxLength={60} /></F>
          <F label="Trim / version"><Input value={v.trimLevel ?? ""} onChange={(e) => set({ trimLevel: e.target.value })} placeholder="LE, XLE…" maxLength={60} /></F>
          <F label="Year of manufacture"><Input type="number" value={v.yearMade ?? ""} onChange={(e) => set({ yearMade: num(e.target.value) })} /></F>
          <F label="Engine (cc)"><Input type="number" value={v.engineCc ?? ""} onChange={(e) => set({ engineCc: num(e.target.value) })} placeholder="1800" /></F>
          <F label="Fuel"><Pick value={v.fuelType} onChange={(x) => set({ fuelType: x })} options={FUEL_TYPES} /></F>
          <F label="Gearbox"><Pick value={v.transmission} onChange={(x) => set({ transmission: x })} options={TRANSMISSIONS} /></F>
          <F label="Drive"><Pick value={v.drivetrain} onChange={(x) => set({ drivetrain: x })} options={DRIVETRAINS} /></F>
          <F label="Body"><Pick value={v.bodyType} onChange={(x) => set({ bodyType: x })} options={BODY_TYPES} /></F>
          <F label="Steering"><Pick value={v.steering} onChange={(x) => set({ steering: x as "LHD" | "RHD" })} options={[{ value: "LHD", label: "Left-hand drive" }, { value: "RHD", label: "Right-hand drive" }]} /></F>
          <F label="Exterior colour"><Input value={v.exteriorColour ?? ""} onChange={(e) => set({ exteriorColour: e.target.value })} maxLength={40} /></F>
          <F label="Interior colour"><Input value={v.interiorColour ?? ""} onChange={(e) => set({ interiorColour: e.target.value })} maxLength={40} /></F>
          <F label="Mileage">
            <div className="flex gap-2">
              <Input type="number" value={v.mileage ?? ""} onChange={(e) => set({ mileage: num(e.target.value) })} />
              <div className="w-24"><Pick value={v.mileageUnit} onChange={(x) => set({ mileageUnit: x as "km" | "miles" })} options={["km", "miles"]} /></div>
            </div>
          </F>
          <F label="Plate number" hint={v.condition === "GhanaUsed" ? undefined : "Leave empty until registered"}>
            <Input value={v.plateNo ?? ""} onChange={(e) => set({ plateNo: e.target.value.toUpperCase() })} placeholder="e.g. GR 1234-24" maxLength={20} />
          </F>
          <F label="Plate country">
            <Pick value={v.plateCountry} onChange={(x) => set({ plateCountry: x })} options={PLATE_COUNTRIES} placeholder="Choose country" />
          </F>
          <F label="Keys"><Input type="number" value={v.keyCount ?? ""} onChange={(e) => set({ keyCount: num(e.target.value) })} /></F>
        </div>
      </Section>

      {showPrices && (
        <Section title="Selling price" note="The lowest price is the floor: staff cannot sell below it; the owner or an admin can.">
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="Asking price"><Input type="number" value={v.askingPrice ?? ""} onChange={(e) => set({ askingPrice: num(e.target.value) })} /></F>
            <F label="Lowest price (floor)"><Input type="number" value={v.floorPrice ?? ""} onChange={(e) => set({ floorPrice: num(e.target.value) })} /></F>
          </div>
        </Section>
      )}

      {isImport && (
        <Section title="Bought abroad, shipping and customs">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <F label="Bought from (auction / dealer)"><Input value={v.sourceName ?? ""} onChange={(e) => set({ sourceName: e.target.value })} placeholder="Copart, IAAI, Manheim…" maxLength={150} /></F>
            <F label="Country"><Pick value={v.sourceCountry} onChange={(x) => set({ sourceCountry: x })} options={SOURCE_COUNTRIES} /></F>
            {canSeeCost !== false && (<>
              <F label="Currency"><Pick value={v.currency} onChange={(x) => set({ currency: x })} options={CURRENCIES.map((c) => ({ value: c.code, label: `${c.symbol} ${c.code} — ${c.name}` }))} /></F>
              <F label="Exchange rate"><Input type="number" step="0.0001" value={v.exchangeRate ?? ""} onChange={(e) => set({ exchangeRate: num(e.target.value) })} /></F>
              <F label={`Price paid abroad (${v.currency ?? "foreign"})`} hint={v.foreignPrice && v.exchangeRate ? `= ${companyCurrency().symbol} ${toCedis(v.foreignPrice, v.exchangeRate).toLocaleString()}` : undefined}>
                <Input type="number" value={v.foreignPrice ?? ""} onChange={(e) => set({ foreignPrice: num(e.target.value) })} />
              </F>
            </>)}
            <F label="Bill of lading no."><Input value={v.blNumber ?? ""} onChange={(e) => set({ blNumber: e.target.value })} maxLength={60} /></F>
            <F label="Vessel"><Input value={v.vesselName ?? ""} onChange={(e) => set({ vesselName: e.target.value })} maxLength={80} /></F>
            <F label="Container no." hint="Cars in one container can share a bill"><Input value={v.containerNo ?? ""} onChange={(e) => set({ containerNo: e.target.value.toUpperCase() })} maxLength={30} /></F>
            <F label="ICUMS declaration ref."><Input value={v.icumsRef ?? ""} onChange={(e) => set({ icumsRef: e.target.value })} maxLength={60} /></F>
            <F label="CCVR ref."><Input value={v.ccvrRef ?? ""} onChange={(e) => set({ ccvrRef: e.target.value })} maxLength={60} /></F>
            <F label="Expected arrival (ETA)"><Input type="date" value={v.eta ?? ""} onChange={(e) => set({ eta: e.target.value })} /></F>
            <F label="Arrived at port"><Input type="date" value={v.arrivedDate ?? ""} onChange={(e) => set({ arrivedDate: e.target.value })} /></F>
            <F label="Cleared from port"><Input type="date" value={v.clearedDate ?? ""} onChange={(e) => set({ clearedDate: e.target.value })} /></F>
          </div>
          <div className="flex flex-wrap gap-4">
            <Tick checked={v.hasCustomsPapers} onChange={(x) => set({ hasCustomsPapers: x })} label="Customs papers in hand" />
          </div>
        </Section>
      )}

      {fromPerson && (
        <Section title={v.acquisition === "Consignment" ? "Owner (selling through us)" : v.acquisition === "TradeIn" ? "Trade-in: the customer's car" : "Seller and papers"}
          note="Check every paper before paying: the DVLA only changes ownership with the seller's signed transfer and the original documents.">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <F label="Name *"><Input value={v.ownerName ?? ""} onChange={(e) => set({ ownerName: e.target.value })} maxLength={150} /></F>
            <F label="Phone"><Input value={v.ownerPhone ?? ""} onChange={(e) => set({ ownerPhone: e.target.value })} maxLength={30} /></F>
            <F label="Ghana Card PIN" hint={cardErr ?? undefined}><Input value={v.ownerGhanaCard ?? ""} onChange={(e) => set({ ownerGhanaCard: e.target.value.toUpperCase() })} placeholder="GHA-123456789-0" maxLength={30} /></F>
            <F label="Address"><Input value={v.ownerAddress ?? ""} onChange={(e) => set({ ownerAddress: e.target.value })} /></F>
            <F label="Roadworthy expires"><Input type="date" value={v.roadworthyExpiry ?? ""} onChange={(e) => set({ roadworthyExpiry: e.target.value })} /></F>
            <F label="Insurance expires"><Input type="date" value={v.insuranceExpiry ?? ""} onChange={(e) => set({ insuranceExpiry: e.target.value })} /></F>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Tick checked={v.hasVrc} onChange={(x) => set({ hasVrc: x })} label="VRC handed over" />
            <Tick checked={v.hasTitle} onChange={(x) => set({ hasTitle: x })} label="Certificate of Title handed over" />
            <Tick checked={v.hasCustomsPapers} onChange={(x) => set({ hasCustomsPapers: x })} label="Customs papers handed over" />
            <Tick checked={v.customsVerified} onChange={(x) => set({ customsVerified: x })} label="Duty status checked with Customs (GRA)" />
            <Tick checked={v.lienCleared} onChange={(x) => set({ lienCleared: x })} label="No loan / lien on the car" />
            <Tick checked={v.policeCleared} onChange={(x) => set({ policeCleared: x })} label="Police check: not reported stolen" />
          </div>
          {v.acquisition === "Consignment" && (
            <div className="grid gap-3 sm:grid-cols-3 border-t pt-3">
              <F label="Owner gets a fixed amount" hint="Leave empty to use a commission instead"><Input type="number" value={v.consignOwnerPrice ?? ""} onChange={(e) => set({ consignOwnerPrice: num(e.target.value) })} /></F>
              <F label="…or our commission (% of the sale)"><Input type="number" step="0.1" value={v.consignCommissionPct ?? ""} onChange={(e) => set({ consignCommissionPct: num(e.target.value) })} /></F>
            </div>
          )}
        </Section>
      )}

      <Warnings items={warnings} />

      <Section title="Notes">
        <Textarea value={v.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} rows={2} placeholder="Anything worth knowing: accident history, service record, extras…" />
      </Section>
    </div>
  )
}
