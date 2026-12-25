"use client"

// Pieces shared by the onboarding, licence and agreement pages (migration 736).

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import type { LucideIcon } from "lucide-react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Card, F, FileThumbs, fmtMoment, PictureButton, Pill, PRIMARY } from "@/components/generic/software/software-shell"
import type { Agreement, HistoryLine, Licence, Onboarding } from "@/lib/api/generic-software-lifecycle"
import { AGREEMENT_STAGE, agreementTypeName, BLOCKED_TONE, daysLeftText, LICENCE_STAGE, ONBOARDING_STAGE, progress } from "@/lib/generic/software-lifecycle"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export interface AskField { key: string; label: string; type?: "text" | "long" | "date" | "check" | "files"; value?: string; optional?: boolean; placeholder?: string; max?: string; min?: string }
export interface Ask { title: string; text: string; icon: LucideIcon; button: string; danger?: boolean; fields: AskField[]; go: (v: Record<string, any>) => Promise<boolean> }

/** One small dialog for every action that needs a reason, a date or a name. */
export function AskDialog({ ask, onClose }: { ask: Ask | null; onClose: () => void }) {
  const [v, setV] = useState<Record<string, any>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (ask) setV(Object.fromEntries(ask.fields.map((f) => [f.key, f.type === "check" ? false : f.type === "files" ? [] : f.value ?? ""]))) }, [ask])
  if (!ask) return null
  const missing = ask.fields.some((f) => !f.optional && f.type !== "check" && f.type !== "files" && !String(v[f.key] ?? "").trim())
  const set = (k: string, x: unknown) => setV((o) => ({ ...o, [k]: x }))
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader><FormDialogTitle icon={ask.icon} color="purple">{ask.title}</FormDialogTitle><DialogDescription>{ask.text}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          {ask.fields.map((f) => f.type === "check"
            ? <label key={f.key} className="flex items-center gap-2 text-sm"><Checkbox id={`ask-${f.key}`} checked={!!v[f.key]} onCheckedChange={(x) => set(f.key, !!x)} /> {f.label}</label>
            : f.type === "files"
              ? <div key={f.key} className="space-y-2"><p className="text-xs font-medium text-slate-600">{f.label}</p><FileThumbs files={v[f.key] ?? []} onRemove={(p) => set(f.key, v[f.key].filter((x: string) => x !== p))} /><PictureButton pdf label="Add a picture or PDF" onAdded={(p) => set(f.key, [...(v[f.key] ?? []), ...p])} /></div>
              : <F key={f.key} label={f.label}>{f.type === "long"
                  ? <Textarea id={`ask-${f.key}`} rows={3} placeholder={f.placeholder} value={v[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} />
                  : <Input id={`ask-${f.key}`} type={f.type ?? "text"} max={f.max} min={f.min} placeholder={f.placeholder} value={v[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} />}</F>)}
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          <Button id="ask-go" className={ask.danger ? "bg-rose-600 text-white hover:bg-rose-700" : PRIMARY} disabled={busy || missing}
            onClick={async () => { setBusy(true); const ok = await ask.go(v); setBusy(false); if (ok) onClose() }}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} {ask.button}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function HistoryCard({ lines }: { lines: HistoryLine[] }) {
  const [all, setAll] = useState(false)
  return (
    <Card title="History" actions={lines.length > 6 && <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${lines.length}`}</Button>}>
      <ul className="divide-y text-sm">
        {(all ? lines : lines.slice(0, 6)).map((h, i) => (
          <li key={i} className="py-2"><div className="text-slate-800">{h.action}{h.note ? <span className="break-words text-slate-600">: {h.note}</span> : null}</div><div className="text-xs text-slate-500">{fmtMoment(h.at)}{h.by ? `, ${h.by}` : ""}</div></li>
        ))}
      </ul>
    </Card>
  )
}

export function ProgressBar({ o }: { o: Pick<Onboarding, "stepsDone" | "stepsTotal"> }) {
  const p = progress(o)
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 min-w-[80px] flex-1 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-label="Steps done" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-violet-600" style={{ width: `${p}%` }} />
      </div>
      <span className="whitespace-nowrap text-xs tabular-nums text-slate-600">{o.stepsDone} of {o.stepsTotal}</span>
    </div>
  )
}

export const OnboardingBadges = ({ o }: { o: Onboarding }) => <>
  {o.blockedReason && <Pill tone={BLOCKED_TONE}>Blocked</Pill>}
  {o.late && <Pill tone="bg-amber-100 text-amber-800">Late</Pill>}
  <Pill tone={ONBOARDING_STAGE[o.stage].tone}>{ONBOARDING_STAGE[o.stage].label}</Pill>
</>
export const LicenceBadge = ({ l }: { l: Licence }) => <Pill tone={LICENCE_STAGE[l.stage].tone}>{LICENCE_STAGE[l.stage].label}</Pill>
export const agreementAlertText = (a: Agreement) =>
  a.alert === "Notice" ? `Give notice by ${fmtBusinessDate(a.noticeDate)} to end it` : a.alert === "Renews" ? `Renews by itself after ${fmtBusinessDate(a.termEnd)}` : a.alert === "Ends" ? `Ends on ${fmtBusinessDate(a.termEnd)}` : null
export const AgreementBadges = ({ a }: { a: Agreement }) => <>
  {a.alert && <Pill tone="bg-amber-100 text-amber-800">{agreementAlertText(a)}</Pill>}
  <Pill tone={AGREEMENT_STAGE[a.stage].tone}>{AGREEMENT_STAGE[a.stage].label}</Pill>
</>
export const agreementHref = (a: Pick<Agreement, "agreementId" | "isStaff">) => `/generic-software/agreements/${a.agreementId}${a.isStaff ? "?side=staff" : ""}`

function Row({ href, number, main, note, children }: { href: string; number: string; main: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <li><Link href={href} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm hover:bg-slate-50">
      <span className="font-medium text-violet-700">{number}</span>
      <span className="min-w-[160px] flex-1"><span className="break-words text-slate-900">{main}</span>{note && <span className="block text-xs text-slate-500">{note}</span>}</span>
      {children}
    </Link></li>
  )
}
export const OnboardingRows = ({ list, showClient = true }: { list: Onboarding[]; showClient?: boolean }) => (
  <ul className="divide-y">{list.map((o) => (
    <Row key={o.onboardingId} href={`/generic-software/onboarding/${o.onboardingId}`} number={o.number} main={showClient ? `${o.customerName}, ${o.productName}` : o.productName}
      note={o.blockedReason ? `Waiting: ${o.blockedReason}` : [o.stage === "InProgress" ? `Go-live ${fmtBusinessDate(o.targetDate)}` : o.goLiveDate ? `Live since ${fmtBusinessDate(o.goLiveDate)}` : null, o.nextStep && (o.stage === "InProgress" || o.stage === "Live") && `next: ${o.nextStep}`, o.managerName].filter(Boolean).join(", ")}>
      <span className="w-40"><ProgressBar o={o} /></span><OnboardingBadges o={o} />
    </Row>))}</ul>
)
export const LicenceRows = ({ list, showClient = true }: { list: Licence[]; showClient?: boolean }) => (
  <ul className="divide-y">{list.map((l) => (
    <Row key={l.licenceId} href={`/generic-software/licences/${l.licenceId}`} number={l.number} main={showClient ? `${l.customerName}, ${l.productName}` : l.productName}
      note={[l.planName, l.endDate ? `${fmtBusinessDate(l.endDate)}, ${daysLeftText(l.daysLeft)}` : "No end date", l.maxDevices != null && `${l.devicesInUse} of ${l.maxDevices} devices`].filter(Boolean).join(", ")}><LicenceBadge l={l} /></Row>))}</ul>
)
export const AgreementRows = ({ list, showParty = true }: { list: Agreement[]; showParty?: boolean }) => (
  <ul className="divide-y">{list.map((a) => (
    <Row key={a.agreementId} href={agreementHref(a)} number={a.number} main={showParty ? `${a.title}, ${a.party}` : a.title}
      note={[agreementTypeName(a.type), `from ${fmtBusinessDate(a.startDate)}`, a.termEnd ? `to ${fmtBusinessDate(a.termEnd)}` : "no end date"].join(", ")}><AgreementBadges a={a} /></Row>))}</ul>
)

/** Filter buttons with counts. */
export function Views<K extends string>({ value, onChange, views }: { value: K; onChange: (k: K) => void; views: { key: K; label: string; count?: number }[] }) {
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label="Show">
      {views.map((x) => <button key={x.key} aria-pressed={value === x.key} onClick={() => onChange(x.key)}
        className={cn("rounded-md border px-3 py-1.5 text-sm", value === x.key ? "border-violet-600 bg-violet-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50")}>{x.label}{x.count != null ? ` (${x.count})` : ""}</button>)}
    </div>
  )
}

export function Failed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <Card><p className="text-sm text-rose-700">{message}</p><Button variant="outline" onClick={onRetry}>Try again</Button></Card>
}
