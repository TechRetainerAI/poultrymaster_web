"use client"

// One version of a product (migration 737): its items, notes and checks, and which clients have it.

import { useCallback, useEffect, useState } from "react"
import { useAsked } from "@/hooks/use-asked"
import { useKeptState } from "@/lib/generic/form-return"
import { useParams, useRouter } from "next/navigation"
import { FlaskConical, Pencil, Phone, Printer, Rocket, Trash2, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, Loading, NativeSelect, Pill, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AskDialog, Failed, HistoryCard, type Ask } from "@/components/generic/software/lifecycle-bits"
import { ReleaseDialog } from "@/components/generic/software/release-dialog"
import { ItemRows } from "@/components/generic/software/work-bits"
import { actOnRelease, deleteRelease, getRelease, type ReleaseDetail } from "@/lib/api/generic-software-work"
import { itemStageOf, RELEASE_CHECKS, RELEASE_STAGES } from "@/lib/generic/software-work"
import { releaseNotesHtml } from "@/lib/generic/software-work-print"
import { printHtml } from "@/lib/generic/car-print"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { useAuthStore } from "@/lib/store/auth-store"

export default function ReleasePage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const business = useAuthStore((s) => s.activeFarmName) ?? ""
  const [r, setR] = useState<ReleaseDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [removing, setRemoving] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const load = useCallback(() => getRelease(id).then((x) => { setR(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the release")), [id])
  useEffect(() => { load() }, [load])
  useAsked("edit", !!r && rights.editWork, () => setEditing(true))
  const run = async (go: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try { await go(); if (done) toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  if (failed) return <SoftwareShell title="Release"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!r) return <SoftwareShell title="Release"><Loading /></SoftwareShell>
  const edit = rights.editWork, open = r.stage === "Planned" || r.stage === "Testing"
  const missing = [...(r.items > r.done ? [`${r.items - r.done} item${r.items - r.done === 1 ? "" : "s"} not done`] : []), ...RELEASE_CHECKS.filter(([k]) => k !== "told" && !r.checks[k]).map(([, l]) => `"${l}" not ticked`)]
  const waiting = r.clientList.filter((c) => !c.isOn)
  return (
    <SoftwareShell title={`${r.productName} ${r.version}`}
      subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><Pill tone={RELEASE_STAGES[r.stage].tone}>{RELEASE_STAGES[r.stage].label}</Pill>{r.isCurrent && <Pill tone="bg-violet-100 text-violet-800">Current</Pill>}<span className={r.late ? "font-medium text-rose-700" : undefined}>{r.releaseDate ? `Out since ${fmtBusinessDate(r.releaseDate)}` : r.plannedDate ? `${r.late ? "Late, planned" : "Planned"} for ${fmtBusinessDate(r.plannedDate)}` : "No date yet"}</span></span>}
      actions={<>
        <Button id="rl-print" variant="outline" onClick={() => printHtml(releaseNotesHtml(r, business))}><Printer className="h-4 w-4" /> Release notes</Button>
        {edit && <Button id="rl-edit" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {rights.deleteWork && open && <Button variant="outline" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4 text-rose-600" /> Delete</Button>}
      </>}>
      {r.stage === "Withdrawn" && <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><b>Withdrawn:</b> {r.withdrawnReason}</p>}
      {edit && r.stage !== "Withdrawn" && <div className="flex flex-wrap items-center gap-2">
        {r.stage === "Planned" && <Button id="rl-test" variant="outline" disabled={busy} onClick={() => run(() => actOnRelease(id, "test"), "Now being tested")}><FlaskConical className="h-4 w-4" /> Start testing</Button>}
        {r.stage === "Testing" && <Button variant="outline" disabled={busy} onClick={() => run(() => actOnRelease(id, "plan"), "Back to planned")}><Undo2 className="h-4 w-4" /> Back to planned</Button>}
        {open && <Button id="rl-go" className={PRIMARY} disabled={busy || missing.length > 0} onClick={() => setAsk({ title: `Release ${r.version}`, text: `It becomes the current version of ${r.productName}. Support gets a note on every ticket it fixes.`, icon: Rocket, button: "Release it", fields: [{ key: "date", label: "Release date", type: "date", value: companyToday(), max: companyToday() }], go: (v) => run(() => actOnRelease(id, "release", { date: v.date }), "Released") })}><Rocket className="h-4 w-4" /> Release it</Button>}
        {open && missing.length > 0 && <span className="text-sm text-slate-600">Before release: {missing.join(", ")}.</span>}
        {r.stage === "Released" && <Button variant="outline" disabled={busy} onClick={() => setAsk({ title: `Withdraw ${r.version}`, text: "Use this when the version has a serious problem. The version before it becomes current again.", icon: Undo2, button: "Withdraw it", danger: true, fields: [{ key: "reason", label: "What is wrong with it?", type: "long" }], go: (v) => run(() => actOnRelease(id, "withdraw", { reason: v.reason }), "Withdrawn") })}><Undo2 className="h-4 w-4" /> Withdraw</Button>}
      </div>}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-4">
          <Card title={`What is in it (${r.done} of ${r.items} done)`}>
            <ItemRows items={r.itemList} empty="Nothing yet." end={edit && open ? (i) => <Button size="icon" variant="ghost" aria-label={`Take ${i.number} out`} disabled={busy} onClick={() => run(() => actOnRelease(id, "item", { itemId: i.itemId, on: false }), "Taken out")}><X className="h-4 w-4" /></Button> : undefined} />
            {edit && open && (r.canAdd.length > 0 ? <NativeSelect id="rl-add" value="" disabled={busy} onChange={(v) => { if (v) run(() => actOnRelease(id, "item", { itemId: Number(v), on: true }), "Added") }}><option value="">Add an item of this product</option>{r.canAdd.map((i) => <option key={i.itemId} value={i.itemId}>{i.number} {i.title} ({itemStageOf(i.stage).label})</option>)}</NativeSelect> : <p className="text-xs text-slate-500">No other board item of this product is waiting for a version.</p>)}
          </Card>
          <Card title="Release notes">
            {([["New", r.notesNew], ["Improved", r.notesImproved], ["Fixed", r.notesFixed]] as const).map(([l, t]) => t && <div key={l}><p className="text-xs font-medium text-slate-600">{l}</p><p className="whitespace-pre-wrap break-words text-sm text-slate-800">{t}</p></div>)}
            {!r.notesNew && !r.notesImproved && !r.notesFixed && <p className="text-sm text-slate-500">Not written yet. Press Change; the notes can be filled in from the items.</p>}
          </Card>
          <HistoryCard lines={r.history} />
        </div>
        <div className="min-w-0 space-y-4">
          <Card title="Checks"><ul className="space-y-2">{RELEASE_CHECKS.map(([k, l]) => { const c = r.checks[k]; const can = edit && !busy && (k === "told" ? r.stage !== "Withdrawn" : open); return <li key={k}><label className="flex items-start gap-2 text-sm"><Checkbox id={`rl-${k}`} className="mt-0.5" checked={!!c} disabled={!can} onCheckedChange={(v) => run(() => actOnRelease(id, "check", { check: k, done: !!v }))} /><span className="text-slate-800">{l}{c && <span className="block text-xs text-slate-500">{fmtBusinessDate(c.on)}{c.by ? `, ${c.by}` : ""}</span>}</span></label></li> })}</ul></Card>
          <Card title={r.stage === "Released" ? `Customers still to update (${waiting.length} of ${r.clients})` : `Customers who use it (${r.clients})`}>
            {r.clientList.length === 0 ? <p className="text-sm text-slate-500">No customer uses this product yet.</p> : <ul className="divide-y text-sm">{r.clientList.map((c) => (
              <li key={c.customerId} className="flex items-center gap-2 py-2"><span className="min-w-0 flex-1"><span className="break-words text-slate-800">{c.name}</span><span className="block text-xs text-slate-500">{c.version ? `On version ${c.version}` : "Version not known"}</span></span>
                {c.phone && !c.isOn && <a href={`tel:${c.phone}`} aria-label={`Call ${c.name}`} className="p-1 text-violet-700"><Phone className="h-4 w-4" /></a>}
                {c.isOn ? <Pill tone="bg-emerald-100 text-emerald-800">Has it</Pill> : r.stage === "Released" && edit && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => actOnRelease(id, "client", { customerId: c.customerId, on: true }), `${c.name} has it`)}>Updated</Button>}</li>))}</ul>}
          </Card>
        </div>
      </div>
      <ReleaseDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} release={r} onSaved={() => { setEditing(false); load() }} />
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
      <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} itemLabel={`${r.productName} ${r.version}`} onConfirm={async () => { await deleteRelease(id); router.replace("/generic-software/releases") }} />
    </SoftwareShell>
  )
}
