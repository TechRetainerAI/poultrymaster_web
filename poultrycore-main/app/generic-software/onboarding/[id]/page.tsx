"use client"

// One onboarding (migration 736): its steps, training, what blocks it, go-live and sign-off.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useParams } from "next/navigation"
import { Ban, CheckCircle2, Circle, CircleSlash, GraduationCap, KeyRound, ListChecks, Loader2, Pencil, Plus, Printer, Rocket, Save, Trash2, Unlock, UserCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { useAuthStore } from "@/lib/store/auth-store"
import { Card, F, FileThumbs, Loading, NativeSelect, PictureButton, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AddSelect } from "@/components/generic/software/quick-add"
import { AgreementRows, AskDialog, Failed, HistoryCard, LicenceRows, OnboardingBadges, ProgressBar, type Ask } from "@/components/generic/software/lifecycle-bits"
import { OnboardingDialog } from "@/components/generic/software/onboarding-dialog"
import { LicenceDialog } from "@/components/generic/software/licence-dialog"
import { actOnOnboarding, deleteOnboardingStep, deleteTraining, getOnboarding, saveOnboardingStep, saveTraining, type OnboardingDetail, type OnboardingStep, type StepState } from "@/lib/api/generic-software-lifecycle"
import { TRAINING_MODES } from "@/lib/generic/software-lifecycle"
import { wordFor } from "@/lib/generic/software"
import { goLiveSheetHtml } from "@/lib/generic/software-print"
import { printHtml } from "@/lib/generic/car-print"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

interface StepForm { stepId: number | null; kind: OnboardingStep["kind"]; title: string; staffId: string; dueDate: string; notes: string; files: string[]; state: StepState }
interface TrainingForm { trainingId: number | null; date: string; topic: string; trainerStaffId: string; mode: string; attendees: string; notes: string }

export default function OnboardingDetailPage() {
  const id = Number(useParams<{ id: string }>().id)
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const business = useAuthStore((s) => s.activeFarmName) ?? ""
  const { lookups } = useSoftwareLookups()
  const [o, setO] = useState<OnboardingDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [licensing, setLicensing] = useState(false)
  useKeptState("page:licensing", licensing, setLicensing)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [step, setStep] = useState<StepForm | null>(null)
  useKeptState("step", step, setStep)
  const [training, setTraining] = useState<TrainingForm | null>(null)
  useKeptState("training", training, setTraining)
  const [remove, setRemove] = useState<null | { what: string; go: () => Promise<unknown> }>(null)
  const load = useCallback(() => getOnboarding(id).then((x) => { setO(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the onboarding")), [id])
  useEffect(() => { load() }, [load])
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await action(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  if (failed) return <SoftwareShell title="Onboarding"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!o) return <SoftwareShell title="Onboarding"><Loading /></SoftwareShell>

  const open = o.stage === "InProgress" || o.stage === "Live"
  const edit = rights.editClients && open
  const today = companyToday()
  const stillOpen = o.steps.filter((s) => s.state === "Open" && !s.kind).length
  const setState = (s: OnboardingStep, state: StepState) => run(() => saveOnboardingStep(id, { ...s, state }), state === "Done" ? "Step done" : state === "Skipped" ? "Step skipped" : "Step opened again")
  const goLive = () => setAsk({
    title: "Go live", icon: Rocket, button: "Go live", text: stillOpen > 0 ? `${stillOpen} step${stillOpen === 1 ? " is" : "s are"} still open.` : "The customer starts using the software for real.",
    fields: [{ key: "date", label: "Went live on", type: "date", value: today, max: today, min: o.startDate.slice(0, 10) }, ...(stillOpen > 0 ? [{ key: "evenIfOpen", label: "Go live anyway", type: "check" as const }] : []), { key: "note", label: "Note", optional: true }],
    go: (v) => run(() => actOnOnboarding(id, "golive", v), "The customer is live"),
  })
  const signOff = () => setAsk({
    title: "Customer signed off", icon: UserCheck, button: "Finish", text: "The customer agrees that everything works. This closes the onboarding.",
    fields: [{ key: "name", label: "Who signed for the customer", value: lookups?.clients.find((c) => c.customerId === o.customerId)?.contacts[0]?.name }, { key: "date", label: "On", type: "date", value: today, max: today, min: o.goLiveDate?.slice(0, 10) }, { key: "note", label: "Note", optional: true }],
    go: (v) => run(() => actOnOnboarding(id, "signoff", v), "Onboarding finished"),
  })
  const block = () => setAsk({ title: "Mark as blocked", icon: Ban, button: "Mark as blocked", danger: true, text: "It cannot go live until you clear this.", fields: [{ key: "note", label: "What is holding it up?", type: "long", placeholder: "e.g. Waiting for the customer’s data" }], go: (v) => run(() => actOnOnboarding(id, "block", v), "Marked as blocked") })
  const cancel = () => setAsk({ title: "Cancel this onboarding", icon: Ban, button: "Cancel it", danger: true, text: "It stays on record, but no more work can be written on it.", fields: [{ key: "note", label: "Why?", type: "long" }], go: (v) => run(() => actOnOnboarding(id, "cancel", v), "Onboarding cancelled") })

  return (
    <SoftwareShell title={`${o.number}: ${o.productName}`}
      subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><Link className="text-violet-700 hover:underline" href={`/generic-software/clients/${o.customerId}`}>{o.customerName}</Link><OnboardingBadges o={o} /></span>}
      actions={<>
        <Button id="on-print" variant="outline" onClick={() => printHtml(goLiveSheetHtml(o, business))}><Printer className="h-4 w-4" /> Print sheet</Button>
        {edit && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {edit && o.stage === "InProgress" && <Button id="on-golive" className={PRIMARY} disabled={!!o.blockedReason} onClick={goLive}><Rocket className="h-4 w-4" /> Go live</Button>}
        {edit && o.stage === "Live" && <Button id="on-signoff" className={PRIMARY} onClick={signOff}><UserCheck className="h-4 w-4" /> Customer signed off</Button>}
      </>}>

      {o.blockedReason && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <Ban className="h-5 w-5 text-rose-600" /><span className="min-w-[200px] flex-1"><b>Blocked:</b> {o.blockedReason}</span>
          {edit && <Button id="on-unblock" size="sm" variant="outline" disabled={busy} onClick={() => run(() => actOnOnboarding(id, "unblock"), "No longer blocked")}><Unlock className="h-4 w-4" /> It is solved</Button>}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Steps" actions={edit && <Button id="st-new" size="sm" variant="outline" onClick={() => setStep({ stepId: null, kind: null, title: "", staffId: o.managerStaffId ? String(o.managerStaffId) : "", dueDate: "", notes: "", files: [], state: "Open" })}><Plus className="h-4 w-4" /> Add a step</Button>}>
            <ProgressBar o={o} />
            <ul className="divide-y text-sm">
              {o.steps.map((s) => (
                <li key={s.stepId} className="flex items-start gap-2 py-2.5">
                  <button type="button" disabled={!edit || busy || (!!s.kind && s.state === "Done")} aria-label={s.state === "Done" ? `Open "${s.title}" again` : `Tick "${s.title}"`}
                    onClick={() => (s.kind === "GoLive" ? goLive() : s.kind === "SignOff" ? (o.stage === "Live" ? signOff() : toast({ title: "The customer signs off after going live." })) : setState(s, s.state === "Done" ? "Open" : "Done"))}
                    className="-m-1 rounded-full p-1 disabled:cursor-default enabled:hover:bg-slate-100">
                    {s.state === "Done" ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : s.state === "Skipped" ? <CircleSlash className="h-5 w-5 text-slate-400" /> : <Circle className="h-5 w-5 text-slate-400" />}
                  </button>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className={cn("text-slate-900", s.state === "Skipped" && "text-slate-500 line-through")}>{s.title}</div>
                    <div className={cn("text-xs", s.late ? "text-rose-700" : "text-slate-500")}>{[s.state === "Done" ? `Done ${fmtBusinessDate(s.doneOn)}${s.doneBy ? ` by ${s.doneBy}` : ""}` : s.state === "Skipped" ? "Skipped" : s.dueDate ? `${s.late ? "Was due" : "Due"} ${fmtBusinessDate(s.dueDate)}` : "No date", s.staffName].filter(Boolean).join(", ")}</div>
                    {s.notes && <p className="whitespace-pre-wrap break-words text-slate-700">{s.notes}</p>}
                    <FileThumbs files={s.files} />
                  </div>
                  {edit && <Button size="icon" variant="ghost" title={`Change ${s.title}`} onClick={() => setStep({ ...s, staffId: s.staffId ? String(s.staffId) : "", dueDate: s.dueDate?.slice(0, 10) ?? "", notes: s.notes ?? "" })}><Pencil className="h-4 w-4" /></Button>}
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Training" actions={edit && <Button id="tr-new" size="sm" variant="outline" onClick={() => setTraining({ trainingId: null, date: today, topic: "", trainerStaffId: o.managerStaffId ? String(o.managerStaffId) : "", mode: "InPerson", attendees: "", notes: "" })}><Plus className="h-4 w-4" /> Add a session</Button>}>
            {o.trainings.length === 0 ? <p className="text-sm text-slate-500">No training written down yet.</p> : (
              <ul className="divide-y text-sm">{o.trainings.map((t) => (
                <li key={t.trainingId} className="flex items-start gap-2 py-2">
                  <div className="min-w-0 flex-1"><div className="font-medium text-slate-900">{t.topic}</div><div className="text-slate-600">{[fmtBusinessDate(t.date), wordFor(TRAINING_MODES, t.mode), t.trainerName && `by ${t.trainerName}`].filter(Boolean).join(", ")}</div>{t.attendees && <div className="break-words text-slate-600">Attended: {t.attendees}</div>}{t.notes && <div className="break-words text-slate-500">{t.notes}</div>}</div>
                  {edit && <Button size="icon" variant="ghost" title={`Change ${t.topic}`} onClick={() => setTraining({ ...t, date: t.date.slice(0, 10), trainerStaffId: t.trainerStaffId ? String(t.trainerStaffId) : "", attendees: t.attendees ?? "", notes: t.notes ?? "" })}><Pencil className="h-4 w-4" /></Button>}
                  {open && rights.deleteClients && <Button size="icon" variant="ghost" title={`Delete ${t.topic}`} onClick={() => setRemove({ what: t.topic, go: () => deleteTraining(id, t.trainingId) })}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
                </li>))}</ul>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Plan">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              {([["Started", fmtBusinessDate(o.startDate)], ["Planned go-live", fmtBusinessDate(o.targetDate)], ["Went live", o.goLiveDate ? fmtBusinessDate(o.goLiveDate) : "Not yet"], ["Signed off", o.signedOffOn ? `${fmtBusinessDate(o.signedOffOn)}, ${o.signedOffBy}` : "Not yet"], ["Looked after by", o.managerName ?? "Nobody yet"]] as const).map(([l, v]) => <div key={l}><dt className="text-xs text-slate-500">{l}</dt><dd className="break-words text-slate-800">{v}</dd></div>)}
            </dl>
            {o.notes && <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{o.notes}</p>}
            {edit && <div className="flex flex-wrap gap-2">{!o.blockedReason && <Button id="on-block" size="sm" variant="outline" onClick={block}><Ban className="h-4 w-4" /> Mark as blocked</Button>}{o.stage === "InProgress" && <Button size="sm" variant="ghost" className="text-rose-700" onClick={cancel}>Cancel onboarding</Button>}</div>}
          </Card>
          <Card title="Licence" actions={edit && !o.licence && rights.addClients && <Button id="on-licence" size="sm" variant="outline" onClick={() => setLicensing(true)}><KeyRound className="h-4 w-4" /> Make one</Button>}>
            {o.licence ? <LicenceRows list={[o.licence]} showClient={false} /> : <p className="text-sm text-slate-500">No licence yet.</p>}
          </Card>
          <Card title="Agreement">{o.agreement ? <AgreementRows list={[o.agreement]} showParty={false} /> : <p className="text-sm text-slate-500">None linked. Press Change to link one.</p>}</Card>
          <HistoryCard lines={o.history} />
        </div>
      </div>

      <OnboardingDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} onboarding={o} onSaved={() => { setEditing(false); load() }} />
      <LicenceDialog open={licensing} onClose={() => setLicensing(false)} lookups={lookups} start={{ customerId: o.customerId, productId: o.productId }} onSaved={() => { setLicensing(false); load() }} />
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
      <ConfirmDeleteDialog open={!!remove} onOpenChange={(x) => !x && setRemove(null)} title={`Delete ${remove?.what ?? ""}?`} onConfirm={() => remove?.go()} onSuccess={() => { setRemove(null); load() }} />

      <Dialog open={!!step} onOpenChange={(x) => !x && !busy && setStep(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
          <DialogHeader><FormDialogTitle icon={ListChecks} color="purple">{step?.stepId ? "Change the step" : "Add a step"}</FormDialogTitle><DialogDescription>Never write a password here.</DialogDescription></DialogHeader>
          {step && <>
            <div className="grid gap-3 sm:grid-cols-2">
              <F label="Step" className="sm:col-span-2"><Input id="st-title" value={step.title} onChange={(e) => setStep({ ...step, title: e.target.value })} /></F>
              <F label="Who"><AddSelect add="staff" value={step.staffId} onChange={(staffId) => setStep({ ...step, staffId })}><option value="">Nobody yet</option>{lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}</AddSelect></F>
              <F label="Due"><Input type="date" value={step.dueDate} onChange={(e) => setStep({ ...step, dueDate: e.target.value })} /></F>
              {!step.kind && <F label="Where is it?"><NativeSelect id="st-state" value={step.state} onChange={(s) => setStep({ ...step, state: s as StepState })}><option value="Open">Still to do</option><option value="Done">Done</option><option value="Skipped">Skipped, not needed</option></NativeSelect></F>}
              <F label="Notes" className="sm:col-span-2"><Textarea id="st-notes" rows={3} value={step.notes} onChange={(e) => setStep({ ...step, notes: e.target.value })} /></F>
              <div className="space-y-2 sm:col-span-2"><FileThumbs files={step.files} onRemove={(p) => setStep({ ...step, files: step.files.filter((x) => x !== p) })} /><PictureButton pdf label="Add pictures or PDFs" onAdded={(p) => setStep((x) => x && { ...x, files: [...x.files, ...p] })} /></div>
            </div>
            <FormDialogFooter onCancel={() => setStep(null)} cancelDisabled={busy}>
              {step.stepId && !step.kind && rights.deleteClients && <Button variant="ghost" className="text-rose-700" onClick={() => { const s = step; setStep(null); setRemove({ what: s.title, go: () => deleteOnboardingStep(id, s.stepId!) }) }}><Trash2 className="h-4 w-4" /> Delete</Button>}
              <Button id="st-save" className={PRIMARY} disabled={busy || !step.title.trim()} onClick={async () => { if (await run(() => saveOnboardingStep(id, { ...step, staffId: step.staffId ? Number(step.staffId) : null, dueDate: step.dueDate || null }), "Step saved")) setStep(null) }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
            </FormDialogFooter>
          </>}
        </DialogContent>
      </Dialog>

      <Dialog open={!!training} onOpenChange={(x) => !x && !busy && setTraining(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
          <DialogHeader><FormDialogTitle icon={GraduationCap} color="purple">{training?.trainingId ? "Change the training" : "Add a training session"}</FormDialogTitle><DialogDescription>It is printed on the sign-off sheet.</DialogDescription></DialogHeader>
          {training && <>
            <div className="grid gap-3 sm:grid-cols-2">
              <F label="Topic" className="sm:col-span-2"><Input id="tr-topic" value={training.topic} onChange={(e) => setTraining({ ...training, topic: e.target.value })} /></F>
              <F label="Date"><Input type="date" value={training.date} onChange={(e) => setTraining({ ...training, date: e.target.value })} /></F>
              <F label="How"><NativeSelect value={training.mode} onChange={(mode) => setTraining({ ...training, mode })}>{TRAINING_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>
              <F label="Trainer"><AddSelect add="staff" value={training.trainerStaffId} onChange={(trainerStaffId) => setTraining({ ...training, trainerStaffId })}><option value="">Not said</option>{lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}</AddSelect></F>
              <F label="Who attended" className="sm:col-span-2"><Textarea id="tr-attendees" rows={2} placeholder="Names, with commas between" value={training.attendees} onChange={(e) => setTraining({ ...training, attendees: e.target.value })} /></F>
              <F label="Notes" className="sm:col-span-2"><Input value={training.notes} onChange={(e) => setTraining({ ...training, notes: e.target.value })} /></F>
            </div>
            <FormDialogFooter onCancel={() => setTraining(null)} cancelDisabled={busy}>
              <Button id="tr-save" className={PRIMARY} disabled={busy || !training.topic.trim() || !training.date} onClick={async () => { if (await run(() => saveTraining(id, { ...training, trainerStaffId: training.trainerStaffId ? Number(training.trainerStaffId) : null }), "Training saved")) setTraining(null) }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
            </FormDialogFooter>
          </>}
        </DialogContent>
      </Dialog>
    </SoftwareShell>
  )
}
