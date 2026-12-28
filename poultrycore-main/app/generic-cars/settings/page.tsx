"use client"

// Car dealership -> Dealership settings (migration 554): the dealer's own setup, filled in once,
// like Clothing's "new / second-hand / both" and the Pharmacy shop type.
//   - which cars you sell (brand new, foreign used / home used, Ghana used);
//   - how cars come in (import, distributor, from a person, trade-in, consignment);
//   - the currency imports are priced in;
//   - deals: who does the DVLA work, usual number of instalments, smallest deposit, agent commission;
//   - when a car counts as slow-moving;
//   - your warranty words (on the invoice) and extra agreement terms (on the sale agreement).
// The Buy, Counter and print pages use these as their starting values. Only the owner / an admin
// can save (the server checks); staff see the values read-only.

import { useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CheckCircle2, Loader2, Save } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { CarShell, F } from "@/components/generic/cars/car-shell"
import { Section } from "@/components/generic/cars/vehicle-fields"
import { DEFAULT_CAR_SETTINGS, reloadCarSettings } from "@/components/generic/cars/use-car-settings"
import { ProjectsOffNote } from "@/components/generic/cars/projects-off-note"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { DEFAULT_SELL_STAGES } from "@/lib/generic/car-sell-check"
import { getCarSettings, getCarSetup, saveCarSettings, type CarSettings } from "@/lib/api/generic-cars"
import { ACQUISITIONS, CONDITIONS, CURRENCIES, CURRENCY_CODES, DOC_TYPES, STATUSES, labelOf } from "@/lib/generic/cars"

const SELL_STAGE_CHOICES = ["Received", "InPrep", "Available"] as const

type Form = Omit<CarSettings, "saved" | "commissionPct" | "instalmentCount" | "minDepositPct" | "slowDays"> & {
  commissionPct: string; instalmentCount: string; minDepositPct: string; slowDays: string
}

const toForm = (s: CarSettings): Form => ({
  ...s, commissionPct: s.commissionPct == null ? "" : String(s.commissionPct),
  instalmentCount: String(s.instalmentCount), minDepositPct: String(s.minDepositPct), slowDays: String(s.slowDays),
})

