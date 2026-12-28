"use client"

// One agreement (migration 736): the words with the details filled in, who signed, the signed copy, and its dates.
// "?side=staff" = an agreement with staff, which follows the Staff permission.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Ban, CalendarClock, CalendarX, Pencil, Printer, Rocket, Send, Signature, Trash2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { useToast } from "@/hooks/use-toast"
import { useAuthStore } from "@/lib/store/auth-store"
import { Card, FileThumbs, Loading, PictureButton, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { agreementAlertText, AgreementBadges, AskDialog, Failed, HistoryCard, type Ask } from "@/components/generic/software/lifecycle-bits"
import { AgreementDialog } from "@/components/generic/software/agreement-dialog"
import { OnboardingDialog } from "@/components/generic/software/onboarding-dialog"
import { actOnAgreement, deleteAgreement, getAgreement, type AgreementDetail } from "@/lib/api/generic-software-lifecycle"
import { addDays, addMonths, agreementTypeName } from "@/lib/generic/software-lifecycle"
import { agreementHtml, agreementText } from "@/lib/generic/software-print"
import { printHtml } from "@/lib/generic/car-print"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { fmtMoney } from "@/lib/currency"

export default function AgreementPage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const business = useAuthStore((s) => s.activeFarmName) ?? ""
  const { lookups } = useSoftwareLookups()
  const [staff, setStaff] = useState<boolean | null>(null)
  const [a, setA] = useState<AgreementDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [starting, setStarting] = useState(false)
  useKeptState("page:starting", starting, setStarting)
  const [removing, setRemoving] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  useEffect(() => { setStaff(new URLSearchParams(window.location.search).get("side") === "staff") }, [])
  const load = useCallback(async () => {
    if (staff == null) return
    try { setA(await getAgreement(staff, id)); setFailed("") } catch (e: any) { setFailed(e?.message ?? "Could not load the agreement") }
  }, [staff, id])
  useEffect(() => { load() }, [load])
  if (failed) return <SoftwareShell title="Agreement"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!a || staff == null) return <SoftwareShell title="Agreement"><Loading /></SoftwareShell>

  const act = async (what: Parameters<typeof actOnAgreement>[2], data: object, done: string) => {
    setBusy(true)
    try { await actOnAgreement(staff, id, what, data); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  const edit = staff ? rights.editStaff : rights.editClients, del = staff ? rights.deleteStaff : rights.deleteClients
  const today = companyToday()
  const text = agreementText(a, business, fmtMoney)
  const unsigned = a.stage === "Draft" || a.stage === "Sent", inForce = a.stage === "Active" || a.stage === "Signed"
  const sign = () => setAsk({
    title: "It is signed", icon: Signature, button: "Save the signing", text: "The words are kept exactly as they stand now.",
    fields: [{ key: "signedByThem", label: `Who signed for ${a.party}`, value: a.contactName ?? "" }, { key: "signedByUs", label: `Who signed for ${business || "you"}` }, { key: "date", label: "Signed on", type: "date", value: today, max: today }, { key: "files", label: "Signed copy", type: "files" }],
    go: (v) => act("sign", { ...v, signedBody: text }, "Agreement signed"),
  })
  const extend = () => setAsk({ title: "Extend it", icon: CalendarClock, button: "Extend", text: `It runs to ${fmtBusinessDate(a.termEnd)} now.`, fields: [{ key: "endDate", label: "New end date", type: "date", value: addMonths(a.termEnd!, 12), min: addDays(a.termEnd!, 1) }, { key: "note", label: "Reason", type: "long" }], go: (v) => act("extend", v, "Agreement extended") })
  const end = () => setAsk({ title: "End it early", icon: CalendarX, button: "End it", danger: true, text: "It will not renew any more.", fields: [{ key: "date", label: "Ended on", type: "date", value: today, max: today }, { key: "note", label: "Why?", type: "long" }], go: (v) => act("end", v, "Agreement ended") })
  const facts: [string, string | null][] = [
    ["Type", agreementTypeName(a.type)], ["Product", a.productName], ["Starts", fmtBusinessDate(a.startDate)], ["Ends", a.termEnd ? fmtBusinessDate(a.termEnd) : "No end date"], ["Renews by itself", a.renews ? `Yes, ${a.renewMonths} months each time` : "No"],
    ["Notice", a.noticeDays > 0 ? `${a.noticeDays} days${a.noticeDate ? `, by ${fmtBusinessDate(a.noticeDate)}` : ""}` : "None"], ["Value", a.value != null ? fmtMoney(a.value) : null], ["Sent", a.sentOn ? fmtBusinessDate(a.sentOn) : null],
    ["Signed", a.signedOn ? fmtBusinessDate(a.signedOn) : "Not yet"], ["Signed by them", a.signedByThem], ["Signed by us", a.signedByUs],
  ]

  return (
    <SoftwareShell title={`${a.number}: ${a.title}`}
      subtitle={<span className="flex flex-wrap items-center gap-2 pt-1">{a.customerId ? <Link className="text-violet-700 hover:underline" href={`/generic-software/clients/${a.customerId}`}>{a.party}</Link> : a.party}<AgreementBadges a={a} /></span>}
      actions={<>
        <Button id="ag-print" variant="outline" onClick={() => printHtml(agreementHtml(a, business, fmtMoney))}><Printer className="h-4 w-4" /> Print</Button>
        {edit && a.stage === "Draft" && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {edit && a.stage === "Draft" && <Button id="ag-send" variant="outline" disabled={busy} onClick={() => act("send", {}, "Marked as sent")}><Send className="h-4 w-4" /> Mark as sent</Button>}
        {edit && unsigned && <Button id="ag-sign" className={PRIMARY} onClick={sign}><Signature className="h-4 w-4" /> It is signed</Button>}
        {inForce && a.customerId && !a.onboardingId && rights.addClients && <Button id="ag-onboard" className={PRIMARY} onClick={() => setStarting(true)}><Rocket className="h-4 w-4" /> Start onboarding</Button>}
      </>}>
      {a.alert && <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><CalendarClock className="h-5 w-5 text-amber-600" /> {agreementAlertText(a)}.</div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={a.signedBody ? "The words, as signed" : "The words"} className="lg:col-span-2"><div id="ag-text" className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">{text || "Nothing written yet. Press Change."}</div></Card>
        <div className="space-y-4">
          <Card title="Details">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="break-words text-slate-800">{v}</dd></div>)}</dl>
            {a.onboardingId && <Link className="text-sm text-violet-700 hover:underline" href={`/generic-software/onboarding/${a.onboardingId}`}>See the onboarding</Link>}
            <div className="flex flex-wrap gap-2">
              {edit && a.stage === "Sent" && <Button size="sm" variant="outline" disabled={busy} onClick={() => act("draft", {}, "Back to draft")}><Undo2 className="h-4 w-4" /> Back to draft</Button>}
              {edit && inForce && a.termEnd && <Button id="ag-extend" size="sm" variant="outline" onClick={extend}><CalendarClock className="h-4 w-4" /> Extend</Button>}
              {edit && inForce && <Button size="sm" variant="ghost" className="text-rose-700" onClick={end}><CalendarX className="h-4 w-4" /> End early</Button>}
              {edit && unsigned && <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => setAsk({ title: "Cancel this agreement", icon: Ban, button: "Cancel it", danger: true, text: "It stays on record as cancelled.", fields: [{ key: "note", label: "Why?", optional: true }], go: (v) => act("cancel", v, "Agreement cancelled") })}><Ban className="h-4 w-4" /> Cancel it</Button>}
              {del && a.stage === "Draft" && <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4" /> Delete</Button>}
            </div>
          </Card>
          {a.signedOn && <Card title="Signed copy">
            {a.files.length === 0 && <p className="text-sm text-slate-500">Not added yet.</p>}
            <FileThumbs files={a.files} onRemove={edit ? (p) => act("files", { files: a.files.filter((x) => x !== p) }, "Removed") : undefined} />
            {edit && <PictureButton pdf label="Add a picture or PDF" onAdded={(p) => act("files", { files: [...a.files, ...p] }, "Signed copy added")} />}
          </Card>}
          <HistoryCard lines={a.history} />
        </div>
      </div>
      <AgreementDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} staff={staff} agreement={a} onSaved={() => { setEditing(false); load() }} />
      <OnboardingDialog open={starting} onClose={() => setStarting(false)} lookups={lookups} start={{ customerId: a.customerId, productId: a.productId, agreementId: a.agreementId }} onSaved={(x) => { setStarting(false); router.push(`/generic-software/onboarding/${x}`) }} />
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
      <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} title={`Delete ${a.number}?`} onConfirm={() => deleteAgreement(staff, id)} onSuccess={() => router.push(`/generic-software/agreements${staff ? "?side=staff" : ""}`)} />
    </SoftwareShell>
  )
}
