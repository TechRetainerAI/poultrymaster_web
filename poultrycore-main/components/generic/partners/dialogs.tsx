"use client"

// Partners & Capital — forms. Each one calls a single server function; the
// server validates again and refuses in plain English.

import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, Loader2, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { SingleProjectField, EMPTY_SINGLE_PROJECT, singleAssignment, type SingleProjectValue } from "@/components/generic/projects/form-project-field"
import { ProjectPicker } from "@/components/generic/projects/project-picker"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import {
  checkMovement, createAdjustment, createAgreement, createPartner, createPartnerLoan, recordMovement,
  repayPartnerLoan, saveOpening, setPartnerStatus, updateAgreement, updatePartner, setAgreementTerms, SETTLEMENT_PERIODS, type SettlementPeriod,
  type Agreement, type AgreementInput, type MovementCheck, type Partner, type PartnerMovement, type PartnerStatus,
} from "@/lib/api/generic-partners"
import { agreementProblems, parseRatio, unitsToPercents, type AgreementMethod } from "@/lib/generic/partner-math"
import { PartnerSelect, suggestWithdrawalType, todayIso, useCashAccounts, usePartnerAccess, usePartnershipsEnabled } from "./shared"

const PAYMENT_METHODS = ["Cash", "BankTransfer", "MoMo", "Cheque", "Card", "Other"]
const errText = (e: any) => e?.message ?? String(e)

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-slate-600">{label}</Label>
      {children}
      {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
    </div>
  )
}

// ============================================================ partner