export default function CarSettingsPage() {
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [f, setF] = useState<Form>(toForm(DEFAULT_CAR_SETTINGS))
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }))

  useEffect(() => {
    Promise.all([getCarSettings(), getCarSetup()])
      .then(([s, setup]) => { setF(toForm(s)); setSaved(s.saved); setIsAdmin(setup.canSeeCost) })
      .catch((e) => toast({ title: "Could not load the settings", description: e?.message, variant: "destructive" }))
      .finally(() => setLoading(false))
  }, [toast])

  const toggle = <T extends string>(list: T[], v: T): T[] => list.includes(v) ? list.filter((x) => x !== v) : [...list, v]

  const sellStages = f.sellStages?.length ? f.sellStages : f.sellStages ? [] : DEFAULT_SELL_STAGES
  const { enabled: projectsOn, isLoading: projectsLoading } = useProjectsEnabled()

  const problems: string[] = []
  if (!sellStages.length) problems.push("Tick at least one stage a car can be sold at.")
  if (!f.dealsIn.length) problems.push("Tick at least one kind of car you sell.")
  if (!f.acquisitions.length) problems.push("Tick at least one way cars come in.")
  const count = Number(f.instalmentCount)
  if (!(count >= 1 && count <= 120)) problems.push("Instalments must be between 1 and 120.")
  const dep = Number(f.minDepositPct)
  if (!(dep >= 0 && dep <= 100)) problems.push("The smallest deposit must be between 0 and 100%.")
  if (f.commissionPct !== "" && !(Number(f.commissionPct) >= 0 && Number(f.commissionPct) <= 100)) problems.push("Commission must be between 0 and 100%.")
  const slow = Number(f.slowDays)
  if (!(slow >= 7 && slow <= 730)) problems.push("Slow-moving days must be between 7 and 730.")

  async function save() {
    if (problems.length) { toast({ title: "Not yet", description: problems[0], variant: "destructive" }); return }
    setSaving(true)
    try {
      await saveCarSettings({
        dealsIn: f.dealsIn, acquisitions: f.acquisitions, importCurrency: f.importCurrency, registrationBy: f.registrationBy,
        instalmentCount: count, minDepositPct: dep, commissionPct: f.commissionPct === "" ? null : Number(f.commissionPct),
        slowDays: slow, warrantyText: f.warrantyText || null, agreementTerms: f.agreementTerms || null,
        // Phase 4
        enabled: f.enabled !== false, importTracking: f.importTracking !== false, allowReservations: f.allowReservations !== false,
        allowDeposits: f.allowDeposits !== false, allowPartialPayments: f.allowPartialPayments !== false, enforceFloorPrice: f.enforceFloorPrice !== false,
        releaseRequiresFullPayment: f.releaseRequiresFullPayment !== false, releaseRequiresApproval: !!f.releaseRequiresApproval,
        consignmentTreatment: f.consignmentTreatment ?? "Agency", reservationDays: Number(f.reservationDays) || 7,
        transitDelayDays: Number(f.transitDelayDays) || 14, locations: (f.locations ?? []).filter(Boolean),
        stockPrefix: f.stockPrefix || "CAR-", vinStrict: !!f.vinStrict, sellStages, requiredDocs: f.requiredDocs,
      })
      setSaved(true); reloadCarSettings()
      toast({ title: "Dealership settings saved" })
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  if (loading) return <CarShell title="Dealership settings"><div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div></CarShell>

  const ro = !isAdmin
  return (
    <CarShell title="Dealership settings" subtitle="Set once: the kinds of cars you sell and how you do deals"
      actions={!ro && <Button onClick={save} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />} Save settings</Button>}>
      {ro && <p className="rounded-md border bg-white px-3 py-2 text-sm text-slate-600">Only the owner or an admin can change these settings.</p>}
      {saved && !ro && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4" /> Your dealership is set up. Next:
          <Link className="underline" href="/generic-cars/buy">receive your first car</Link> or
          <Link className="underline" href="/generic-products">add spare parts and accessories</Link>.
        </div>
      )}

      <fieldset disabled={ro} className="space-y-4">
        <Section title="1. Which cars do you sell?" note="The Buy page only offers these.">
          <div className="grid gap-2 sm:grid-cols-3">
            {CONDITIONS.map((c) => (
              <label key={c.value} className="flex items-start gap-2 rounded-lg border bg-white p-3 text-sm">
                <Checkbox checked={f.dealsIn.includes(c.value)} onCheckedChange={() => set({ dealsIn: toggle(f.dealsIn, c.value) })} />
                <span><b>{c.label}</b><span className="block text-xs text-slate-500">{c.hint}</span></span>
              </label>
            ))}
          </div>
        </Section>

        <Section title="2. How do cars come in?">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {ACQUISITIONS.map((a) => (
              <label key={a.value} className="flex items-start gap-2 rounded-lg border bg-white p-3 text-sm">
                <Checkbox checked={f.acquisitions.includes(a.value)} onCheckedChange={() => set({ acquisitions: toggle(f.acquisitions, a.value) })} />
                <span><b>{a.label}</b><span className="block text-xs text-slate-500">{a.hint}</span></span>
              </label>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="Imports are usually priced in" hint="The exchange rate is entered on each car">
              <Select value={f.importCurrency} onValueChange={(v) => set({ importCurrency: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{CURRENCIES.map((c) => <SelectItem key={c.code} value={c.code}>{c.symbol} {c.code} — {c.name}</SelectItem>)}</SelectContent>
              </Select>
            </F>
          </div>
        </Section>

        <Section title="3. How you do deals" note="Starting values on the Car sales counter; each sale can change them.">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <F label="DVLA registration / transfer usually done by">
              <Select value={f.registrationBy} onValueChange={(v) => set({ registrationBy: v as "Dealer" | "Buyer" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="Dealer">Us (the dealer)</SelectItem><SelectItem value="Buyer">The buyer</SelectItem></SelectContent>
              </Select>
            </F>
            <F label="Usual number of monthly instalments"><Input type="number" min={1} max={120} value={f.instalmentCount} onChange={(e) => set({ instalmentCount: e.target.value })} /></F>
            <F label="Smallest deposit (% of the price)" hint="Staff cannot take less on instalments or a bank loan; 0 = no rule">
              <Input type="number" min={0} max={100} value={f.minDepositPct} onChange={(e) => set({ minDepositPct: e.target.value })} />
            </F>
            <F label="Usual agent commission (%)" hint="Leave empty if you do not use agents">
              <Input type="number" min={0} max={100} value={f.commissionPct} onChange={(e) => set({ commissionPct: e.target.value })} />
            </F>
            <F label="A car is slow-moving after (days)" hint="Flagged on Vehicle stock and Car reports">
              <Input type="number" min={7} max={730} value={f.slowDays} onChange={(e) => set({ slowDays: e.target.value })} />
            </F>
          </div>
        </Section>

        <Section title="4. What this dealership uses" note="Pages you switch off are hidden from the menu. Nothing already recorded is changed.">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {([
              ["enabled", "Car dealership pages are on", "Switch off to hide the whole Car Dealership Management group."],
              ["importTracking", "We import cars", "Shows Importation & preparation: shipments, port, clearing."],
              ["allowReservations", "We reserve cars for customers", "Shows Reservations & deposits."],
              ["allowDeposits", "We take deposits", "A deposit is the customer's credit until the car is sold."],
              ["allowPartialPayments", "Buyers may pay in parts", "Off = a car is sold only when fully paid."],
              ["enforceFloorPrice", "Enforce each car's lowest price", "Only people allowed to override may sell below it."],
              ["releaseRequiresFullPayment", "Release a car only when fully paid", "Someone allowed to override can release earlier, with a reason."],
              ["releaseRequiresApproval", "Release needs approval", "A manager approves before the car leaves."],
              ["vinStrict", "Check VINs strictly (17 characters)", "Off = chassis numbers of any length are accepted."],
            ] as const).map(([k, l, h]) => (
              <label key={k} className="flex items-start gap-2 rounded-lg border bg-white p-3 text-sm">
                <Checkbox checked={k === "releaseRequiresApproval" || k === "vinStrict" ? !!f[k] : f[k] !== false}
                  onCheckedChange={(x) => set({ [k]: x === true } as Partial<Form>)} />
                <span><b>{l}</b><span className="block text-xs text-slate-500">{h}</span></span>
              </label>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <F label="Consignment cars are sold as" hint="Agency: only our commission is revenue">
              <Select value={f.consignmentTreatment ?? "Agency"} onValueChange={(v) => set({ consignmentTreatment: v as "Agency" | "Principal" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="Agency">Agent for the owner</SelectItem><SelectItem value="Principal">Bought from the owner, then sold</SelectItem></SelectContent>
              </Select>
            </F>
            <F label="A reservation lasts (days)"><Input type="number" min={1} value={String(f.reservationDays ?? 7)} onChange={(e) => set({ reservationDays: Number(e.target.value) })} /></F>
            <F label="Flag a car in transit after (days)"><Input type="number" min={1} value={String(f.transitDelayDays ?? 14)} onChange={(e) => set({ transitDelayDays: Number(e.target.value) })} /></F>
            <F label="Stock number starts with"><Input value={f.stockPrefix ?? "CAR-"} onChange={(e) => set({ stockPrefix: e.target.value })} /></F>
            <F label="Yards / showrooms" hint="One per line" className="sm:col-span-2">
              <Textarea rows={2} value={(f.locations ?? []).join("\n")} onChange={(e) => set({ locations: e.target.value.split("\n") })} />
            </F>
          </div>
          <div className="space-y-1" data-testid="sell-stages">
            <span className="text-xs font-medium text-slate-600">A car can be sold or reserved when it is</span>
            <div className="flex flex-wrap gap-4">
              {SELL_STAGE_CHOICES.map((s) => (
                <label key={s} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={sellStages.includes(s)} onCheckedChange={() => set({ sellStages: toggle(sellStages, s) })} /> {labelOf(STATUSES, s)}
                </label>
              ))}
            </div>
            <span className="block text-[11px] text-slate-400">Untick “In prep / repairs” to hide Sell and Reserve until the car is ready.</span>
          </div>
          {!projectsOn && !projectsLoading && <ProjectsOffNote />}
        </Section>

        <Section title="Older cars" note="Cars recorded before this version of the dealership pages are connected to stock one by one, with a preview first.">
          <Button asChild variant="outline"><Link href="/generic-cars/connect">Connect older cars</Link></Button>
        </Section>

        <Section title="5. Documents needed before a car is released" note="The car cannot leave until each ticked paper is uploaded on its Documents tab (someone allowed to override can still release it, with a reason).">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="required-docs">
            {DOC_TYPES.filter((d) => !["Photo", "Other", "Gate pass (signed)"].includes(d)).map((d) => (
              <label key={d} className="flex items-center gap-2 text-sm">
                <Checkbox checked={(f.requiredDocs ?? []).includes(d)} onCheckedChange={() => set({ requiredDocs: toggle(f.requiredDocs ?? [], d) })} /> {d}
              </label>
            ))}
          </div>
        </Section>

        <Section title="6. Printed papers">
          <F label="Warranty / after-sales words (printed on the invoice)">
            <Textarea rows={2} value={f.warrantyText ?? ""} onChange={(e) => set({ warrantyText: e.target.value })}
              placeholder="e.g. 3 months engine and gearbox warranty on foreign-used cars. Brand new cars: manufacturer's warranty." />
          </F>
          <F label="Extra terms on every sale agreement">
            <Textarea rows={3} value={f.agreementTerms ?? ""} onChange={(e) => set({ agreementTerms: e.target.value })}
              placeholder="e.g. Deposits are not refundable after 14 days. The car stays at the yard until paid in full." />
          </F>
        </Section>
      </fieldset>

      {problems.length > 0 && !ro && <p className="text-xs text-rose-600">{problems.join(" ")}</p>}
      {!ro && <div className="flex justify-end"><Button onClick={save} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />} Save settings</Button></div>}
    </CarShell>
  )
}
