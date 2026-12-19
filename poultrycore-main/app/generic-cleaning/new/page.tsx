"use client"

// Cleaning -> New booking (migration 678): take a booking in one screen.
//   1. Client and place: pick the client (or add one with the place), then the place to clean.
//      A client on a Service Contract can book the visit under it: the package is then paid by the
//      contract's own bills and only add-ons / extras are charged on the visit.
//   2. What to do: the package(s) and add-ons from the service menu, quantity and price (editable).
//   3. When: date, times, and "repeat" (every week / two weeks / month, up to 52 visits).
//   4. Who: the cleaners, with who is already busy at that time; the first ticked is the lead.
//   5. Money: discount, and a deposit taken now into a cash account (waits as the client's credit).
// ?site=<id> opens on that place, ?client=<id> on that client, ?date=YYYY-MM-DD on that day,
// ?reclean=<jobId> books a free re-clean.

import { Suspense, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertTriangle, Loader2, Plus, Save, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, CleaningShell, F, NativeSelect, useCleanSettings } from "@/components/generic/cleaning/cleaning-shell"
import { EMPTY_SITE_FORM, SiteDialog } from "@/components/generic/cleaning/site-dialog"
import {
  createCleanJob, getCleanJob, getCleanServices, getCleanSites, getCrewDay, payCleanJob,
  type CleanLineType, type CleanService, type CleanSite, type CrewDayRow, type RepeatEvery,
} from "@/lib/api/generic-cleaning"
import { getCashAccounts, getCustomers, type GenericCashAccount, type GenericCustomer } from "@/lib/api/generic"
import { getSubscriptions, type GenericSubscription } from "@/lib/api/generic-subscriptions"
import { overlaps, PAY_METHODS, REPEATS, repeatDates, dayLabel } from "@/lib/generic/cleaning"
import { companyToday } from "@/lib/regional/business-time"
import { fmtMoney } from "@/lib/currency"
import { cn } from "@/lib/utils"

type Line = { key: number; lineType: CleanLineType; serviceId: string; quantity: string; unitPrice: string }
let nextKey = 1