export function PartnerDialog({ open, onOpenChange, partner, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; partner?: Partner | null; onSaved: (id: number) => void
}) {
  const { toast } = useToast()
  const [f, setF] = useState<Partial<Partner>>({})
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) setF(partner ? { ...partner } : { kind: "Individual", joinedDate: todayIso(), projectOnly: false }) }, [open, partner])
  const set = (k: keyof Partner, v: unknown) => setF((x) => ({ ...x, [k]: v }))
  const save = async () => {
    setSaving(true)
    try {
      const data = { name: f.name, kind: f.kind, email: f.email, phone: f.phone, address: f.address, joinedDate: f.joinedDate,
        role: f.role, projectOnly: f.projectOnly, agreementRef: f.agreementRef, documentRef: f.documentRef, notes: f.notes, linkedUserId: f.linkedUserId }
      let id = partner?.partnerId
      if (id) await updatePartner(id, data)
      else id = (await createPartner(data)).partnerId
      toast({ title: partner ? "Partner updated" : "Partner registered", description: "No login or access was created — that is set up separately under Staff." })
      onSaved(id!)
      onOpenChange(false)
    } catch (e) { toast({ title: "Could not save", description: errText(e), variant: "destructive" }) } finally { setSaving(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{partner ? `Edit ${partner.name}` : "Register a partner"}</DialogTitle>
          <DialogDescription>A partner is a financial party. Registering one does not create a login, an employee or any access.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Name *"><Input value={f.name ?? ""} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Type">
            <Select value={f.kind ?? "Individual"} onValueChange={(v) => set("kind", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="Individual">Individual</SelectItem><SelectItem value="Organization">Organization</SelectItem></SelectContent>
            </Select>
          </Field>
          <Field label="Email"><Input type="email" value={f.email ?? ""} onChange={(e) => set("email", e.target.value)} /></Field>
          <Field label="Phone"><Input value={f.phone ?? ""} onChange={(e) => set("phone", e.target.value)} /></Field>
          <Field label="Joined on"><Input type="date" value={f.joinedDate?.slice(0, 10) ?? ""} onChange={(e) => set("joinedDate", e.target.value)} /></Field>
          <Field label="Role"><Input placeholder="e.g. Managing partner, Investor" value={f.role ?? ""} onChange={(e) => set("role", e.target.value)} /></Field>
          <div className="sm:col-span-2"><Field label="Address"><Input value={f.address ?? ""} onChange={(e) => set("address", e.target.value)} /></Field></div>
          <Field label="Partnership agreement ref."><Input value={f.agreementRef ?? ""} onChange={(e) => set("agreementRef", e.target.value)} /></Field>
          <Field label="Supporting document ref."><Input placeholder="File name or link" value={f.documentRef ?? ""} onChange={(e) => set("documentRef", e.target.value)} /></Field>
          <div className="sm:col-span-2 flex items-center justify-between rounded border p-2">
            <div>
              <div className="text-sm">Project-only participant</div>
              <div className="text-[11px] text-slate-500">Takes part in specific projects without owning a share of the whole company.</div>
            </div>
            <Switch checked={Boolean(f.projectOnly)} onCheckedChange={(v) => set("projectOnly", v)} />
          </div>
          <div className="sm:col-span-2"><Field label="Notes"><Textarea rows={2} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} /></Field></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={save} disabled={saving || !f.name?.trim()}>{saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function PartnerStatusDialog({ open, onOpenChange, partner, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; partner: Partner | null; onSaved: () => void
}) {
  const { toast } = useToast()
  const fmt = useFmt()
  const [status, setStatus] = useState<PartnerStatus>("Active")
  const [exitDate, setExitDate] = useState(todayIso())
  const [settlement, setSettlement] = useState("")
  const [notes, setNotes] = useState("")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open && partner) { setStatus(partner.status); setReason(""); setNotes(partner.exitNotes ?? ""); setSettlement(partner.agreedSettlement != null ? String(partner.agreedSettlement) : "") } }, [open, partner])
  if (!partner) return null
  const leaving = status === "Retired" || status === "Exited"
  const save = async () => {
    setSaving(true)
    try {
      await setPartnerStatus(partner.partnerId, { status, exitDate: leaving ? exitDate : undefined, exitNotes: notes, agreedSettlement: leaving && settlement !== "" ? Number(settlement) : null, reason })
      toast({ title: "Status changed" }); onSaved(); onOpenChange(false)
    } catch (e) { toast({ title: "Could not change status", description: errText(e), variant: "destructive" }) } finally { setSaving(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Status of {partner.name}</DialogTitle>
          <DialogDescription>A partner who leaves stays in every historical report. Nothing is deleted.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Status">
            <Select value={status} onValueChange={(v) => setStatus(v as PartnerStatus)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{["Active", "Inactive", "Retired", "Exited"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {leaving && (
            <>
              {partner.balance != null && (
                <div className="rounded border bg-slate-50 p-2 text-xs space-y-0.5">
                  <div>Account balance today: <b>{fmt(partner.balance)}</b> (capital {fmt(partner.netCapital ?? 0)}, undistributed profit {fmt(partner.undistributedProfit ?? 0)})</div>
                  <div>Loans: owed to partner {fmt(partner.loanFromPartner ?? 0)}, owed by partner {fmt(partner.loanToPartner ?? 0)}</div>
                </div>
              )}
              <Field label="Exit date"><Input type="date" value={exitDate} onChange={(e) => setExitDate(e.target.value)} /></Field>
              <Field label="Agreed settlement amount" hint="What was agreed to pay out. Payments are recorded as Settlement movements; any difference from the balance needs an accounting decision and is not posted automatically.">
                <NumberInput value={settlement} onChange={(e) => setSettlement(e.target.value)} />
              </Field>
              <Field label="Exit notes"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
            </>
          )}
          <Field label="Reason *"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={save} disabled={saving || !reason.trim()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ============================================================ money in / out

const MOVEMENTS: { value: PartnerMovement; label: string; help: string }[] = [
  { value: "Contribution", label: "Capital contribution", help: "Money a partner puts into the business. Increases cash and the partner's capital. Not revenue." },
  { value: "CapitalWithdrawal", label: "Capital withdrawal", help: "Takes capital back out. Decreases cash and capital. Not an expense." },
  { value: "ProfitDistribution", label: "Profit distribution", help: "Pays out allocated profit. Decreases cash and undistributed profit." },
  { value: "Drawing", label: "Drawing (advance)", help: "Money taken ahead of future profit. Decreases cash and the profit account." },
  { value: "Settlement", label: "Settlement payment", help: "Pays out a partner who is leaving." },
]

/** Record a partner's money. The SAME Owner Money posting as the Owner Money page. */
export function MovementDialog({ open, onOpenChange, partners, partnerId, movement, projectId, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void
  partners: Partner[]; partnerId?: number | null; movement?: PartnerMovement; projectId?: number | null
  onSaved: () => void
}) {
  const { toast } = useToast()
  const fmt = useFmt()
  const access = usePartnerAccess()
  const { projectsEnabled } = usePartnershipsEnabled()
  const accounts = useCashAccounts()
  const [pid, setPid] = useState<number | null>(null)
  const [mv, setMv] = useState<PartnerMovement>("Contribution")
  // Picked by hand (stop choosing it from the partner's balances), and why it
  // was chosen automatically when it was.
  const [mvTouched, setMvTouched] = useState(false)
  const [mvAuto, setMvAuto] = useState<string | null>(null)
  const [amount, setAmount] = useState("")
  const [acct, setAcct] = useState("")
  const [date, setDate] = useState(todayIso())
  const [method, setMethod] = useState("BankTransfer")
  const [reference, setReference] = useState("")
  const [notes, setNotes] = useState("")
  const [approve, setApprove] = useState(true)
  const [excess, setExcess] = useState("")
  const [project, setProject] = useState<SingleProjectValue>(EMPTY_SINGLE_PROJECT)
  const [check, setCheck] = useState<MovementCheck | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setPid(partnerId ?? null); setMv(movement ?? "Contribution"); setAmount(""); setDate(todayIso()); setReference("")
    setNotes(""); setExcess(""); setApprove(access.approveCapital); setCheck(null); setMvTouched(false); setMvAuto(null)
    setProject({ ...EMPTY_SINGLE_PROJECT, projectId: projectId ?? null, costClass: "Financing" })
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open && !acct && accounts[0]) setAcct(String(accounts[0].genericCashAccountId)) }, [open, accounts, acct])

  // "Record withdrawal" opens on Capital withdrawal; once a partner is chosen,
  // start on the type that matches what they hold (profit first).
  useEffect(() => {
    if (!open || !pid || mvTouched || movement !== "CapitalWithdrawal") return
    let live = true
    suggestWithdrawalType(pid).then((s) => { if (live && s) { setMv(s.movement); setMvAuto(s.reason) } })
    return () => { live = false }
  }, [open, pid, mvTouched, movement])

  const amt = Number(amount) || 0
  useEffect(() => {
    if (!open || !pid || amt <= 0) { setCheck(null); return }
    const t = setTimeout(() => {
      checkMovement({ partnerId: pid, movement: mv, amount: amt, cashAccountId: Number(acct) || null }).then(setCheck).catch(() => setCheck(null))
    }, 300)
    return () => clearTimeout(t)
  }, [open, pid, mv, amt, acct])

  const save = async () => {
    if (!pid) return
    setSaving(true)
    try {
      const r = await recordMovement({
        partnerId: pid, movement: mv, amount: amt, cashAccountId: Number(acct), date, paymentMethod: method,
        reference: reference || undefined, notes: notes || undefined, approve, excessReason: excess || undefined,
        projects: projectsEnabled && (project.projectId || project.splits) ? singleAssignment(project) : undefined,
      })
      toast({
        title: r.status === "Posted" ? "Recorded and posted" : "Saved as a draft",
        description: r.status === "Posted" ? `${fmt(amt)} — cash and the partner account are updated.` : "No money has moved. Someone with approval rights must approve it.",
      })
      onSaved(); onOpenChange(false)
    } catch (e) { toast({ title: "Could not record", description: errText(e), variant: "destructive" }) } finally { setSaving(false) }
  }
  const help = MOVEMENTS.find((m) => m.value === mv)?.help
  // 567: a profit distribution above eligible profit is refused (no reason
  // override); paying ahead is a Drawing (advance), which still takes a reason.
  const distBlocked = mv === "ProfitDistribution" && Boolean(check?.excess)
  const needsReason = Boolean(check?.excess) && approve && !distBlocked
  // Too much for the chosen type, but another type covers it — e.g. capital is
  // 0 while the money is undistributed profit. Point to the right type.
  const better: { to: PartnerMovement; text: string } | null = !check?.excess ? null
    : mv === "CapitalWithdrawal" && check.currentBalance >= amt
      ? { to: "ProfitDistribution", text: `This partner's money is profit, not capital: ${fmt(check.currentBalance)} of undistributed profit is available. A capital withdrawal only takes back capital they put in (${fmt(check.capitalBalance)}). To pay the profit, use Profit distribution.` }
      : (mv === "ProfitDistribution" || mv === "Drawing") && check.capitalBalance >= amt
        ? { to: "CapitalWithdrawal", text: `This partner has ${fmt(check.capitalBalance)} of capital. To take capital back, use Capital withdrawal.` }
        : null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Partner money</DialogTitle>
          <DialogDescription>Recorded once, as an Owner Money entry: cash, Cash Flow and the partner's account all read the same record.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2"><Field label="Partner *"><PartnerSelect partners={partners} value={pid} onChange={setPid} includeExited={mv === "Settlement"} /></Field></div>
          <div className="sm:col-span-2">
            <Field label="Type" hint={mvAuto && !mvTouched ? `${help} ${mvAuto}` : help}>
              <Select value={mv} onValueChange={(v) => { setMv(v as PartnerMovement); setMvTouched(true) }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{MOVEMENTS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          </div>
          <Field label="Amount *"><NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={mv === "Contribution" ? "Received into *" : "Paid from *"}>
            <Select value={acct} onValueChange={setAcct}>
              <SelectTrigger><SelectValue placeholder="Cash account" /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}{a.currentBalance != null ? ` · ${fmt(a.currentBalance)}` : ""}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Payment method">
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
          <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          {projectsEnabled && (
            <div className="sm:col-span-2">
              <SingleProjectField value={project} onChange={setProject} amount={amt} showCostClass={false}
                label="Project / contract" hint="Split across several projects if the money funds more than one. One payment, one cash record." />
            </div>
          )}
        </div>
        {check && check.warnings.length > 0 && (
          <div className="rounded border border-amber-300 bg-amber-50 p-2 text-xs space-y-1">
            {check.warnings.map((w) => <div key={w.code} className="flex gap-1"><AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />{w.message}</div>)}
          </div>
        )}
        {better && (
          <div className="rounded border border-sky-300 bg-sky-50 p-2 text-xs space-y-2">
            <div>{better.text}</div>
            <Button size="sm" variant="outline" className="h-7" onClick={() => { setMv(better.to); setMvTouched(true); setExcess("") }}>
              Switch to {MOVEMENTS.find((m) => m.value === better.to)?.label}
            </Button>
          </div>
        )}
        {check && mv !== "Contribution" && (
          <div className="text-[11px] text-slate-500">Partner today: capital {fmt(check.capitalBalance)} · undistributed profit {fmt(check.currentBalance)} · account {fmt(check.balance)}
            {mv === "ProfitDistribution" && check.eligible != null && <> · <b>eligible to distribute {fmt(check.eligible)}</b></>}</div>
        )}
        {distBlocked && (
          <div className="rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-900 space-y-1">
            <div>This is more than the profit that can be distributed now{check?.mode === "FORMAL" ? " (only approved profit can be paid)" : ""}.</div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setMv("Drawing")}>Pay it as a Drawing (advance)</Button>
              {check?.mode === "FORMAL" && <Button type="button" size="sm" variant="ghost" asChild><a href="/generic-partners?tab=allocations">Approve a profit allocation</a></Button>}
            </div>
          </div>
        )}
        {needsReason && <Field label="Reason for paying more than the entitlement *"><Input value={excess} onChange={(e) => setExcess(e.target.value)} /></Field>}
        <div className="flex items-center justify-between rounded border p-2">
          <div className="text-sm">{approve ? "Approve and post now" : "Save as a draft (moves no money)"}</div>
          <Switch checked={approve} disabled={!access.approveCapital} onCheckedChange={setApprove} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={save} disabled={saving || !pid || amt <= 0 || !acct || (needsReason && !excess.trim()) || (distBlocked && approve)}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}{approve ? "Record & approve" : "Save draft"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ============================================================ agreements

type LineDraft = { partnerId: number | null; ownershipPct: string; profit: string; loss: string; agreedCapital: string }

export function AgreementDialog({ open, onOpenChange, partners, agreement, scope, projectId, supersede, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; partners: Partner[]
  agreement?: Agreement | null           // edit a draft
  supersede?: Agreement | null           // new version of an approved one
  scope?: "Company" | "Project"; projectId?: number | null
  onSaved: (id: number) => void
}) {
  const { toast } = useToast()
  const base = agreement ?? supersede ?? null
  const [name, setName] = useState("")
  const [sc, setSc] = useState<"Company" | "Project">("Company")
  const [prj, setPrj] = useState<number | null>(null)
  const [method, setMethod] = useState<AgreementMethod>("Fixed")
  const [basis, setBasis] = useState("NetCapital")
  const [cutoff, setCutoff] = useState("")
  const [from, setFrom] = useState(todayIso())
  const [to, setTo] = useState("")
  const [ratio, setRatio] = useState("")
  const [sameLoss, setSameLoss] = useState(true)
  const [doc, setDoc] = useState("")
  const [notes, setNotes] = useState("")
  const [lines, setLines] = useState<LineDraft[]>([])
  const [saving, setSaving] = useState(false)
  // 586: how profit and loss are netted before the percentages apply
  const [period, setPeriod] = useState<SettlementPeriod>("CUMULATIVE")

  useEffect(() => {
    if (!open) return
    setName(supersede ? `${supersede.name} (v${supersede.version + 1})` : base?.name ?? "")
    setSc(base?.scope ?? scope ?? "Company"); setPrj(base?.projectId ?? projectId ?? null)
    setMethod(base?.method ?? "Fixed"); setBasis(base?.contributionBasis ?? "NetCapital"); setCutoff(base?.basisCutoff ?? "")
    setFrom(agreement?.effectiveFrom ?? todayIso()); setTo(agreement?.effectiveTo ?? ""); setRatio("")
    setDoc(base?.documentRef ?? ""); setNotes(base?.notes ?? ""); setPeriod(base?.settlementPeriod ?? "CUMULATIVE")
    const src = base?.lines ?? partners.filter((p) => p.status === "Active" && !p.projectOnly).map((p) => ({ partnerId: p.partnerId } as any))
    setLines(src.map((l: any) => ({ partnerId: l.partnerId, ownershipPct: l.ownershipPct != null ? String(l.ownershipPct) : "",
      profit: l.profitUnits != null ? String(l.profitUnits) : "", loss: l.lossUnits != null ? String(l.lossUnits) : "",
      agreedCapital: l.agreedCapital != null ? String(l.agreedCapital) : "" })))
    setSameLoss(!base || (base.lines ?? []).every((l) => l.lossUnits === l.profitUnits))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const applyRatio = () => {
    const r = parseRatio(ratio)
    if (!r) { toast({ title: "Type a ratio like 3:2 or 2:1:1", variant: "destructive" }); return }
    setLines((ls) => ls.map((l, i) => ({ ...l, profit: r[i] != null ? String(r[i]) : l.profit })))
  }
  const draft = lines.filter((l) => l.partnerId != null).map((l) => ({
    partnerId: l.partnerId!, ownershipPct: l.ownershipPct === "" ? null : Number(l.ownershipPct),
    profitUnits: l.profit === "" ? null : Number(l.profit), lossUnits: sameLoss ? (l.profit === "" ? null : Number(l.profit)) : (l.loss === "" ? null : Number(l.loss)),
    agreedCapital: l.agreedCapital === "" ? null : Number(l.agreedCapital),
  }))
  const problems = agreementProblems(method, sc, draft, method === "Contribution" ? basis : null)
  const profitPct = unitsToPercents(draft.map((l) => l.profitUnits ?? 0))
  const lossPct = unitsToPercents(draft.map((l) => l.lossUnits ?? 0))

  const save = async () => {
    setSaving(true)
    try {
      const data: AgreementInput = {
        name, scope: sc, projectId: sc === "Project" ? prj : null, method, contributionBasis: method === "Contribution" ? basis : null,
        basisCutoff: method === "Contribution" && basis === "CapitalAtDate" ? cutoff : null, effectiveFrom: from, effectiveTo: to || null,
        supersedesId: supersede?.agreementId ?? agreement?.supersedesId ?? null, documentRef: doc || null, notes: notes || null,
        lines: draft.map((l) => ({ ...l, profitUnits: method === "Contribution" ? 0 : l.profitUnits, lossUnits: method === "Contribution" ? 0 : l.lossUnits })),
      }
      let id = agreement?.agreementId
      if (id) await updateAgreement(id, data)
      else id = (await createAgreement(data)).agreementId
      // the terms call replaces every term, so the reserve terms go back as they were
      if (period !== (agreement?.settlementPeriod ?? "CUMULATIVE"))
        await setAgreementTerms(id!, { settlementPeriod: period, reserveMode: agreement?.reserveMode ?? null,
          reservePct: agreement?.reservePct ?? null, allowOffsets: agreement?.allowOffsets ?? null })
      toast({ title: "Agreement saved as a draft", description: "It takes effect only once approved." })
      onSaved(id!); onOpenChange(false)
    } catch (e) { toast({ title: "Could not save", description: errText(e), variant: "destructive" }) } finally { setSaving(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{supersede ? `New version of ${supersede.agreementNumber}` : agreement ? `Edit ${agreement.agreementNumber}` : "New profit-sharing agreement"}</DialogTitle>
          <DialogDescription>Ownership, profit share and loss share are separate. An approved agreement is never edited — a change is a new version from a later date, and profit already allocated keeps the ratios it was allocated with.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2"><Field label="Name *"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field></div>
          <Field label="Applies to">
            <Select value={sc} onValueChange={(v) => setSc(v as any)} disabled={Boolean(supersede || agreement)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="Company">The whole company</SelectItem><SelectItem value="Project">One project / contract</SelectItem></SelectContent>
            </Select>
          </Field>
          {sc === "Project" && <div className="sm:col-span-3"><Field label="Project *"><ProjectPicker value={prj} onChange={setPrj} disabled={Boolean(supersede || agreement)} /></Field></div>}
          <Field label="How profit is shared">
            <Select value={method} onValueChange={(v) => setMethod(v as AgreementMethod)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Fixed">Fixed percentages</SelectItem>
                <SelectItem value="Ratio">Ratio (e.g. 3:2)</SelectItem>
                <SelectItem value="Contribution">By capital contributed</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Effective from *"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Effective to" hint="Leave blank: until replaced."><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <div className="sm:col-span-3">
            <Field label="Profit and loss are netted over" hint="Each scope's revenue, expenses, profits and losses are netted over this period first; only the net result is split by the percentages. A reporting filter never changes this.">
              <Select value={period} onValueChange={(v) => setPeriod(v as SettlementPeriod)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{SETTLEMENT_PERIODS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          </div>
          {method === "Contribution" && (
            <>
              <div className="sm:col-span-2">
                <Field label="Capital basis" hint="Worked out and frozen when the agreement is approved. Later contributions never change it.">
                  <Select value={basis} onValueChange={setBasis}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="AgreedCapital">Original agreed capital (typed below)</SelectItem>
                      <SelectItem value="TotalContributions">Total contributions</SelectItem>
                      <SelectItem value="NetCapital">Net capital (contributions less withdrawals)</SelectItem>
                      <SelectItem value="CapitalAtDate">Net capital at a cutoff date</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              {basis === "CapitalAtDate" && <Field label="Cutoff date *"><Input type="date" value={cutoff} onChange={(e) => setCutoff(e.target.value)} /></Field>}
            </>
          )}
          {method === "Ratio" && (
            <div className="sm:col-span-3 flex items-end gap-2">
              <div className="flex-1"><Field label="Quick ratio (in the order of the rows)"><Input placeholder="5:3:2" value={ratio} onChange={(e) => setRatio(e.target.value)} /></Field></div>
              <Button variant="outline" onClick={applyRatio}>Apply</Button>
            </div>
          )}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-48">Partner</TableHead>
              {sc === "Company" && <TableHead className="w-24">Ownership %</TableHead>}
              {method !== "Contribution" && <TableHead className="w-28">{method === "Fixed" ? "Profit %" : "Profit ratio"}</TableHead>}
              {method !== "Contribution" && !sameLoss && <TableHead className="w-28">{method === "Fixed" ? "Loss %" : "Loss ratio"}</TableHead>}
              {method === "Contribution" && basis === "AgreedCapital" && <TableHead className="w-32">Agreed capital</TableHead>}
              {method !== "Contribution" && <TableHead className="w-24 text-right">= profit / loss</TableHead>}
              <TableHead className="w-8" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((l, i) => (
              <TableRow key={i}>
                <TableCell><PartnerSelect partners={partners} value={l.partnerId} onChange={(v) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, partnerId: v } : x))} /></TableCell>
                {sc === "Company" && <TableCell><Input inputMode="decimal" value={l.ownershipPct} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, ownershipPct: e.target.value } : x))} /></TableCell>}
                {method !== "Contribution" && <TableCell><Input inputMode="decimal" value={l.profit} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, profit: e.target.value } : x))} /></TableCell>}
                {method !== "Contribution" && !sameLoss && <TableCell><Input inputMode="decimal" value={l.loss} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, loss: e.target.value } : x))} /></TableCell>}
                {method === "Contribution" && basis === "AgreedCapital" && <TableCell><Input inputMode="decimal" value={l.agreedCapital} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, agreedCapital: e.target.value } : x))} /></TableCell>}
                {method !== "Contribution" && <TableCell className="text-right text-xs tabular-nums text-slate-600">{profitPct[i] ?? 0}% / {lossPct[i] ?? 0}%</TableCell>}
                <TableCell><Button variant="ghost" size="icon" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, { partnerId: null, ownershipPct: "", profit: "", loss: "", agreedCapital: "" }])}><Plus className="h-4 w-4 mr-1" />Add partner</Button>
          {method !== "Contribution" && (
            <label className="flex items-center gap-2 text-sm"><Switch checked={sameLoss} onCheckedChange={setSameLoss} />Losses shared the same way as profit</label>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Supporting document ref."><Input value={doc} onChange={(e) => setDoc(e.target.value)} /></Field>
          <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
        {problems.length > 0 && <ul className="text-xs text-amber-700 list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={save} disabled={saving || !name.trim() || !from || problems.length > 0 || (sc === "Project" && !prj)}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Save draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ============================================================ opening balance / adjustment

export function OpeningDialog({ open, onOpenChange, partners, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; partners: Partner[]; onSaved: () => void }) {
  const { toast } = useToast()
  const { projectsEnabled } = usePartnershipsEnabled()
  const [pid, setPid] = useState<number | null>(null)
  const [prj, setPrj] = useState<number | null>(null)
  const [cutoff, setCutoff] = useState("")
  const [capital, setCapital] = useState("")
  const [current, setCurrent] = useState("")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) { setPid(null); setPrj(null); setCutoff(""); setCapital(""); setCurrent(""); setNotes("") } }, [open])
  const save = async () => {
    setSaving(true)
    try {
      await saveOpening({ partnerId: pid!, projectId: prj, cutoffDate: cutoff, capital: Number(capital) || 0, current: Number(current) || 0, notes })
      toast({ title: "Opening balance entered", description: "No cash was posted. Owner Money on or before the cutoff can no longer be linked to this partner." })
      onSaved(); onOpenChange(false)
    } catch (e) { toast({ title: "Could not save", description: errText(e), variant: "destructive" }) } finally { setSaving(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Opening partner balance</DialogTitle>
          <DialogDescription>Verified figures from before VisibilityCore (e.g. your spreadsheet) at a cutoff date. It never creates a cash receipt.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Partner *"><PartnerSelect partners={partners} value={pid} onChange={setPid} /></Field>
          {projectsEnabled && <Field label="Project (blank = general)"><ProjectPicker value={prj} onChange={setPrj} includeClosed /></Field>}
          <Field label="Cutoff date *" hint="Everything up to and including this date is inside the balance."><Input type="date" value={cutoff} onChange={(e) => setCutoff(e.target.value)} /></Field>
          <Field label="Net capital at the cutoff"><NumberInput value={capital} onChange={(e) => setCapital(e.target.value)} /></Field>
          <Field label="Undistributed profit at the cutoff" hint="Negative if the partner had drawn ahead."><Input inputMode="decimal" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
          <Field label="Notes / source"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={save} disabled={saving || !pid || !cutoff || (!Number(capital) && !Number(current))}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AdjustmentDialog({ open, onOpenChange, partners, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; partners: Partner[]; onSaved: () => void }) {
  const { toast } = useToast()
  const access = usePartnerAccess()
  const { projectsEnabled } = usePartnershipsEnabled()
  const [kind, setKind] = useState<"Adjustment" | "Transfer">("Adjustment")
  const [account, setAccount] = useState<"Capital" | "Current">("Capital")
  const [pid, setPid] = useState<number | null>(null)
  const [to, setTo] = useState<number | null>(null)
  const [prj, setPrj] = useState<number | null>(null)
  const [amount, setAmount] = useState("")
  const [date, setDate] = useState(todayIso())
  const [reason, setReason] = useState("")
  const [approve, setApprove] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) { setKind("Adjustment"); setAccount("Capital"); setPid(null); setTo(null); setPrj(null); setAmount(""); setReason(""); setApprove(access.approveCapital) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setSaving(true)
    try {
      const r = await createAdjustment({ kind, account, partnerId: pid!, toPartnerId: kind === "Transfer" ? to : null, projectId: prj, amount: Number(amount), date, reason, approve })
      toast({ title: r.status === "Approved" ? "Adjustment posted" : "Adjustment saved as a draft", description: "No cash moved." })
      onSaved(); onOpenChange(false)
    } catch (e) { toast({ title: "Could not save", description: errText(e), variant: "destructive" }) } finally { setSaving(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Authorised adjustment</DialogTitle>
          <DialogDescription>A correction to a partner account, or a transfer of capital between partners made outside the company (no company cash moves).</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Kind">
            <Select value={kind} onValueChange={(v) => setKind(v as any)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="Adjustment">Adjustment (+ or −)</SelectItem><SelectItem value="Transfer">Transfer between partners</SelectItem></SelectContent>
            </Select>
          </Field>
          <Field label="Account">
            <Select value={account} onValueChange={(v) => setAccount(v as any)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="Capital">Capital</SelectItem><SelectItem value="Current">Profit (current) account</SelectItem></SelectContent>
            </Select>
          </Field>
          <Field label={kind === "Transfer" ? "From partner *" : "Partner *"}><PartnerSelect partners={partners} value={pid} onChange={setPid} /></Field>
          {kind === "Transfer" && <Field label="To partner *"><PartnerSelect partners={partners} value={to} onChange={setTo} /></Field>}
          {projectsEnabled && <Field label="Project (blank = general)"><ProjectPicker value={prj} onChange={setPrj} includeClosed /></Field>}
          <Field label={kind === "Transfer" ? "Amount *" : "Amount (negative reduces) *"}><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Reason *"><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <label className="flex items-center gap-2 text-sm"><Switch checked={approve} disabled={!access.approveCapital} onCheckedChange={setApprove} />Approve now</label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={save} disabled={saving || !pid || !Number(amount) || !reason.trim() || (kind === "Transfer" && !to)}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ============================================================ loans to partners

export function PartnerLoanDialog({ open, onOpenChange, partners, partnerId, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; partners: Partner[]; partnerId?: number | null; onSaved: () => void }) {
  const { toast } = useToast()
  const fmt = useFmt()
  const access = usePartnerAccess()
  const { projectsEnabled } = usePartnershipsEnabled()
  const accounts = useCashAccounts()
  const [f, setF] = useState({ partnerId: null as number | null, projectId: null as number | null, principal: "", interestRate: "", interestTerms: "", repaymentTerms: "", loanDate: todayIso(), dueDate: "", cashAccountId: "", reference: "", notes: "", approve: false })
  useEffect(() => { if (open) setF((x) => ({ ...x, partnerId: partnerId ?? null, principal: "", interestRate: "", interestTerms: "", repaymentTerms: "", reference: "", notes: "", approve: access.approveLoans, cashAccountId: x.cashAccountId || String(accounts[0]?.genericCashAccountId ?? "") })) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    try {
      const r = await createPartnerLoan({ ...f, partnerId: f.partnerId!, principal: Number(f.principal), interestRate: f.interestRate ? Number(f.interestRate) : null, cashAccountId: Number(f.cashAccountId), dueDate: f.dueDate || undefined })
      toast({ title: r.status === "Active" ? "Loan paid out" : "Loan saved as a draft", description: "Kept separate from the partner's capital and profit share." })
      onSaved(); onOpenChange(false)
    } catch (e) { toast({ title: "Could not save", description: errText(e), variant: "destructive" }) } finally { setSaving(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Lend money to a partner</DialogTitle>
          <DialogDescription>The company lends; the partner owes it back. Money a partner lends the company is recorded on Loans (Financing) with the partner as lender.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2"><Field label="Partner *"><PartnerSelect partners={partners} value={f.partnerId} onChange={(v) => setF({ ...f, partnerId: v })} /></Field></div>
          <Field label="Amount lent *"><NumberInput value={f.principal} onChange={(e) => setF({ ...f, principal: e.target.value })} /></Field>
          <Field label="Paid from *">
            <Select value={f.cashAccountId} onValueChange={(v) => setF({ ...f, cashAccountId: v })}>
              <SelectTrigger><SelectValue placeholder="Cash account" /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}{a.currentBalance != null ? ` · ${fmt(a.currentBalance)}` : ""}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Loan date"><Input type="date" value={f.loanDate} onChange={(e) => setF({ ...f, loanDate: e.target.value })} /></Field>
          <Field label="Due date"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
          <Field label="Interest rate % (information)"><Input inputMode="decimal" value={f.interestRate} onChange={(e) => setF({ ...f, interestRate: e.target.value })} /></Field>
          <Field label="Interest terms"><Input value={f.interestTerms} onChange={(e) => setF({ ...f, interestTerms: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Field label="Repayment schedule / terms"><Input value={f.repaymentTerms} onChange={(e) => setF({ ...f, repaymentTerms: e.target.value })} /></Field></div>
          {projectsEnabled && <div className="sm:col-span-2"><Field label="Project (optional)"><ProjectPicker value={f.projectId} onChange={(v) => setF({ ...f, projectId: v })} /></Field></div>}
          <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
          <Field label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><Switch checked={f.approve} disabled={!access.approveLoans} onCheckedChange={(v) => setF({ ...f, approve: v })} />Approve and pay out now</label>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={save} disabled={saving || !f.partnerId || !Number(f.principal) || !f.cashAccountId}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function RepayLoanDialog({ loan, onOpenChange, onSaved }: { loan: { loanId: number; loanNumber: string; outstanding: number; cashAccountId: number } | null; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const { toast } = useToast()
  const fmt = useFmt()
  const accounts = useCashAccounts()
  const [amount, setAmount] = useState("")
  const [acct, setAcct] = useState("")
  const [date, setDate] = useState(todayIso())
  const [reference, setReference] = useState("")
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (loan) { setAmount(String(loan.outstanding)); setAcct(String(loan.cashAccountId)); setReference("") } }, [loan])
  const save = async () => {
    if (!loan) return
    setSaving(true)
    try {
      await repayPartnerLoan(loan.loanId, { amount: Number(amount), cashAccountId: Number(acct), date, reference })
      toast({ title: "Repayment recorded" }); onSaved(); onOpenChange(false)
    } catch (e) { toast({ title: "Could not record", description: errText(e), variant: "destructive" }) } finally { setSaving(false) }
  }
  return (
    <Dialog open={!!loan} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Repayment of {loan?.loanNumber}</DialogTitle><DialogDescription>Outstanding: {fmt(loan?.outstanding ?? 0)}. Interest received is income — record it as a sale, not here.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <Field label="Amount repaid"><NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Received into">
            <Select value={acct} onValueChange={setAcct}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button><Button onClick={save} disabled={saving || !Number(amount)}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Reason prompt used by every reverse / cancel button. */
export function ReasonDialog({ state, onOpenChange }: {
  state: { title: string; description?: string; confirm: string; destructive?: boolean; run: (reason: string) => Promise<unknown> } | null
  onOpenChange: (o: boolean) => void
}) {
  const { toast } = useToast()
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (state) setReason("") }, [state])
  const go = async () => {
    if (!state) return
    setBusy(true)
    try { await state.run(reason.trim()); onOpenChange(false) }
    catch (e) { toast({ title: "Could not complete", description: errText(e), variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={!!state} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{state?.title}</DialogTitle>{state?.description && <DialogDescription>{state.description}</DialogDescription>}</DialogHeader>
        <Field label="Reason *"><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button variant={state?.destructive ? "destructive" : "default"} onClick={go} disabled={busy || !reason.trim()}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}{state?.confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
