"use client"

// One licence (migration 736): the key, the limits, the devices it is on, and every change with its reason.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useParams } from "next/navigation"
import { Ban, Copy, KeyRound, Laptop, MapPin, Pencil, Plus, Printer, RefreshCw, Unlock, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useAuthStore } from "@/lib/store/auth-store"
import { Card, Loading, NativeSelect, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AskDialog, Failed, HistoryCard, LicenceBadge, type Ask } from "@/components/generic/software/lifecycle-bits"
import { LicenceDialog } from "@/components/generic/software/licence-dialog"
import { actOnLicence, addLicenceDevice, getLicence, removeLicenceDevice, type LicenceDetail } from "@/lib/api/generic-software-lifecycle"
import { addDays, addMonths, daysLeftText } from "@/lib/generic/software-lifecycle"
import { licenceCertificateHtml } from "@/lib/generic/software-print"
import { printHtml } from "@/lib/generic/car-print"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"

export default function LicencePage() {
  const id = Number(useParams<{ id: string }>().id)
  const { toast } = useToast()
  const { editClients: edit } = useSoftwareRights()
  const business = useAuthStore((s) => s.activeFarmName) ?? ""
  const { lookups } = useSoftwareLookups()
  const [l, setL] = useState<LicenceDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [device, setDevice] = useState({ kind: "Device", name: "" })
  const load = useCallback(() => getLicence(id).then((x) => { setL(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the licence")), [id])
  useEffect(() => { load() }, [load])
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await action(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  if (failed) return <SoftwareShell title="Licence"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!l) return <SoftwareShell title="Licence"><Loading /></SoftwareShell>

  const reason = { key: "note", label: "Reason", type: "long" as const }
  const renew = () => {
    const from = l.daysLeft != null && l.daysLeft < 0 ? addDays(companyToday(), -1) : l.endDate!.slice(0, 10)
    setAsk({ title: "Renew the licence", icon: RefreshCw, button: "Renew", text: `It ends on ${fmtBusinessDate(l.endDate)}. The key stays the same. No bill is made here.`, fields: [{ key: "endDate", label: "New end date", type: "date", value: addMonths(from, 12), min: addDays(from, 1) }, { ...reason, placeholder: "e.g. Paid for one more year" }], go: (v) => run(() => actOnLicence(id, "renew", v), "Licence renewed") })
  }
  const block = () => setAsk({ title: "Block the licence", icon: Ban, button: "Block", danger: true, text: "This is a record. Your software does not check it yet, so also stop their access in the software itself.", fields: [reason], go: (v) => run(() => actOnLicence(id, "block", v), "Licence blocked") })
  const unblock = () => setAsk({ title: "Unblock the licence", icon: Unlock, button: "Unblock", text: "It counts as in use again.", fields: [reason], go: (v) => run(() => actOnLicence(id, "unblock", v), "Licence unblocked") })
  const newKey = () => setAsk({ title: "Make a new key", icon: KeyRound, button: "Make a new key", danger: true, text: "The old key is kept in the history. Give the customer the new one.", fields: [{ ...reason, placeholder: "e.g. The old key was shared with others" }], go: (v) => run(() => actOnLicence(id, "newkey", v), "New key made") })
  const using = l.devices.filter((d) => !d.removedOn), gone = l.devices.filter((d) => d.removedOn)
  const limit = (n: number | null) => (n == null ? "No limit" : String(n))

  return (
    <SoftwareShell title={`${l.number}: ${l.productName}`}
      subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><Link className="text-violet-700 hover:underline" href={`/generic-software/clients/${l.customerId}`}>{l.customerName}</Link><LicenceBadge l={l} />{l.isTrial && l.stage !== "Trial" && <span>Trial</span>}</span>}
      actions={<>
        <Button id="lc-print" variant="outline" onClick={() => printHtml(licenceCertificateHtml(l, business))}><Printer className="h-4 w-4" /> Certificate</Button>
        {edit && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {edit && l.endDate && <Button id="lc-renew" className={PRIMARY} onClick={renew}><RefreshCw className="h-4 w-4" /> Renew</Button>}
      </>}>
      {l.isBlocked && <div className="flex items-center gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"><Ban className="h-5 w-5 text-rose-600" /><span><b>Blocked:</b> {l.blockedReason}</span></div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Licence key">
          <div className="flex flex-wrap items-center gap-2">
            <code id="lc-key" className="select-all break-all rounded-md border bg-slate-50 px-3 py-2 text-lg font-semibold tracking-wider text-slate-900">{l.key}</code>
            <Button variant="outline" onClick={() => navigator.clipboard.writeText(l.key).then(() => toast({ title: "Key copied" })).catch(() => toast({ title: "Could not copy. Select the key and copy it by hand.", variant: "destructive" }))}><Copy className="h-4 w-4" /> Copy</Button>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {([["Plan", l.planName ?? "Not on a plan"], ["Starts", fmtBusinessDate(l.startDate)], ["Ends", l.endDate ? `${fmtBusinessDate(l.endDate)}, ${daysLeftText(l.daysLeft)}` : "No end date"], ["Users allowed", limit(l.maxUsers)], ["Devices allowed", limit(l.maxDevices)], ["Branches allowed", limit(l.maxBranches)]] as const).map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="break-words text-slate-800">{v}</dd></div>)}
          </dl>
          {l.notes && <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{l.notes}</p>}
          {edit && <div className="flex flex-wrap gap-2">
            {l.isBlocked ? <Button id="lc-unblock" size="sm" variant="outline" onClick={unblock}><Unlock className="h-4 w-4" /> Unblock</Button> : <Button id="lc-block" size="sm" variant="outline" onClick={block}><Ban className="h-4 w-4" /> Block</Button>}
            <Button id="lc-newkey" size="sm" variant="outline" onClick={newKey}><KeyRound className="h-4 w-4" /> New key</Button>
          </div>}
        </Card>

        <Card title={`Where it is used (${l.devicesInUse}${l.maxDevices != null ? ` of ${l.maxDevices}` : ""} devices)`}>
          {edit && !l.isBlocked && l.stage !== "Ended" && (
            <form className="flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); if (device.name.trim() && await run(() => addLicenceDevice(id, device), "Added")) setDevice({ ...device, name: "" }) }}>
              <div className="w-36"><NativeSelect value={device.kind} onChange={(kind) => setDevice({ ...device, kind })}><option value="Device">Device</option><option value="Address">Web address</option></NativeSelect></div>
              <Input id="lc-device" aria-label="Name" className="min-w-[160px] flex-1" placeholder={device.kind === "Device" ? "e.g. Front desk laptop" : "e.g. customer.yourapp.com"} value={device.name} onChange={(e) => setDevice({ ...device, name: e.target.value })} />
              <Button id="lc-device-add" type="submit" variant="outline" disabled={busy || !device.name.trim()}><Plus className="h-4 w-4" /> Add</Button>
            </form>
          )}
          {using.length === 0 && <p className="text-sm text-slate-500">Nothing written down yet.</p>}
          <ul className="divide-y text-sm">
            {using.map((d) => <li key={d.deviceId} className="flex items-center gap-2 py-2">{d.kind === "Device" ? <Laptop className="h-4 w-4 text-slate-500" /> : <MapPin className="h-4 w-4 text-slate-500" />}<span className="min-w-0 flex-1 break-words">{d.name}<span className="block text-xs text-slate-500">Added {fmtBusinessDate(d.addedOn)}{d.addedBy ? ` by ${d.addedBy}` : ""}</span></span>{edit && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => removeLicenceDevice(id, d.deviceId), "Removed")}><X className="h-4 w-4" /> Remove</Button>}</li>)}
          </ul>
          {gone.length > 0 && <details className="text-sm text-slate-600"><summary className="cursor-pointer">Removed before ({gone.length})</summary><ul className="space-y-1 pt-2">{gone.map((d) => <li key={d.deviceId}>{d.name}, {fmtBusinessDate(d.addedOn)} to {fmtBusinessDate(d.removedOn)}</li>)}</ul></details>}
        </Card>
      </div>
      <HistoryCard lines={l.history} />
      <LicenceDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} licence={l} onSaved={() => { setEditing(false); load() }} />
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
    </SoftwareShell>
  )
}