function NewBooking() {
  const router = useRouter()
  const params = useSearchParams()
  const { toast } = useToast()
  const settings = useCleanSettings()
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [sites, setSites] = useState<CleanSite[]>([])
  const [services, setServices] = useState<CleanService[]>([])
  const [contracts, setContracts] = useState<GenericSubscription[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [crewDay, setCrewDay] = useState<CrewDayRow[] | null>(null)
  const [customerId, setCustomerId] = useState("")
  const [siteId, setSiteId] = useState("")
  const [contractId, setContractId] = useState("")
  const [reclean, setReclean] = useState<{ jobId: number; jobNumber: string } | null>(null)
  const [lines, setLines] = useState<Line[]>([{ key: nextKey++, lineType: "Package", serviceId: "", quantity: "1", unitPrice: "" }])
  const [when, setWhen] = useState({ date: companyToday(), start: "", end: "", every: "None" as RepeatEvery, count: "4" })
  const [crew, setCrew] = useState<number[]>([])
  const [instructions, setInstructions] = useState("")
  const [discount, setDiscount] = useState("")
  const [dep, setDep] = useState({ amount: "", accountId: "", method: "Cash", reference: "" })
  const [siteDialog, setSiteDialog] = useState(false)
  const [busy, setBusy] = useState(false)

  const loadSites = () => getCleanSites().then(setSites).catch(() => undefined)
  useEffect(() => {
    getCustomers().then(setCustomers).catch(() => undefined)
    loadSites()
    getCleanServices().then(setServices).catch(() => undefined)
    getCashAccounts().then((a) => { const act = a.filter((x) => x.isActive); setAccounts(act); if (act[0]) setDep((d) => ({ ...d, accountId: String(act[0].genericCashAccountId) })) }).catch(() => undefined)
    getSubscriptions().then((s) => setContracts(s.filter((x) => x.status === "Active" || x.status === "Overdue"))).catch(() => undefined)
  }, [])

  useEffect(() => { if (settings && !when.start) setWhen((w) => ({ ...w, start: settings.startTime })) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings])

  // ?site= / ?client= / ?reclean=
  useEffect(() => {
    const sid = Number(params.get("site")), cid = Number(params.get("client")), rid = Number(params.get("reclean"))
    if (sid && sites.length && !siteId) {
      const s = sites.find((x) => x.siteId === sid)
      if (s) { setCustomerId(String(s.customerId)); setSiteId(String(s.siteId)) }
    }
    if (cid && !customerId) setCustomerId(String(cid))
    const dq = params.get("date")
    if (dq && /^\d{4}-\d{2}-\d{2}$/.test(dq)) setWhen((w) => (w.date === dq ? w : { ...w, date: dq }))
    if (rid && !reclean) {
      getCleanJob(rid).then((j) => {
        setReclean({ jobId: j.jobId, jobNumber: j.jobNumber })
        setCustomerId(String(j.customerId)); setSiteId(j.siteId ? String(j.siteId) : "")
        setLines(j.lines.filter((l) => l.serviceId && !l.isExtra).map((l) => ({ key: nextKey++, lineType: l.lineType, serviceId: String(l.serviceId), quantity: String(l.quantity), unitPrice: String(l.unitPrice) })))
        setCrew(j.crew.map((c) => c.staffId))
        setInstructions(`Re-clean of ${j.jobNumber}: `)
      }).catch(() => undefined)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, sites])

  useEffect(() => {
    setCrewDay(null)
    if (when.date) getCrewDay(when.date).then(setCrewDay).catch(() => setCrewDay([]))
  }, [when.date])

  const clientSites = sites.filter((s) => String(s.customerId) === customerId)
  const clientContracts = contracts.filter((c) => String(c.genericCustomerId) === customerId)
  const svc = (id: string) => services.find((s) => String(s.serviceId) === id)
  const site = sites.find((s) => String(s.siteId) === siteId)

  const totals = useMemo(() => {
    let sub = 0, covered = 0
    for (const l of lines) {
      const amt = (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)
      if (reclean || (contractId && l.lineType === "Package")) covered += amt; else sub += amt
    }
    const disc = reclean ? 0 : Math.min(Number(discount) || 0, sub)
    const tax = Math.round((sub - disc) * (settings?.taxPct ?? 0)) / 100
    const total = sub - disc + tax
    return { sub, covered, disc, tax, total, deposit: Math.round(total * (settings?.depositPct ?? 0)) / 100 }
  }, [lines, contractId, reclean, discount, settings])

  // Stable while the dialog is open (the dialog resets its form when this changes).
  const siteInitial = useMemo(() => customerId ? { ...EMPTY_SITE_FORM, customerId } : { ...EMPTY_SITE_FORM, clientMode: "new" as const }, [customerId])

  const dates = repeatDates(when.date, when.every, Math.max(1, Math.min(52, Number(when.count) || 1)))

  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => {
    if (l.key !== key) return l
    const n = { ...l, ...patch }
    if (patch.serviceId !== undefined) { const s = svc(patch.serviceId); n.unitPrice = s ? String(s.price) : "" }
    return n
  }))

  const busyFor = (row: CrewDayRow) => row.jobs.filter((j) => j.status !== "Completed" && overlaps(j, { startTime: when.start || null, endTime: when.end || null }))

  const save = async () => {
    if (!customerId) { toast({ title: "Choose the client", variant: "destructive" }); return }
    const chosen = lines.filter((l) => l.serviceId)
    if (chosen.length === 0) { toast({ title: "Choose at least one service", variant: "destructive" }); return }
    if (crew.length === 0) { toast({ title: "Choose at least one cleaner", description: "You can change the crew later, but a job cannot start without one.", variant: "destructive" }); return }
    const depAmt = Number(dep.amount) || 0
    if (depAmt > 0 && !dep.accountId) { toast({ title: "Choose where the deposit went (cash account)", variant: "destructive" }); return }
    setBusy(true)
    try {
      const { jobId } = await createCleanJob({
        customerId: Number(customerId), siteId: siteId ? Number(siteId) : null, subscriptionId: contractId ? Number(contractId) : null,
        recleanOfJobId: reclean?.jobId ?? null, scheduledDate: when.date, startTime: when.start || null, endTime: when.end || null,
        instructions: instructions.trim() || null, discount: Number(discount) || 0,
        lines: chosen.map((l) => ({ lineType: l.lineType, serviceId: Number(l.serviceId), quantity: Number(l.quantity) || 1, unitPrice: l.unitPrice === "" ? null : Number(l.unitPrice) })),
        crew: crew.map((staffId, i) => ({ staffId, isLead: i === 0 })),
        repeat: reclean ? undefined : { every: when.every, count: when.every === "None" ? 1 : Number(when.count) || 1 },
      })
      if (depAmt > 0) {
        try {
          await payCleanJob(jobId, { amount: depAmt, method: dep.method, date: companyToday(), cashAccountId: Number(dep.accountId), reference: dep.reference || null })
        } catch (e: any) {
          toast({ title: "Booked, but the deposit was not recorded", description: `${e?.message ?? ""} Take it on the job page.`, variant: "destructive" })
          router.push(`/generic-cleaning/jobs/${jobId}`); return
        }
      }
      toast({ title: dates.length > 1 && !reclean ? `${dates.length} visits booked` : "Job booked" })
      router.push(`/generic-cleaning/jobs/${jobId}`)
    } catch (e: any) {
      toast({ title: "Could not book", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <CleaningShell title={reclean ? `Re-clean of ${reclean.jobNumber}` : "New booking"} subtitle={reclean ? "Free return visit after a complaint" : "Who, where, what, when and who goes"} settings={settings}>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card title="1. Client and place">
            <F label="Client">
              <NativeSelect id="nb-client" value={customerId} disabled={!!reclean} onChange={(v) => { setCustomerId(v); setSiteId(""); setContractId("") }}>
                <option value="">Choose…</option>
                {customers.filter((c) => c.isActive !== false).map((c) => (
                  <option key={c.genericCustomerId} value={c.genericCustomerId}>{c.customerName}{c.phoneNumber ? ` · ${c.phoneNumber}` : ""}</option>
                ))}
              </NativeSelect>
            </F>
            <div className="flex items-end gap-2">
              <F label="Place to clean" className="flex-1">
                <NativeSelect id="nb-site" value={siteId} onChange={setSiteId} disabled={!customerId}>
                  <option value="">{customerId && clientSites.length === 0 ? "No place saved yet" : "Choose…"}</option>
                  {clientSites.map((s) => <option key={s.siteId} value={s.siteId}>{s.siteName}{s.address ? ` · ${s.address}` : ""}</option>)}
                </NativeSelect>
              </F>
              <Button type="button" variant="outline" id="nb-add-site" onClick={() => setSiteDialog(true)}><Plus className="h-4 w-4" /> {customerId ? "Add a place" : "New client"}</Button>
            </div>
            {site && (site.landmark || site.accessNotes) && (
              <div className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {site.landmark && <div>Landmark: {site.landmark}</div>}
                {site.accessNotes && <div>Access: {site.accessNotes}</div>}
              </div>
            )}
            {!reclean && clientContracts.length > 0 && (
              <F label="Under a service contract?" hint="The contract's own bills pay for the package; this visit only charges add-ons and extras.">
                <NativeSelect id="nb-contract" value={contractId} onChange={setContractId}>
                  <option value="">No, charge this visit</option>
                  {clientContracts.map((c) => <option key={c.genericSubscriptionId} value={c.genericSubscriptionId}>
                    {`${c.subscriptionNumber ?? `#${c.genericSubscriptionId}`} · ${c.serviceName ?? ""} · ${c.billingFrequency} ${fmtMoney(c.billingAmount)}`}</option>)}
                </NativeSelect>
              </F>
            )}
          </Card>

          <Card title="2. What to do">
            {services.length === 0 && <p className="text-sm text-slate-500">Your service menu is empty. Add your services under Cleaning settings first.</p>}
            {lines.map((l) => (
              <div key={l.key} className="grid grid-cols-[6.5rem_1fr_4rem_6rem_auto] gap-2 items-end">
                <F label="Kind">
                  <NativeSelect value={l.lineType} onChange={(v) => setLine(l.key, { lineType: v as CleanLineType })}>
                    <option value="Package">Package</option><option value="AddOn">Add-on</option>
                  </NativeSelect>
                </F>
                <F label="Service">
                  <NativeSelect value={l.serviceId} onChange={(v) => setLine(l.key, { serviceId: v })}>
                    <option value="">Choose…</option>
                    {services.map((s) => <option key={s.serviceId} value={s.serviceId}>{s.serviceName}{s.pricingUnit && s.pricingUnit !== "Per Job" ? ` (${s.pricingUnit.toLowerCase()})` : ""}</option>)}
                  </NativeSelect>
                </F>
                <F label="Qty"><Input type="number" min={1} value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} /></F>
                <F label="Price"><Input type="number" min={0} value={l.unitPrice} onChange={(e) => setLine(l.key, { unitPrice: e.target.value })} /></F>
                <Button type="button" variant="ghost" size="icon" disabled={lines.length === 1} title="Remove"
                  onClick={() => setLines(lines.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4 text-slate-400" /></Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" id="nb-add-line"
              onClick={() => setLines([...lines, { key: nextKey++, lineType: "AddOn", serviceId: "", quantity: "1", unitPrice: "" }])}>
              <Plus className="h-4 w-4" /> Add a service or add-on
            </Button>
            <F label="Instructions for the crew" hint="Anything special for this visit">
              <Textarea id="nb-notes" rows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
            </F>
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="3. When">
            <div className="grid grid-cols-3 gap-2">
              <F label="Date"><Input id="nb-date" type="date" value={when.date} onChange={(e) => setWhen({ ...when, date: e.target.value })} /></F>
              <F label="Start"><Input id="nb-start" type="time" value={when.start} onChange={(e) => setWhen({ ...when, start: e.target.value })} /></F>
              <F label="End" hint="Optional"><Input id="nb-end" type="time" value={when.end} onChange={(e) => setWhen({ ...when, end: e.target.value })} /></F>
            </div>
            {!reclean && (
              <div className="grid grid-cols-2 gap-2">
                <F label="Repeat">
                  <NativeSelect id="nb-repeat" value={when.every} onChange={(v) => setWhen({ ...when, every: v as RepeatEvery })}>
                    {REPEATS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                  </NativeSelect>
                </F>
                {when.every !== "None" && (
                  <F label="Number of visits" hint="Up to 52">
                    <Input id="nb-count" type="number" min={2} max={52} value={when.count} onChange={(e) => setWhen({ ...when, count: e.target.value })} />
                  </F>
                )}
              </div>
            )}
            {dates.length > 1 && !reclean && (
              <p className="text-xs text-slate-500">Visits on {dates.slice(0, 6).map(dayLabel).join(", ")}{dates.length > 6 ? ` … to ${dayLabel(dates[dates.length - 1])}` : ""}. Each visit is its own job, billed when it is finished.</p>
            )}
          </Card>

          <Card title="4. Who goes">
            {crewDay === null ? <div className="text-sm text-slate-500"><Loader2 className="inline h-4 w-4 animate-spin" /> Checking who is free…</div>
              : crewDay.length === 0 ? <p className="text-sm text-slate-500">No staff yet. Add your cleaners under Staff.</p>
              : (
                <div className="divide-y rounded-md border">
                  {crewDay.map((row) => {
                    const clash = busyFor(row)
                    const on = crew.includes(row.staffId)
                    return (
                      <label key={row.staffId} className={cn("flex items-center gap-2 px-3 py-2 text-sm cursor-pointer", on && "bg-teal-50")}>
                        <input type="checkbox" className="h-4 w-4 accent-teal-600" checked={on} data-testid={`crew-${row.staffId}`}
                          onChange={() => setCrew(on ? crew.filter((x) => x !== row.staffId) : [...crew, row.staffId])} />
                        <span className="flex-1">{row.name}{row.role ? <span className="text-xs text-slate-500"> · {row.role}</span> : null}
                          {on && crew[0] === row.staffId && crew.length > 1 && <span className="ml-1 text-xs text-teal-700">(lead)</span>}</span>
                        {clash.length > 0
                          ? <span className="flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3.5 w-3.5" /> busy: {clash.map((j) => `${j.jobNumber}${j.startTime ? ` ${j.startTime}` : ""}`).join(", ")}</span>
                          : <span className="text-xs text-emerald-700">{row.jobs.length ? `${row.jobs.length} other job(s) that day` : "free"}</span>}
                      </label>
                    )
                  })}
                </div>
              )}
          </Card>

          <Card title="5. Money" className="mb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:mb-0">
            {!reclean && (
              <F label="Discount"><Input id="nb-discount" type="number" min={0} value={discount} onChange={(e) => setDiscount(e.target.value)} /></F>
            )}
            <dl className="rounded-md bg-slate-50 p-3 text-sm space-y-1">
              {totals.covered > 0 && <div className="flex justify-between text-slate-500"><dt>{reclean ? "Re-clean (free)" : "Paid by the contract"}</dt><dd>{fmtMoney(totals.covered)}</dd></div>}
              <div className="flex justify-between"><dt>Charged services</dt><dd>{fmtMoney(totals.sub)}</dd></div>
              {totals.disc > 0 && <div className="flex justify-between"><dt>Discount</dt><dd>-{fmtMoney(totals.disc)}</dd></div>}
              {totals.tax > 0 && <div className="flex justify-between"><dt>Tax ({settings?.taxPct}%)</dt><dd>{fmtMoney(totals.tax)}</dd></div>}
              <div className="flex justify-between font-semibold"><dt>To pay{dates.length > 1 && !reclean ? " per visit" : ""}</dt><dd>{fmtMoney(totals.total)}</dd></div>
            </dl>
            {totals.total > 0 && (
              <div className="space-y-2 rounded-md border p-3">
                <div className="text-xs font-medium text-slate-600">Deposit taken now (optional){totals.deposit > 0 ? ` · usual ${fmtMoney(totals.deposit)}` : ""}</div>
                <div className="grid grid-cols-2 gap-2">
                  <F label="Amount"><Input id="nb-dep" type="number" min={0} value={dep.amount} placeholder={totals.deposit ? String(totals.deposit) : "0"} onChange={(e) => setDep({ ...dep, amount: e.target.value })} /></F>
                  <F label="Method">
                    <NativeSelect value={dep.method} onChange={(v) => setDep({ ...dep, method: v })}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</NativeSelect>
                  </F>
                  <F label="Into (cash account)">
                    <NativeSelect id="nb-dep-acc" value={dep.accountId} onChange={(v) => setDep({ ...dep, accountId: v })}>
                      <option value="">Choose…</option>
                      {accounts.map((a) => <option key={a.genericCashAccountId} value={a.genericCashAccountId}>{a.accountName}</option>)}
                    </NativeSelect>
                  </F>
                  <F label="Reference" hint="MoMo / bank ref"><Input value={dep.reference} onChange={(e) => setDep({ ...dep, reference: e.target.value })} /></F>
                </div>
                {dates.length > 1 && <p className="text-xs text-slate-500">The deposit goes on the first visit.</p>}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => router.push("/generic-cleaning")}>Back to the schedule</Button>
              <Button id="nb-save" onClick={save} disabled={busy} className="bg-teal-600 hover:bg-teal-700">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {reclean ? "Book the re-clean" : "Book"}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      <SiteDialog open={siteDialog} customers={customers} onClose={() => setSiteDialog(false)}
        initial={siteInitial}
        onSaved={(sid, cid) => {
          setSiteDialog(false)
          getCustomers().then(setCustomers).catch(() => undefined)
          loadSites().then(() => { setCustomerId(String(cid)); setSiteId(String(sid)) })
        }} />
    </CleaningShell>
  )
}

export default function CleaningNewBookingPage() {
  return <Suspense fallback={null}><NewBooking /></Suspense>
}
