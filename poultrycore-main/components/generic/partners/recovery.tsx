"use client"

// Partners & Capital: overdistribution & recovery (migrations 580-585).
//
// Every figure here comes from fngenericpartner_scopes: earned profit (P),
// net distributed (N = paid - repaid - offsets received + offsets given),
// undistributed U = P - N, overdistributed O = max(0, N - max(0, P)), economic
// loss L = max(0, -P). Nothing on this screen recalculates; a preview is the
// server's own validation, and posting runs exactly that preview again.
//
// Detection writes nothing. Recovery through later profit writes nothing.
// A repayment is real cash IN (not revenue, not capital). A request moves
// nothing; once AUTHORISED it holds back eligibility until settled by actual
// repayments or authorised offsets.

import { useEffect, useMemo, useState } from "react"
import {
  AlertTriangle, ArrowLeftRight, BadgeCheck, ClipboardCheck, FileWarning, HandCoins, Loader2, PieChart, RotateCcw, Undo2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { ProjectPicker } from "@/components/generic/projects/project-picker"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import {
  authorizeRecoveryRequest, cancelRecoveryRequest, confirmReview, createRecoveryRequest, getContributionSummary,
  getDistributionPolicy, getRecovery, getReview, listOffsets, listRecoveryRequests, listRepayments, newRequestKey,
  previewOffset, previewRepayment, recordOffset, recordRepayment, reopenReview, reverseOffset, reverseRepayment,
  setDistributionPolicy, setProjectReserve, setRecoveryRequestStatus,
  type ContributionSummary, type DistributionBasis, type OffsetPreview, type Partner, type PolicyHistory, type Recovery,
  type RecoveryOffset, type RecoveryRequest, type RecoveryRow, type Repayment, type RepaymentKind, type RepaymentPreview,
  type ReserveMode, type ReviewPreview, getScopeSummary, type ScopeSummary,
} from "@/lib/api/generic-partners"
import {
  ExportButtons, Hint, Kpi, PartnerScopeFilter, PartnerSelect, StatusBadge, todayIso, useCashAccounts, usePartnerAccess,
  usePartnershipsEnabled, yearStartIso,
} from "./shared"

const errText = (e: any) => e?.message ?? String(e)
const opt = (v: string) => ({ value: v, label: v })

// Reason lists ("Other" opens free text). Kept here, beside the actions that use them.
const REPAYMENT_REVERSAL_REASONS = [opt("Duplicate entry"), opt("Wrong amount"), opt("Wrong partner"), opt("Wrong distribution"),
  opt("Payment bounced or was not received"), opt("Posted by mistake"), opt("Other")]
const OFFSET_REVERSAL_REASONS = [opt("Wrong contract"), opt("Wrong amount"), opt("Not authorised"), opt("Posted by mistake"), opt("Other")]
const REQUEST_CANCEL_REASONS = [opt("Recovered through later profit"), opt("Partners agreed to waive it"), opt("Raised by mistake"),
  opt("Wrong amount or partner"), opt("Other")]
const REQUEST_RESOLVE_REASONS = [opt("Settled outside the system by agreement"), opt("Partners agreed to write it off"),
  opt("Replaced by a new request"), opt("Other")]
const REVIEW_REOPEN_REASONS = [opt("Late supplier invoice"), opt("Late sale or adjustment"), opt("Error found in the result"),
  opt("Partners asked for a re-review"), opt("Other")]

/** Why a scope's eligible profit is held back (fngenericpartner_scopes.restriction). */
export const RESTRICTION_TEXT: Record<string, string> = {
  overdistributed: "Overdistributed: more was paid than is earned here",
  loss: "This scope is at a loss for the partner",
  obligation: "An authorised repayment is outstanding",
  completion: "Completion-only: paid after the financial review",
  reserve: "Held back by the reserve policy",
  committed: "Already committed to an approved distribution",
  consolidated: "Limited by the partner's company-wide position",
  "consolidated-company": "Limited by the company-wide capacity (shared by all partners)",
  "formal-drift": "Approved profit is more than the current P&L supports",
}

const STATUS_TONE: Record<string, string> = {
  "No Overdistribution": "bg-slate-100 text-slate-700",
  Overdistributed: "bg-rose-100 text-rose-800",
  "Repayment Pending": "bg-amber-100 text-amber-800",
  "Partially Repaid": "bg-sky-100 text-sky-800",
  Repaid: "bg-emerald-100 text-emerald-800",
  "Formal Recovery Outstanding": "bg-purple-100 text-purple-800",
  Requested: "bg-amber-100 text-amber-800", Acknowledged: "bg-sky-100 text-sky-800", Disputed: "bg-rose-100 text-rose-800",
  "Authorized for Formal Recovery": "bg-purple-100 text-purple-800", Resolved: "bg-slate-100 text-slate-700",
  Cancelled: "bg-slate-100 text-slate-600", Draft: "bg-amber-50 text-amber-800",
}
function RecoveryBadge({ status }: { status: string }) {
  return <Badge className={cn("font-normal hover:bg-inherit whitespace-nowrap", STATUS_TONE[status] ?? "bg-slate-100 text-slate-700")}>{status}</Badge>
}

const scopeParam = (projectId: number | null) => (projectId == null ? "general" : String(projectId))

// =====================================================================
// Panel: who is overdistributed where, and what can still be paid
// =====================================================================

export function RecoveryPanel({ scope, partners, partnerId, onChanged, title = "Distribution position by scope" }: {
  scope: string
  partners: Partner[]
  partnerId?: number
  onChanged?: () => void
  title?: string
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [data, setData] = useState<Recovery | null>(null)
  const [loading, setLoading] = useState(true)
  const [repay, setRepay] = useState<{ partnerId: number; projectId: number | null; requestId?: number } | null>(null)
  const [request, setRequest] = useState<{ partnerId: number; projectId: number | null; amount: number } | null>(null)
  const [offset, setOffset] = useState<{ partnerId: number; destProjectId: number | null } | null>(null)
  const [onlyIssues, setOnlyIssues] = useState(false)
  const load = () => {
    setLoading(true)
    getRecovery({ project: scope, partnerId }).then(setData)
      .catch((e) => toast({ title: "Could not load the distribution position", description: errText(e), variant: "destructive" }))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [scope, partnerId]) // eslint-disable-line react-hooks/exhaustive-deps
  const changed = () => { load(); onChanged?.() }
  if (!access.viewBalances) return null
  if (!data) return loading ? <div className="p-4 text-sm text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div> : null
  const t = data.totals
  const rows = data.rows.filter((r) => !onlyIssues || r.overdistributed > 0 || r.obligation > 0 || r.reserveShortfall > 0 || r.economicLoss > 0)
  const basisText = data.policy.basis === "CONSOLIDATED"
    ? `Consolidated: each scope's eligibility is also capped by the partner's position across all scopes and by the company-wide capacity${data.companyCapacity != null ? ` (${fmt(data.companyCapacity)} left, shared by all partners)` : ""}.`
    : "Independent: each scope (General and each project) is judged on its own — a loss on one contract does not stop profit earned on another."
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex flex-wrap items-center gap-2">
          <FileWarning className="h-4 w-4 text-rose-600" />{title}
          <Hint text="Earned profit less what was distributed, per partner and per scope. Overdistributed = paid beyond positive earnings; it is recovered by later profit, by a repayment, or (if authorised) by an offset. Nothing here posts anything." />
          <span className="ml-auto flex items-center gap-2 text-xs font-normal text-slate-500">
            <Switch checked={onlyIssues} onCheckedChange={setOnlyIssues} id="rc-issues" /><label htmlFor="rc-issues">Only scopes needing attention</label>
          </span>
        </CardTitle>
        <p className="text-xs text-slate-500">{basisText}{data.policy.reserveMode !== "NONE" && ` Company reserve: ${data.policy.reserveMode === "PERCENT" ? `${data.policy.reservePct}% of earned profit` : "completion-only"} (a project or agreement may set its own).`}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          <Kpi label="Overdistributed" value={fmt(t.overdistributed)} tone={t.overdistributed > 0 ? "bad" : "muted"}
            sub={t.overdistributedPartners > 0 ? `${t.overdistributedPartners} partner(s)` : "none"}
            hint="Paid beyond positive earnings. Recovered by later profit, a repayment or an authorised offset." />
          <Kpi label="Economic loss share" value={fmt(t.economicLoss)} tone={t.economicLoss > 0 ? "warn" : "muted"}
            hint="Partners' share of losses. A loss is not an overdistribution unless profit was paid out beyond earnings." />
          <Kpi label="Reserve shortfall" value={fmt(t.reserveShortfall)} tone={t.reserveShortfall > 0 ? "warn" : "muted"}
            hint="Undistributed profit is below the required reserve. Nothing has to be repaid; new distributions wait." />
          <Kpi label="Authorised obligations" value={fmt(t.obligation)} tone={t.obligation > 0 ? "warn" : "muted"}
            sub={t.requested > 0 ? `${fmt(t.requested)} requested, not authorised` : undefined}
            hint="Authorised repayment requests still outstanding. They hold back eligibility until repaid or offset." />
          <Kpi label="Eligible now" value={fmt(data.eligible)} tone="good" hint="What can be distributed now, after losses, reserves, obligations and commitments." />
        </div>

        {data.alerts.length > 0 && (
          <div className="space-y-1">
            {data.alerts.slice(0, 8).map((a, i) => (
              <div key={i} className={cn("rounded border p-2 text-xs flex gap-2",
                a.severity === "warning" ? "border-amber-300 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900")}>
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />{a.message}
              </div>
            ))}
            {data.alerts.length > 8 && <div className="text-xs text-slate-500">…and {data.alerts.length - 8} more.</div>}
          </div>
        )}

        <div className="rounded border bg-white overflow-x-auto">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Partner</TableHead><TableHead>Scope</TableHead>
              <TableHead className="text-right">Earned</TableHead><TableHead className="text-right">Net distributed</TableHead>
              <TableHead className="text-right">Undistributed</TableHead><TableHead className="text-right">Overdistributed</TableHead>
              <TableHead className="text-right">Reserve</TableHead><TableHead className="text-right">Eligible</TableHead>
              <TableHead>Status</TableHead><TableHead />
            </TableRow></TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={10} className="text-center text-slate-500 py-6">Nothing to show for this filter.</TableCell></TableRow>}
              {rows.map((r) => <RecoveryTableRow key={`${r.partnerId}-${r.projectId}`} r={r}
                onRepay={() => setRepay({ partnerId: r.partnerId, projectId: r.projectId })}
                onRequest={() => setRequest({ partnerId: r.partnerId, projectId: r.projectId, amount: r.overdistributed })}
                onOffset={data.policy.allowOffsets ? () => setOffset({ partnerId: r.partnerId, destProjectId: r.projectId }) : undefined} />)}
            </TableBody>
          </Table>
        </div>
      </CardContent>
      <RepaymentDialog open={!!repay} onOpenChange={(o) => !o && setRepay(null)} partners={partners} initial={repay} onSaved={changed} />
      <RequestDialog open={!!request} onOpenChange={(o) => !o && setRequest(null)} partners={partners} initial={request} onSaved={changed} />
      <OffsetDialog open={!!offset} onOpenChange={(o) => !o && setOffset(null)} partners={partners} initial={offset} onSaved={changed} />
    </Card>
  )
}

function RecoveryTableRow({ r, onRepay, onRequest, onOffset }: { r: RecoveryRow; onRepay: () => void; onRequest: () => void; onOffset?: () => void }) {
  const fmt = useFmt()
  const access = usePartnerAccess()
  const canAct = r.overdistributed > 0 || r.obligation > 0
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap">{r.partnerName}<div className="text-[11px] text-slate-500">{r.partnerCode}</div></TableCell>
      <TableCell className="text-xs">{r.scopeLabel}{r.reviewed && <span className="ml-1 text-emerald-700">· reviewed</span>}</TableCell>
      <TableCell className={cn("text-right tabular-nums", r.earned < 0 && "text-rose-700")}>{fmt(r.earned)}</TableCell>
      <TableCell className="text-right tabular-nums">
        {fmt(r.netDistributed)}
        {(r.repaid > 0 || r.offsetIn > 0) && <div className="text-[11px] text-slate-500">paid {fmt(r.grossDistributed)}{r.repaid > 0 ? ` · repaid ${fmt(r.repaid)}` : ""}{r.offsetIn > 0 ? ` · offset ${fmt(r.offsetIn)}` : ""}</div>}
      </TableCell>
      <TableCell className={cn("text-right tabular-nums", r.undistributed < 0 && "text-rose-700")}>{fmt(r.undistributed)}</TableCell>
      <TableCell className={cn("text-right tabular-nums", r.overdistributed > 0 && "font-semibold text-rose-700")}>
        {fmt(r.overdistributed)}
        {r.economicLoss > 0 && <div className="text-[11px] font-normal text-amber-700">+ loss share {fmt(r.economicLoss)} = deficit {fmt(r.deficit)}</div>}
      </TableCell>
      <TableCell className="text-right tabular-nums text-xs">
        {r.reserveRequired > 0 ? fmt(r.reserveRequired) : "—"}
        {r.reserveShortfall > 0 && <div className="text-[11px] text-amber-700">short {fmt(r.reserveShortfall)}</div>}
        {r.reserveMode !== "NONE" && <div className="text-[11px] text-slate-500">{r.reserveMode === "PERCENT" ? `${r.reservePct}%` : "completion"} · {r.reserveSource.toLowerCase()}</div>}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {fmt(r.eligible)}
        {r.restriction && <div className="text-[11px] text-amber-700 max-w-44 ml-auto">{RESTRICTION_TEXT[r.restriction] ?? r.restriction}</div>}
      </TableCell>
      <TableCell><RecoveryBadge status={r.status} />{r.obligation > 0 && <div className="text-[11px] text-purple-700">owes {fmt(r.obligation)}</div>}</TableCell>
      <TableCell className="whitespace-nowrap text-right">
        {canAct && access.approveDistributions && <Button size="sm" variant="outline" onClick={onRepay}><HandCoins className="h-3.5 w-3.5 mr-1" />Repay</Button>}
        {r.overdistributed > 0 && access.prepareDistributions && <Button size="sm" variant="ghost" onClick={onRequest}>Request</Button>}
        {canAct && onOffset && access.approveDistributions && <Button size="sm" variant="ghost" onClick={onOffset}><ArrowLeftRight className="h-3.5 w-3.5" /></Button>}
      </TableCell>
    </TableRow>
  )
}

// =====================================================================
// Record Profit Distribution Repayment
// =====================================================================

export function RepaymentDialog({ open, onOpenChange, partners, initial, onSaved }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  partners: Partner[]
  initial?: { partnerId: number; projectId: number | null; requestId?: number } | null
  onSaved: () => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const accounts = useCashAccounts()
  const [partnerId, setPartnerId] = useState<number | null>(null)
  const [projectId, setProjectId] = useState<number | null | "all">("all")
  const [requestId, setRequestId] = useState<number | null>(null)
  const [requests, setRequests] = useState<RecoveryRequest[]>([])
  const [kind, setKind] = useState<RepaymentKind>("Overdistribution")
  const [amount, setAmount] = useState("")
  const [manual, setManual] = useState(false)
  const [lines, setLines] = useState<Record<number, string>>({})
  const [acct, setAcct] = useState("")
  const [date, setDate] = useState(todayIso())
  const [method, setMethod] = useState("BankTransfer")
  const [reference, setReference] = useState("")
  const [reason, setReason] = useState("")
  const [notes, setNotes] = useState("")
  const [preview, setPreview] = useState<RepaymentPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState(newRequestKey())

  useEffect(() => {
    if (!open) return
    setPartnerId(initial?.partnerId ?? null); setProjectId(initial ? initial.projectId : "all"); setRequestId(initial?.requestId ?? null)
    setKind("Overdistribution"); setAmount(""); setManual(false); setLines({}); setReference(""); setReason(""); setNotes("")
    setDate(todayIso()); setPreview(null); setKey(newRequestKey())
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open && !acct && accounts[0]) setAcct(String(accounts[0].genericCashAccountId)) }, [open, accounts, acct])
  useEffect(() => {
    if (!open || !partnerId) { setRequests([]); return }
    listRecoveryRequests({ partnerId }).then((r) => setRequests(r.filter((x) => ["Requested", "Acknowledged", "Disputed", "Authorized"].includes(x.status) && x.outstanding > 0)))
      .catch(() => setRequests([]))
  }, [open, partnerId])

  const body = useMemo(() => {
    if (!partnerId) return null
    const manualLines = Object.entries(lines).map(([id, a]) => ({ distributionEntryId: Number(id), amount: Number(a) || 0 })).filter((l) => l.amount > 0)
    return {
      partnerId, kind, recoveryRequestId: requestId, cashAccountId: acct ? Number(acct) : null,
      ...(requestId ? {} : projectId === "all" ? {} : { projectId, scope: projectId == null ? "general" : "project" }),
      ...(manual ? { lines: manualLines } : amount ? { amount: Number(amount) } : {}),
      date, paymentMethod: method, reference: reference || undefined, reason: reason || undefined, notes: notes || undefined,
    }
  }, [partnerId, kind, requestId, acct, projectId, manual, lines, amount, date, method, reference, reason, notes])

  // the server's own validation, refreshed as the form changes
  useEffect(() => {
    if (!open || !body) { setPreview(null); return }
    const h = setTimeout(() => { previewRepayment(body as any).then(setPreview).catch(() => setPreview(null)) }, 300)
    return () => clearTimeout(h)
  }, [open, body])

  const save = async () => {
    if (!body) return
    setBusy(true)
    try {
      await recordRepayment({ ...(body as any), lines: preview?.lines.map((l) => ({ distributionEntryId: l.distributionEntryId, amount: l.amount })), requestKey: key })
      toast({ title: "Repayment recorded", description: `${fmt(preview?.total ?? 0)} received. It reduces what was distributed; it is not revenue or capital.` })
      onOpenChange(false); onSaved()
    } catch (e) { toast({ title: "Could not record the repayment", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }

  const ok = !!preview?.ok && (preview?.total ?? 0) > 0 && !!acct
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-4xl")}>
        <DialogHeader>
          <FormDialogTitle icon={HandCoins} color="emerald">Record profit distribution repayment</FormDialogTitle>
          <DialogDescription>Money a partner returns for profit already paid to them. It reduces their net distributions in the scope it came from — it is not revenue, not new capital and not a loan.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-emerald-100 bg-emerald-50/40 p-3">
            <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Partner</Label><PartnerSelect partners={partners} value={partnerId} onChange={(v) => { setPartnerId(v); setRequestId(null); setLines({}) }} includeExited /></div>
            <div className="space-y-1">
              <Label className="text-xs">This repays</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as RepaymentKind)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Overdistribution">An overdistribution</SelectItem>
                  <SelectItem value="Voluntary">A valid distribution (voluntary return)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {requests.length > 0 && (
              <div className="space-y-1 sm:col-span-3">
                <Label className="text-xs">Against a repayment request (optional)</Label>
                <Select value={requestId ? String(requestId) : "none"} onValueChange={(v) => setRequestId(v === "none" ? null : Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not linked to a request</SelectItem>
                    {requests.map((q) => <SelectItem key={q.requestId} value={String(q.requestId)}>{q.number} · {q.scopeLabel} · {fmt(q.outstanding)} outstanding · {q.displayStatus}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            {!requestId && (
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Scope the distributions came from</Label>
                <div className="flex gap-2 items-center">
                  <Select value={projectId === "all" ? "all" : "one"} onValueChange={(v) => setProjectId(v === "all" ? "all" : null)}>
                    <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="all">Any scope</SelectItem><SelectItem value="one">One scope</SelectItem></SelectContent>
                  </Select>
                  {projectId !== "all" && <ProjectPicker value={projectId} onChange={setProjectId} includeClosed />}
                </div>
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs">Amount received</Label>
              <Input inputMode="decimal" value={manual ? String(preview?.total ?? "") : amount} disabled={manual} onChange={(e) => setAmount(e.target.value)}
                placeholder={preview ? `Suggested ${fmt(preview.suggested)}` : ""} />
              {preview && !manual && preview.suggested > 0 && !amount && (
                <button type="button" className="text-[11px] text-emerald-700 underline" onClick={() => setAmount(String(preview.suggested))}>Use {fmt(preview.suggested)}</button>
              )}
            </div>
          </div>

          {preview && preview.distributions.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium">Distributions it repays
                <span className="ml-auto flex items-center gap-2 text-xs font-normal text-slate-500"><Switch checked={manual} onCheckedChange={(v) => { setManual(v); if (v) setLines(Object.fromEntries(preview.lines.map((l) => [l.distributionEntryId, String(l.amount)]))) }} id="rp-manual" /><label htmlFor="rp-manual">Choose amounts per distribution</label></span>
              </div>
              <div className="rounded border overflow-x-auto">
                <Table>
                  <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Distribution</TableHead><TableHead>Scope</TableHead><TableHead className="text-right">Paid</TableHead><TableHead className="text-right">Already repaid</TableHead><TableHead className="text-right">Remaining</TableHead><TableHead className="w-36 text-right">Repay now</TableHead></TableRow></TableHeader>
                  <TableBody>{preview.distributions.filter((d) => d.remaining > 0 || preview.lines.some((l) => l.distributionEntryId === d.distributionEntryId)).map((d) => {
                    const line = preview.lines.find((l) => l.distributionEntryId === d.distributionEntryId)
                    return (
                      <TableRow key={d.distributionEntryId}>
                        <TableCell className="whitespace-nowrap">{d.date}</TableCell>
                        <TableCell className="text-xs">{d.distributionNumber ?? d.reference}{d.movement === "Drawing" ? " · drawing" : ""}{d.classification ? ` · ${d.classification}` : ""}</TableCell>
                        <TableCell className="text-xs">{d.scopes.map((s) => s.label).join(", ")}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(d.amount)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(d.repaid)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(d.remaining)}</TableCell>
                        <TableCell className="text-right">
                          {manual
                            ? <Input inputMode="decimal" className="h-8 text-right" value={lines[d.distributionEntryId] ?? ""} onChange={(e) => setLines((x) => ({ ...x, [d.distributionEntryId]: e.target.value }))} />
                            : <span className="tabular-nums">{line ? fmt(line.amount) : "—"}</span>}
                        </TableCell>
                      </TableRow>
                    )
                  })}</TableBody>
                </Table>
              </div>
              {!manual && <p className="text-[11px] text-slate-500">Allocated automatically: distributions in overdistributed scopes first, oldest first.</p>}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="space-y-1"><Label className="text-xs">Received into</Label>
              <Select value={acct} onValueChange={setAcct}>
                <SelectTrigger><SelectValue placeholder="Cash account" /></SelectTrigger>
                <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label className="text-xs">Date received</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div className="space-y-1"><Label className="text-xs">Method</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{["Cash", "BankTransfer", "MoMo", "Cheque", "Other"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label className="text-xs">Reference</Label><Input value={reference} onChange={(e) => setReference(e.target.value)} /></div>
            <div className="space-y-1 sm:col-span-4"><Label className="text-xs">{kind === "Voluntary" ? "Reason (required for a voluntary return)" : "Reason / notes (optional)"}</Label>
              <Textarea rows={2} value={kind === "Voluntary" ? reason : notes} onChange={(e) => (kind === "Voluntary" ? setReason(e.target.value) : setNotes(e.target.value))} />
            </div>
          </div>

          {preview && <RepaymentImpact p={preview} />}
        </div>
        <FormDialogFooter onCancel={() => onOpenChange(false)}>
          <Button className={FORM_DIALOG_PRIMARY.emerald} disabled={!ok || busy} onClick={save}>
            {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Record repayment{preview?.total ? ` · ${fmt(preview.total)}` : ""}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RepaymentImpact({ p }: { p: RepaymentPreview }) {
  const fmt = useFmt()
  return (
    <div className="space-y-2">
      {p.errors.map((e, i) => <div key={i} className="rounded border border-rose-300 bg-rose-50 p-2 text-xs text-rose-900">{e}</div>)}
      {p.warnings.map((e, i) => <div key={i} className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">{e}</div>)}
      {p.scopes.length > 0 && (
        <div className="rounded border overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Impact by scope</TableHead><TableHead className="text-right">Repaid here</TableHead><TableHead className="text-right">Net distributed</TableHead><TableHead className="text-right">Undistributed</TableHead><TableHead className="text-right">Overdistributed</TableHead><TableHead className="text-right">Eligible after</TableHead></TableRow></TableHeader>
            <TableBody>{p.scopes.map((s) => (
              <TableRow key={String(s.projectId)}>
                <TableCell className="text-xs">{s.label}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(s.amount)}</TableCell>
                <TableCell className="text-right tabular-nums text-xs">{fmt(s.netBefore)} → <b>{fmt(s.netAfter)}</b></TableCell>
                <TableCell className="text-right tabular-nums text-xs">{fmt(s.undistributedBefore)} → <b>{fmt(s.undistributedAfter)}</b></TableCell>
                <TableCell className="text-right tabular-nums text-xs">{fmt(s.overdistributedBefore)} → <b className={s.overdistributedAfter > 0 ? "text-rose-700" : "text-emerald-700"}>{fmt(s.overdistributedAfter)}</b></TableCell>
                <TableCell className="text-right tabular-nums">{fmt(s.eligibleAfter)}</TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        </div>
      )}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
        <div className="rounded border bg-white p-2">Cash in<div className="text-sm font-semibold tabular-nums text-emerald-700">+{fmt(p.cashIncrease)}</div>{p.cashAccount && <div className="text-slate-500">{p.cashAccount.name}: {fmt(p.cashAccount.balance)} → {fmt(p.cashAccount.balanceAfter)}</div>}</div>
        <div className="rounded border bg-white p-2">Profit &amp; Loss<div className="text-sm font-semibold">No change</div><div className="text-slate-500">A repayment is not revenue.</div></div>
        <div className="rounded border bg-white p-2">Capital<div className="text-sm font-semibold">No change</div><div className="text-slate-500">Not a capital contribution.</div></div>
        {p.request
          ? <div className="rounded border bg-white p-2">Request {p.request.number}<div className="text-sm font-semibold tabular-nums">{fmt(p.request.outstandingBefore)} → {fmt(p.request.outstandingAfter)}</div><div className="text-slate-500">outstanding</div></div>
          : <div className="rounded border bg-white p-2">Overdistributed (chosen scope)<div className="text-sm font-semibold tabular-nums">{fmt(p.overdistributed)}</div><div className="text-slate-500">recoverable {fmt(p.recoverable)}</div></div>}
      </div>
    </div>
  )
}

// =====================================================================
// Request Repayment (a tracked obligation once authorised)
// =====================================================================

export function RequestDialog({ open, onOpenChange, partners, initial, onSaved }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  partners: Partner[]
  initial?: { partnerId: number; projectId: number | null; amount: number } | null
  onSaved: () => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [partnerId, setPartnerId] = useState<number | null>(null)
  const [projectId, setProjectId] = useState<number | null>(null)
  const [amount, setAmount] = useState("")
  const [due, setDue] = useState("")
  const [reason, setReason] = useState("")
  const [authRef, setAuthRef] = useState("")
  const [notes, setNotes] = useState("")
  const [over, setOver] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState(newRequestKey())
  useEffect(() => {
    if (!open) return
    setPartnerId(initial?.partnerId ?? null); setProjectId(initial?.projectId ?? null)
    setAmount(initial?.amount ? String(initial.amount) : ""); setDue(""); setReason(""); setAuthRef(""); setNotes(""); setKey(newRequestKey())
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !partnerId) { setOver(null); return }
    getRecovery({ project: scopeParam(projectId), partnerId }).then((r) => setOver(r.rows.find((x) => (x.projectId ?? null) === projectId)?.overdistributed ?? 0)).catch(() => setOver(null))
  }, [open, partnerId, projectId])
  const save = async (status: "Draft" | "Requested") => {
    if (!partnerId) return
    setBusy(true)
    try {
      await createRecoveryRequest({ partnerId, projectId, amount: Number(amount), reason, dueDate: due || null, authorizationRef: authRef || undefined, notes: notes || undefined, status, requestKey: key })
      toast({ title: status === "Draft" ? "Request saved as a draft" : "Repayment requested", description: "A request moves no money and changes no balance until money is actually repaid." })
      onOpenChange(false); onSaved()
    } catch (e) { toast({ title: "Could not save the request", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  const amt = Number(amount) || 0
  const needsAuth = over != null && amt > over + 0.004
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={FileWarning} color="amber">Request repayment</FormDialogTitle>
          <DialogDescription>Ask a partner to return overdistributed profit. This records the request only: no cash, no revenue, no receivable. If the partners authorise it as an obligation, it holds back that partner's eligible profit in the scope until it is repaid.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1"><Label className="text-xs">Partner</Label><PartnerSelect partners={partners} value={partnerId} onChange={setPartnerId} includeExited /></div>
          <div className="space-y-1"><Label className="text-xs">Scope</Label><ProjectPicker value={projectId} onChange={setProjectId} includeClosed /></div>
          <div className="space-y-1"><Label className="text-xs">Amount requested</Label><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            {over != null && <div className="text-[11px] text-slate-500">Currently overdistributed here: {fmt(over)}</div>}</div>
          <div className="space-y-1"><Label className="text-xs">Due date (optional)</Label><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></div>
          <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Reason</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Contract costs were revised after the payout" /></div>
          <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Agreement clause / partner decision {needsAuth ? "(required: the amount is above the overdistribution)" : "(optional)"}</Label><Input value={authRef} onChange={(e) => setAuthRef(e.target.value)} /></div>
          <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Notes</Label><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        </div>
        <FormDialogFooter onCancel={() => onOpenChange(false)}>
          <Button variant="outline" disabled={busy || !partnerId || amt <= 0 || !reason.trim()} onClick={() => save("Draft")}>Save draft</Button>
          <Button className={FORM_DIALOG_PRIMARY.amber} disabled={busy || !partnerId || amt <= 0 || !reason.trim() || (needsAuth && !authRef.trim())} onClick={() => save("Requested")}>
            {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Send request
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// =====================================================================
// Cross-scope offset (optional; policy must allow it)
// =====================================================================

export function OffsetDialog({ open, onOpenChange, partners, initial, onSaved }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  partners: Partner[]
  initial?: { partnerId: number; destProjectId: number | null; requestId?: number } | null
  onSaved: () => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [partnerId, setPartnerId] = useState<number | null>(null)
  const [src, setSrc] = useState<number | null>(null)
  const [dst, setDst] = useState<number | null>(null)
  const [amount, setAmount] = useState("")
  const [reason, setReason] = useState("")
  const [authRef, setAuthRef] = useState("")
  const [p, setP] = useState<OffsetPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState(newRequestKey())
  useEffect(() => {
    if (!open) return
    setPartnerId(initial?.partnerId ?? null); setDst(initial?.destProjectId ?? null); setSrc(null)
    setAmount(""); setReason(""); setAuthRef(""); setP(null); setKey(newRequestKey())
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const body = partnerId ? { partnerId, sourceProjectId: src, destProjectId: dst, amount: Number(amount) || 0, reason, authorizationRef: authRef || undefined, recoveryRequestId: initial?.requestId ?? null } : null
  useEffect(() => {
    if (!open || !body) { setP(null); return }
    const h = setTimeout(() => previewOffset(body).then(setP).catch(() => setP(null)), 300)
    return () => clearTimeout(h)
  }, [open, partnerId, src, dst, amount, reason, authRef]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (!body) return
    setBusy(true)
    try {
      await recordOffset({ ...body, requestKey: key })
      toast({ title: "Offset recorded", description: "No cash moved and no P&L changed: earnings in one scope now cover the deficit in the other." })
      onOpenChange(false); onSaved()
    } catch (e) { toast({ title: "Could not record the offset", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ArrowLeftRight} color="purple">Offset between scopes</FormDialogTitle>
          <DialogDescription>Use a partner's eligible earnings in one scope to recover their overdistribution in another. Only when the distribution policy allows offsets and the partners have authorised it. No cash moves; neither scope's P&amp;L changes.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Partner</Label><PartnerSelect partners={partners} value={partnerId} onChange={setPartnerId} includeExited /></div>
          <div className="space-y-1"><Label className="text-xs">Earnings come from</Label><ProjectPicker value={src} onChange={setSrc} includeClosed />
            {p && <div className="text-[11px] text-slate-500">Eligible there: {fmt(p.source.eligible)} → {fmt(p.source.eligibleAfter)}</div>}</div>
          <div className="space-y-1"><Label className="text-xs">Deficit recovered in</Label><ProjectPicker value={dst} onChange={setDst} includeClosed />
            {p && <div className="text-[11px] text-slate-500">To recover: {fmt(p.destination.toRecover)} → {fmt(p.destination.remainingAfter)}</div>}</div>
          <div className="space-y-1"><Label className="text-xs">Amount</Label><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
          <div className="space-y-1"><Label className="text-xs">Authorised by (decision / clause)</Label><Input value={authRef} onChange={(e) => setAuthRef(e.target.value)} /></div>
          <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Reason</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        </div>
        {p && p.errors.length > 0 && amount && <div className="space-y-1">{p.errors.map((e, i) => <div key={i} className="rounded border border-rose-300 bg-rose-50 p-2 text-xs text-rose-900">{e}</div>)}</div>}
        <FormDialogFooter onCancel={() => onOpenChange(false)}>
          <Button className={FORM_DIALOG_PRIMARY.purple} disabled={busy || !p?.ok} onClick={save}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Record offset</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// =====================================================================
// Distributions tab: repayments, requests, offsets
// =====================================================================

type Prompt = { title: string; description?: string; confirm: string; destructive?: boolean; options?: readonly { value: string; label: string }[]; run: (v: string) => Promise<unknown> } | null

export function RecoveryActivity({ scope, partners, onChanged }: { scope: string; partners: Partner[]; onChanged: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [repayments, setRepayments] = useState<Repayment[]>([])
  const [requests, setRequests] = useState<RecoveryRequest[]>([])
  const [offsets, setOffsets] = useState<RecoveryOffset[]>([])
  const [prompt, setPrompt] = useState<Prompt>(null)
  const [authorize, setAuthorize] = useState<RecoveryRequest | null>(null)
  const [repayFor, setRepayFor] = useState<{ partnerId: number; projectId: number | null; requestId?: number } | null>(null)
  const [newRepay, setNewRepay] = useState(false)
  const [newRequest, setNewRequest] = useState(false)
  const load = () => {
    listRepayments({ project: scope }).then(setRepayments).catch(() => setRepayments([]))
    listRecoveryRequests({ project: scope }).then(setRequests).catch(() => setRequests([]))
    listOffsets().then(setOffsets).catch(() => setOffsets([]))
  }
  useEffect(() => { load() }, [scope]) // eslint-disable-line react-hooks/exhaustive-deps
  const done = () => { load(); onChanged() }
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast({ title: ok }); done() } catch (e) { toast({ title: "Could not complete", description: errText(e), variant: "destructive" }); throw e }
  }
  const open = requests.filter((q) => !["Cancelled", "Resolved"].includes(q.status))
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 justify-end">
        {access.prepareDistributions && <Button variant="outline" onClick={() => setNewRequest(true)}><FileWarning className="h-4 w-4 mr-1" />Request repayment</Button>}
        {access.approveDistributions && <Button onClick={() => setNewRepay(true)}><HandCoins className="h-4 w-4 mr-1" />Record repayment</Button>}
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Repayment requests {open.length > 0 && <span className="text-xs font-normal text-slate-500">· {open.length} open</span>}</CardTitle></CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Partner</TableHead><TableHead>Scope</TableHead><TableHead className="text-right">Requested</TableHead><TableHead className="text-right">Recovered</TableHead><TableHead className="text-right">Outstanding</TableHead><TableHead>Due</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {requests.length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-slate-500 py-4">No repayment requests.</TableCell></TableRow>}
              {requests.map((q) => (
                <TableRow key={q.requestId}>
                  <TableCell>{q.number}</TableCell><TableCell>{q.partnerName}</TableCell><TableCell className="text-xs">{q.scopeLabel}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(q.amount)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(q.recovered)}</TableCell>
                  <TableCell className="text-right tabular-nums font-medium">{fmt(q.outstanding)}</TableCell>
                  <TableCell className={cn("whitespace-nowrap", q.overdue && "text-rose-700 font-medium")}>{q.dueDate ?? "—"}{q.overdue && " · overdue"}</TableCell>
                  <TableCell><RecoveryBadge status={q.displayStatus} />{q.authorizationRef && <div className="text-[11px] text-slate-500">{q.authorizationRef}</div>}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {q.status === "Draft" && access.prepareDistributions && <Button size="sm" variant="ghost" onClick={() => run(() => setRecoveryRequestStatus(q.requestId, "Requested"), "Request sent")}>Send</Button>}
                    {["Requested", "Disputed"].includes(q.status) && access.prepareDistributions && <Button size="sm" variant="ghost" onClick={() => run(() => setRecoveryRequestStatus(q.requestId, "Acknowledged"), "Marked acknowledged")}>Acknowledged</Button>}
                    {["Requested", "Acknowledged"].includes(q.status) && access.prepareDistributions && <Button size="sm" variant="ghost" onClick={() => setPrompt({ title: `Partner disputes ${q.number}`, confirm: "Mark disputed", run: (v) => run(() => setRecoveryRequestStatus(q.requestId, "Disputed", v), "Marked disputed") })}>Disputed</Button>}
                    {["Requested", "Acknowledged", "Disputed"].includes(q.status) && access.approveDistributions && <Button size="sm" variant="outline" onClick={() => setAuthorize(q)}><BadgeCheck className="h-3.5 w-3.5 mr-1" />Authorise</Button>}
                    {["Requested", "Acknowledged", "Disputed", "Authorized"].includes(q.status) && q.outstanding > 0 && access.approveDistributions && <Button size="sm" variant="ghost" onClick={() => setRepayFor({ partnerId: q.partnerId, projectId: q.projectId, requestId: q.requestId })}>Repay</Button>}
                    {["Requested", "Acknowledged", "Disputed", "Authorized"].includes(q.status) && access.approveDistributions && <Button size="sm" variant="ghost" onClick={() => setPrompt({ title: `Resolve ${q.number}`, description: "Close it by an authorised alternative. It stops restricting eligibility. Nothing is posted.", confirm: "Resolve", options: REQUEST_RESOLVE_REASONS, run: (v) => run(() => authorizeRecoveryRequest(q.requestId, { status: "Resolved", reason: v }), "Request resolved") })}>Resolve</Button>}
                    {!["Cancelled", "Resolved"].includes(q.status) && access.voidDistributions && <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => setPrompt({ title: `Cancel ${q.number}`, confirm: "Cancel request", destructive: true, options: REQUEST_CANCEL_REASONS, run: (v) => run(() => cancelRecoveryRequest(q.requestId, v), "Request cancelled") })}>Cancel</Button>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Profit distribution repayments</CardTitle></CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Partner</TableHead><TableHead>Repays</TableHead><TableHead>Scope</TableHead><TableHead>Kind</TableHead><TableHead>Account</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {repayments.length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-slate-500 py-4">No repayments recorded.</TableCell></TableRow>}
              {repayments.map((r) => (
                <TableRow key={r.entryId} className={r.status === "Reversed" ? "opacity-60" : ""}>
                  <TableCell className="whitespace-nowrap">{r.date}</TableCell><TableCell>{r.partnerName}</TableCell>
                  <TableCell className="text-xs">{r.lines.map((l) => `${l.reference} (${fmt(l.amount)})`).join(", ")}{r.requestNumber && <div className="text-slate-500">request {r.requestNumber}</div>}</TableCell>
                  <TableCell className="text-xs">{(r.scopes ?? []).map((s) => s.label).join(", ")}</TableCell>
                  <TableCell className="text-xs">{r.kind === "Voluntary" ? "Voluntary return" : "Overdistribution"}</TableCell>
                  <TableCell className="text-xs">{r.cashAccount ?? "—"}{r.reference ? ` · ${r.reference}` : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(r.amount)}</TableCell>
                  <TableCell><StatusBadge status={r.status} />{r.reversalReason && <div className="text-[11px] text-slate-500">{r.reversalReason}</div>}</TableCell>
                  <TableCell className="text-right">
                    {r.status === "Posted" && access.voidDistributions && (
                      r.reversalBlock
                        ? <Hint text={r.reversalBlock} />
                        : <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => setPrompt({ title: "Reverse repayment", description: `${fmt(r.amount)} goes back out of ${r.cashAccount ?? "the account"} and the distributions it repaid are owed again. The record stays in history.`, confirm: "Reverse", destructive: true, options: REPAYMENT_REVERSAL_REASONS, run: (v) => run(() => reverseRepayment(r.entryId, v), "Repayment reversed") })}><Undo2 className="h-3.5 w-3.5 mr-1" />Reverse</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {offsets.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Offsets between scopes</CardTitle></CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Date</TableHead><TableHead>Partner</TableHead><TableHead>From</TableHead><TableHead>Recovers</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>{offsets.map((o) => (
                <TableRow key={o.offsetId} className={o.status === "Reversed" ? "opacity-60" : ""}>
                  <TableCell>{o.number}</TableCell><TableCell>{o.date}</TableCell><TableCell>{o.partnerName}</TableCell>
                  <TableCell className="text-xs">{o.sourceLabel}</TableCell><TableCell className="text-xs">{o.destLabel}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(o.amount)}</TableCell>
                  <TableCell><StatusBadge status={o.status} /></TableCell>
                  <TableCell className="text-right">{o.status === "Approved" && access.voidDistributions && <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => setPrompt({ title: `Reverse ${o.number}`, confirm: "Reverse", destructive: true, options: OFFSET_REVERSAL_REASONS, run: (v) => run(() => reverseOffset(o.offsetId, v), "Offset reversed") })}><Undo2 className="h-3.5 w-3.5" /></Button>}</TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <PromptDialog open={!!prompt} onOpenChange={(o) => !o && setPrompt(null)} title={prompt?.title ?? ""} description={prompt?.description}
        label="Reason" confirmLabel={prompt?.confirm} confirmVariant={prompt?.destructive ? "destructive" : "default"} options={prompt?.options}
        onSubmit={async (v) => { await prompt?.run(v); setPrompt(null) }} />
      <AuthorizeDialog request={authorize} onOpenChange={(o) => !o && setAuthorize(null)} onDone={done} />
      <RepaymentDialog open={newRepay || !!repayFor} onOpenChange={(o) => { if (!o) { setNewRepay(false); setRepayFor(null) } }} partners={partners} initial={repayFor} onSaved={done} />
      <RequestDialog open={newRequest} onOpenChange={setNewRequest} partners={partners} onSaved={done} />
    </div>
  )
}

function AuthorizeDialog({ request: q, onOpenChange, onDone }: { request: RecoveryRequest | null; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [ref, setRef] = useState("")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => { setRef(q?.authorizationRef ?? ""); setReason("") }, [q])
  if (!q) return null
  const save = async () => {
    setBusy(true)
    try {
      await authorizeRecoveryRequest(q.requestId, { status: "Authorized", reason, authorizationRef: ref })
      toast({ title: `${q.number} authorised`, description: "It now holds back the partner's eligible profit in this scope until it is repaid." })
      onOpenChange(false); onDone()
    } catch (e) { toast({ title: "Could not authorise", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  return (
    <Dialog open={!!q} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-xl")}>
        <DialogHeader>
          <FormDialogTitle icon={BadgeCheck} color="purple">Authorise formal recovery — {q.number}</FormDialogTitle>
          <DialogDescription>{q.partnerName} · {q.scopeLabel} · {fmt(q.outstanding)} outstanding. Authorising records a tracked obligation: it holds back eligibility until actual repayments or authorised offsets settle it. It posts nothing — no receivable, no revenue, no capital change — and later profit does not cancel it.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label className="text-xs">Agreement clause or partner decision</Label><Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. Partnership agreement §9.2 / meeting of 7 Dec" /></div>
          <div className="space-y-1"><Label className="text-xs">Reason</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        </div>
        <FormDialogFooter onCancel={() => onOpenChange(false)}>
          <Button className={FORM_DIALOG_PRIMARY.purple} disabled={busy || !ref.trim() || !reason.trim()} onClick={save}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Authorise</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// =====================================================================
// Financial review (Final distributions, Completion-only policy)
// =====================================================================

export function ReviewDialog({ projectId, open, onOpenChange, onChanged }: { projectId: number | null; open: boolean; onOpenChange: (o: boolean) => void; onChanged?: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [r, setR] = useState<ReviewPreview | null>(null)
  const [notes, setNotes] = useState("")
  const [ack, setAck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reopen, setReopen] = useState(false)
  const load = () => getReview(projectId).then(setR).catch((e) => toast({ title: "Could not load the review", description: errText(e), variant: "destructive" }))
  useEffect(() => { if (open) { setR(null); setNotes(""); setAck(false); load() } }, [open, projectId]) // eslint-disable-line react-hooks/exhaustive-deps
  const openItems = r?.checklist.filter((c) => !c.ok) ?? []
  const confirm = async () => {
    setBusy(true)
    try { await confirmReview(projectId, { notes, acknowledgeOpen: ack }); toast({ title: "Financial review completed", description: "Final distributions and completion-only profit can now be paid from this scope." }); load(); onChanged?.() }
    catch (e) { toast({ title: "Could not complete the review", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-3xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ClipboardCheck} color="blue">Financial review — {r?.scopeLabel ?? "…"}</FormDialogTitle>
          <DialogDescription>Settle this scope's result before a Final distribution (and before completion-only profit is released). If the result changes afterwards you will be alerted; reopen the review to reconcile.</DialogDescription>
        </DialogHeader>
        {!r ? <div className="p-6 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div> : (
          <div className="min-w-0 space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              <Kpi label="Net result" value={fmt(r.netResult)} tone={r.netResult < 0 ? "bad" : "good"} />
              <Kpi label="Status" value={r.reviewId ? "Reviewed" : "Not reviewed"} tone={r.reviewId ? "good" : "warn"} />
              {r.projectStatus && <Kpi label="Project" value={r.projectStatus} />}
            </div>
            <div className="rounded border">
              {r.checklist.map((c) => (
                <div key={c.key} className="flex items-center gap-2 border-b last:border-b-0 px-3 py-2 text-sm">
                  {c.ok ? <BadgeCheck className="h-4 w-4 text-emerald-600" /> : <AlertTriangle className="h-4 w-4 text-amber-600" />}
                  {c.label}<span className={cn("ml-auto tabular-nums text-xs", !c.ok && "font-semibold text-amber-700")}>{c.count}</span>
                </div>
              ))}
            </div>
            <Table>
              <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead className="text-right">Earned</TableHead><TableHead className="text-right">Net distributed</TableHead><TableHead className="text-right">Undistributed</TableHead><TableHead className="text-right">Overdistributed</TableHead><TableHead className="text-right">Eligible after review</TableHead></TableRow></TableHeader>
              <TableBody>{r.partners.map((p) => (
                <TableRow key={p.partnerId}>
                  <TableCell>{p.partnerName}</TableCell><TableCell className="text-right tabular-nums">{fmt(p.earned)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(p.netDistributed)}</TableCell><TableCell className="text-right tabular-nums">{fmt(p.undistributed)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", p.overdistributed > 0 && "text-rose-700")}>{fmt(p.overdistributed)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(p.eligibleAfterReview)}</TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
            {!r.reviewId && (
              <>
                <div className="space-y-1"><Label className="text-xs">Review notes</Label><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
                {openItems.length > 0 && <label className="flex items-center gap-2 text-xs text-amber-900"><Switch checked={ack} onCheckedChange={setAck} />Review with {openItems.length} open item(s) — I have checked they do not change this result</label>}
              </>
            )}
            {r.history.length > 0 && (
              <div className="text-xs text-slate-600 space-y-1">
                {r.history.map((h) => <div key={h.reviewId}>{h.date} · {h.status} · result {fmt(h.netResult)} · {h.reviewedBy ?? ""}{h.reopenReason ? ` · reopened: ${h.reopenReason}` : ""}</div>)}
              </div>
            )}
          </div>
        )}
        <FormDialogFooter onCancel={() => onOpenChange(false)} cancelLabel="Close">
          {r?.reviewId && access.projects && <Button variant="outline" onClick={() => setReopen(true)}><RotateCcw className="h-4 w-4 mr-1" />Reopen review</Button>}
          {r && !r.reviewId && access.projects && <Button className={FORM_DIALOG_PRIMARY.blue} disabled={busy || (openItems.length > 0 && !ack)} onClick={confirm}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Complete review</Button>}
        </FormDialogFooter>
        <PromptDialog open={reopen} onOpenChange={setReopen} title="Reopen the financial review" label="Reason" confirmLabel="Reopen"
          description="Final distributions and completion-only profit wait until the scope is reviewed again." options={REVIEW_REOPEN_REASONS}
          onSubmit={async (v) => { try { await reopenReview(projectId, v); toast({ title: "Review reopened" }); setReopen(false); load(); onChanged?.() } catch (e) { toast({ title: "Could not reopen", description: errText(e), variant: "destructive" }) } }} />
      </DialogContent>
    </Dialog>
  )
}

// =====================================================================
// Partner Contribution Summary
// =====================================================================

export function ContributionSummaryDialog({ open, onOpenChange, partners, scope: initialScope }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  partners: Partner[]
  scope: string
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [from, setFrom] = useState(yearStartIso())
  const [to, setTo] = useState(todayIso())
  const [partnerId, setPartnerId] = useState<number | null>(null)
  const [scope, setScope] = useState(initialScope)
  const [opening, setOpening] = useState(true)
  const [allTime, setAllTime] = useState(false)
  const [data, setData] = useState<ContributionSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [view, setView] = useState("partners")
  useEffect(() => { if (open) setScope(initialScope) }, [open, initialScope])
  const f = { from: allTime ? undefined : from, to: allTime ? undefined : to, partnerId: partnerId ?? undefined, project: scope, includeOpening: opening }
  useEffect(() => {
    if (!open) return
    setLoading(true)
    getContributionSummary(f).then(setData).catch((e) => toast({ title: "Could not load the summary", description: errText(e), variant: "destructive" })).finally(() => setLoading(false))
  }, [open, from, to, partnerId, scope, opening, allTime]) // eslint-disable-line react-hooks/exhaustive-deps

  const t = data?.totals
  const period = allTime ? "All time" : `${from} – ${to}`
  const filters = [`Period: ${period}`, `Scope: ${data?.filters.scopeLabel ?? ""}`, partnerId ? `Partner: ${partners.find((p) => p.partnerId === partnerId)?.name}` : "All partners", opening ? "Opening capital included" : "Opening capital excluded"]
  const summaryCards = t ? [
    { label: "Cash contributed", value: fmt(t.cashContributions), accent: "green" as const },
    { label: "Reversed", value: fmt(t.reversed), accent: "rose" as const },
    { label: "Opening capital (non-cash)", value: fmt(t.openingCapital) },
    { label: "Net contributed", value: fmt(t.netContributed), accent: "indigo" as const },
  ] : []
  const pdf = view === "entries"
    ? { title: "Partner contributions — entries", filename: "partner-contribution-entries", farmName: data?.companyName ?? undefined, subtitle: filters.join(" · "), summaryCards,
        columns: [{ header: "Date", key: "date" }, { header: "Partner", key: "partnerName" }, { header: "Type", key: "kind" }, { header: "Reference", key: "reference" },
                  { header: "Method", key: "paymentMethod" }, { header: "Scopes", key: "scopesText" }, { header: "Amount", key: "amountText", align: "right" as const }],
        rows: (data?.rows ?? []).map((r) => ({ ...r, kind: r.kind === "Cash" ? "Contribution" : r.kind === "Reversal" ? "Reversal" : "Opening capital", reference: r.reference ?? "", paymentMethod: r.paymentMethod ?? "",
          scopesText: r.scopes.map((s) => `${s.label} ${fmt(s.amount)}`).join("; "), amountText: fmt(r.amount) })) }
    : view === "scopes"
      ? { title: "Partner contributions by scope", filename: "partner-contributions-by-scope", farmName: data?.companyName ?? undefined, subtitle: filters.join(" · "), summaryCards,
          columns: [{ header: "Scope", key: "label" }, { header: "Net contributed", key: "amountText", align: "right" as const }],
          rows: (data?.byScope ?? []).map((s) => ({ label: s.label, amountText: fmt(s.amount) })) }
      : view === "months"
        ? { title: "Partner contributions by month", filename: "partner-contributions-by-month", farmName: data?.companyName ?? undefined, subtitle: filters.join(" · "), summaryCards,
            columns: [{ header: "Month", key: "month" }, { header: "Cash", key: "c", align: "right" as const }, { header: "Reversed", key: "r", align: "right" as const }, { header: "Opening", key: "o", align: "right" as const }, { header: "Net", key: "n", align: "right" as const }],
            rows: (data?.byMonth ?? []).map((m) => ({ month: m.month, c: fmt(m.cash), r: fmt(m.reversed), o: fmt(m.opening), n: fmt(m.net) })) }
        : { title: "Partner contribution summary", filename: "partner-contribution-summary", farmName: data?.companyName ?? undefined, subtitle: filters.join(" · "), summaryCards,
            columns: [{ header: "Partner", key: "partnerName" }, { header: "Cash contributed", key: "c", align: "right" as const }, { header: "Reversed", key: "r", align: "right" as const },
                      { header: "Opening capital", key: "o", align: "right" as const }, { header: "Net contributed", key: "n", align: "right" as const }, { header: "Share", key: "s", align: "right" as const }, { header: "Entries", key: "entries", align: "right" as const }],
            rows: (data?.byPartner ?? []).map((p) => ({ partnerName: p.partnerName, c: fmt(p.cashContributions), r: fmt(p.reversed), o: fmt(p.openingCapital), n: fmt(p.netContributed), s: p.sharePct != null ? `${p.sharePct}%` : "—", entries: p.entries })) }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-5xl")}>
        <DialogHeader>
          <FormDialogTitle icon={PieChart} color="emerald">Partner contribution summary</FormDialogTitle>
          <DialogDescription>Capital each partner has put into the business. Cash contributions are counted when recorded and reversals when reversed, so a past period never changes. Repayments of distributions, loan repayments and profit shares are not contributions.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded border bg-slate-50 p-2">
            <PartnerScopeFilter value={scope} onChange={setScope} />
            <div className="w-56"><PartnerSelect partners={partners} value={partnerId} onChange={setPartnerId} allowAll="All partners" includeExited /></div>
            <label className="flex items-center gap-1 text-xs"><Switch checked={allTime} onCheckedChange={setAllTime} />All time</label>
            {!allTime && <><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></>}
            <label className="flex items-center gap-1 text-xs"><Switch checked={opening} onCheckedChange={setOpening} />Include opening capital</label>
            {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
            <div className="ml-auto"><ExportButtons pdf={pdf as any} canExport={access.exportReports} disabled={!data} check={() => getContributionSummary(f, true)} /></div>
          </div>
          {t && (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              <Kpi label="Cash contributed" value={fmt(t.cashContributions)} tone="good" sub={`${t.entries} entr${t.entries === 1 ? "y" : "ies"}`} />
              <Kpi label="Reversed" value={fmt(t.reversed)} tone={t.reversed > 0 ? "bad" : "muted"} />
              <Kpi label="Opening capital" value={fmt(t.openingCapital)} tone="muted" hint="Verified capital at an opening-balance cutoff. Non-cash: no money moved in this system." />
              <Kpi label="Net contributed" value={fmt(t.netContributed)} />
              <Kpi label="Partners" value={String(t.partners)} />
            </div>
          )}
          <Tabs value={view} onValueChange={setView}>
            <TabsList><TabsTrigger value="partners">By partner</TabsTrigger><TabsTrigger value="scopes">By scope</TabsTrigger><TabsTrigger value="months">By month</TabsTrigger><TabsTrigger value="entries">Entries</TabsTrigger></TabsList>
            <TabsContent value="partners">
              <Table>
                <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead className="text-right">Cash contributed</TableHead><TableHead className="text-right">Reversed</TableHead><TableHead className="text-right">Opening</TableHead><TableHead className="text-right">Net contributed</TableHead><TableHead className="text-right">Share</TableHead><TableHead className="text-right">Entries</TableHead><TableHead>First – last</TableHead></TableRow></TableHeader>
                <TableBody>
                  {(data?.byPartner ?? []).map((p) => (
                    <TableRow key={p.partnerId} className="cursor-pointer hover:bg-slate-50" onClick={() => { setPartnerId(p.partnerId); setView("entries") }}>
                      <TableCell>{p.partnerName}<div className="text-[11px] text-slate-500">{p.partnerCode}{p.status !== "Active" ? ` · ${p.status}` : ""}</div></TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(p.cashContributions)}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.reversed ? fmt(p.reversed) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.openingCapital ? fmt(p.openingCapital) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium">{fmt(p.netContributed)}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.sharePct != null ? `${p.sharePct}%` : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.entries}</TableCell>
                      <TableCell className="text-xs whitespace-nowrap">{p.firstDate ? `${p.firstDate} – ${p.lastDate}` : "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                {t && <TableFooter><TableRow><TableCell>Total</TableCell><TableCell className="text-right tabular-nums">{fmt(t.cashContributions)}</TableCell><TableCell className="text-right tabular-nums">{fmt(t.reversed)}</TableCell><TableCell className="text-right tabular-nums">{fmt(t.openingCapital)}</TableCell><TableCell className="text-right tabular-nums">{fmt(t.netContributed)}</TableCell><TableCell /><TableCell className="text-right tabular-nums">{t.entries}</TableCell><TableCell /></TableRow></TableFooter>}
              </Table>
              <p className="text-[11px] text-slate-500 mt-1">Click a partner to see their entries.</p>
            </TabsContent>
            <TabsContent value="scopes">
              <Table>
                <TableHeader><TableRow><TableHead>Scope</TableHead><TableHead className="text-right">Net contributed</TableHead></TableRow></TableHeader>
                <TableBody>{(data?.byScope ?? []).map((s) => <TableRow key={String(s.projectId)}><TableCell>{s.label}</TableCell><TableCell className="text-right tabular-nums">{fmt(s.amount)}</TableCell></TableRow>)}</TableBody>
              </Table>
              <p className="text-[11px] text-slate-500 mt-1">A contribution split across projects is counted once, with each project getting its own part.</p>
            </TabsContent>
            <TabsContent value="months">
              <Table>
                <TableHeader><TableRow><TableHead>Month</TableHead><TableHead className="text-right">Cash</TableHead><TableHead className="text-right">Reversed</TableHead><TableHead className="text-right">Opening</TableHead><TableHead className="text-right">Net</TableHead></TableRow></TableHeader>
                <TableBody>{(data?.byMonth ?? []).map((m) => <TableRow key={m.month}><TableCell>{m.month}</TableCell><TableCell className="text-right tabular-nums">{fmt(m.cash)}</TableCell><TableCell className="text-right tabular-nums">{fmt(m.reversed)}</TableCell><TableCell className="text-right tabular-nums">{fmt(m.opening)}</TableCell><TableCell className="text-right tabular-nums font-medium">{fmt(m.net)}</TableCell></TableRow>)}</TableBody>
              </Table>
            </TabsContent>
            <TabsContent value="entries">
              <Table>
                <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Partner</TableHead><TableHead>Type</TableHead><TableHead>Reference</TableHead><TableHead>Method / account</TableHead><TableHead>Scopes</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                <TableBody>
                  {(data?.rows ?? []).length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-slate-500 py-4">No contributions for these filters.</TableCell></TableRow>}
                  {(data?.rows ?? []).map((r) => (
                    <TableRow key={`${r.kind}-${r.entryId}`}>
                      <TableCell className="whitespace-nowrap">{r.date}</TableCell><TableCell>{r.partnerName}</TableCell>
                      <TableCell className="text-xs">{r.kind === "Cash" ? "Contribution" : r.kind === "Reversal" ? <span className="text-rose-700">Reversal{r.reversalReason ? ` — ${r.reversalReason}` : ""}</span> : "Opening capital (non-cash)"}{r.kind === "Cash" && r.status === "Reversed" && <div className="text-[11px] text-slate-500">reversed {r.reversedOn}</div>}</TableCell>
                      <TableCell className="text-xs">{r.reference ?? "—"}</TableCell>
                      <TableCell className="text-xs">{[r.paymentMethod, r.cashAccount].filter(Boolean).join(" · ") || "—"}</TableCell>
                      <TableCell className="text-xs">{r.scopes.map((s) => `${s.label}${r.scopes.length > 1 ? ` ${fmt(s.amount)}` : ""}`).join(", ")}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", r.amount < 0 && "text-rose-700")}>{fmt(r.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TabsContent>
          </Tabs>
        </div>
        <FormDialogFooter onCancel={() => onOpenChange(false)} cancelLabel="Close" />
      </DialogContent>
    </Dialog>
  )
}

// =====================================================================
// Setup: distribution policy, reserves, offsets
// =====================================================================

export function DistributionPolicyCard() {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const { projectsEnabled } = usePartnershipsEnabled()
  const [h, setH] = useState<PolicyHistory | null>(null)
  const [basis, setBasis] = useState<DistributionBasis>("INDEPENDENT")
  const [mode, setMode] = useState<ReserveMode>("NONE")
  const [pct, setPct] = useState("")
  const [offsets, setOffsets] = useState(false)
  const [from, setFrom] = useState(todayIso())
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [reserveFor, setReserveFor] = useState<PolicyHistory["projects"][number] | null>(null)
  const [review, setReview] = useState<{ projectId: number | null } | null>(null)
  // 586: both bases' eligibility, so a switch is previewed before it is saved
  const [preview, setPreview] = useState<ScopeSummary | null>(null)
  useEffect(() => { getScopeSummary().then(setPreview).catch(() => setPreview(null)) }, [])
  const load = () => getDistributionPolicy().then((x) => {
    setH(x); setBasis(x.current.basis); setMode(x.current.reserveMode); setPct(x.current.reservePct ? String(x.current.reservePct) : ""); setOffsets(x.current.allowOffsets)
  }).catch(() => setH(null))
  useEffect(() => { load() }, [])
  if (!h) return null
  const c = h.current
  const dirty = basis !== c.basis || mode !== c.reserveMode || (mode === "PERCENT" && Number(pct) !== Number(c.reservePct)) || offsets !== c.allowOffsets
  const save = async () => {
    setBusy(true)
    try {
      const x = await setDistributionPolicy({ basis, reserveMode: mode, reservePct: mode === "PERCENT" ? Number(pct) : 0, allowOffsets: offsets, effectiveFrom: from, reason })
      setH(x); setReason(""); getScopeSummary().then(setPreview).catch(() => {}); toast({ title: "Distribution policy saved", description: "Past distributions stay as they are; only future eligibility changes." })
    } catch (e) { toast({ title: "Could not save the policy", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2"><HandCoins className="h-4 w-4 text-emerald-600" />Distribution policy</CardTitle>
        <p className="text-xs text-slate-500">How eligible profit is judged before anything is paid out. {c.isDefault ? "Not chosen yet — the default (Independent, no reserve, no offsets) applies." : `In force since ${c.effectiveFrom}${c.setBy ? `, set by ${c.setBy}` : ""}.`}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[["INDEPENDENT", "Independent (recommended)", "Each project and General activities stand alone. A partner may receive profit from a profitable contract even when another contract, or the company as a whole, is at a loss."],
            ["CONSOLIDATED", "Consolidated", "Each scope is checked on its own AND the company as a whole must have distributable profit. One company-wide capacity is shared by all partners: when it is used up, no partner can receive more, whatever their own scopes show."]].map(([v, l, d]) => (
            <button key={v} type="button" disabled={!access.settings} onClick={() => setBasis(v as DistributionBasis)}
              className={cn("rounded-lg border p-3 text-left transition-colors", basis === v ? "border-emerald-500 bg-emerald-50 ring-1 ring-emerald-500" : "hover:bg-slate-50")}>
              <div className="text-sm font-medium">{l}</div><div className="text-xs text-slate-600 mt-1">{d}</div>
            </button>
          ))}
        </div>
        <p className="text-[11px] text-slate-500">The distribution basis decides who may be paid; it is separate from the profit sharing method (Automatic or Formal), which decides how profit is recognised. Any combination works.</p>
        {preview && basis !== c.basis && (
          <div className="rounded border border-sky-200 bg-sky-50 p-2 text-xs text-sky-900">
            Preview: eligible to distribute today is {fmt(preview.company.eligibleIndependent)} under Independent and {fmt(preview.company.eligibleConsolidated)} under Consolidated
            (company net P&amp;L {fmt(preview.company.netPnl)}). Switching to {basis === "CONSOLIDATED" ? "Consolidated" : "Independent"} changes it by {fmt((basis === "CONSOLIDATED" ? preview.company.eligibleConsolidated : preview.company.eligibleIndependent) - preview.company.eligible)}.
            Past distributions are never reversed.
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Company reserve</Label>
            <Select value={mode} onValueChange={(v) => setMode(v as ReserveMode)} disabled={!access.settings}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="NONE">No reserve</SelectItem>
                <SelectItem value="PERCENT">Keep a percentage of earned profit</SelectItem>
                <SelectItem value="COMPLETION">Completion-only (projects pay after review)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {mode === "PERCENT" && <div className="space-y-1"><Label className="text-xs">Reserve %</Label><Input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} disabled={!access.settings} /></div>}
          <label className="flex items-center gap-2 text-sm self-end pb-2"><Switch checked={offsets} onCheckedChange={setOffsets} disabled={!access.settings} />Allow offsets between scopes</label>
        </div>
        <p className="text-[11px] text-slate-500">One reserve rule applies per scope, never added together: an agreement's own reserve wins, then the project's, then this company policy. A reserve shortfall is not an overdistribution — nothing has to be repaid.</p>
        {access.settings && dirty && (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 rounded border border-amber-200 bg-amber-50 p-3">
            <div className="space-y-1"><Label className="text-xs">Effective from</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
            <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Reason for the change</Label><Input value={reason} onChange={(e) => setReason(e.target.value)} /></div>
            <Button className="self-end" disabled={busy || !reason.trim() || (mode === "PERCENT" && !(Number(pct) > 0))} onClick={save}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Save policy</Button>
          </div>
        )}
        {projectsEnabled && h.projects.length > 0 && (
          <div className="rounded border overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Project</TableHead><TableHead>Status</TableHead><TableHead>Reserve in force</TableHead><TableHead>Set by</TableHead><TableHead>Review</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>{h.projects.map((p) => (
                <TableRow key={p.projectId}>
                  <TableCell className="text-xs">{p.label}</TableCell><TableCell><StatusBadge status={p.status} /></TableCell>
                  <TableCell className="text-xs">{p.effectiveMode === "NONE" ? "None" : p.effectiveMode === "PERCENT" ? `${p.effectivePct}%` : "Completion-only"}</TableCell>
                  <TableCell className="text-xs">{p.source}</TableCell>
                  <TableCell className="text-xs">{p.reviewId ? <span className="text-emerald-700">Reviewed</span> : "—"}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {access.projects && <Button size="sm" variant="ghost" onClick={() => setReserveFor(p)}>Reserve</Button>}
                    <Button size="sm" variant="ghost" onClick={() => setReview({ projectId: p.projectId })}><ClipboardCheck className="h-3.5 w-3.5 mr-1" />Review</Button>
                  </TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          </div>
        )}
        <div className="flex justify-end"><Button size="sm" variant="outline" onClick={() => setReview({ projectId: null })}><ClipboardCheck className="h-3.5 w-3.5 mr-1" />Review General activities</Button></div>
        {h.history.length > 0 && (
          <details className="text-xs text-slate-600">
            <summary className="cursor-pointer">Policy history ({h.history.length})</summary>
            <div className="mt-1 space-y-1">{h.history.map((x) => <div key={x.policyId}>{x.effectiveFrom} · {x.basis.toLowerCase()} · reserve {x.reserveMode === "PERCENT" ? `${x.reservePct}%` : x.reserveMode.toLowerCase()} · offsets {x.allowOffsets ? "on" : "off"} · {x.reason} · {x.setBy}</div>)}</div>
          </details>
        )}
      </CardContent>
      <ProjectReserveDialog project={reserveFor} onOpenChange={(o) => !o && setReserveFor(null)} onSaved={load} />
      <ReviewDialog open={!!review} projectId={review?.projectId ?? null} onOpenChange={(o) => !o && setReview(null)} onChanged={load} />
    </Card>
  )
}

function ProjectReserveDialog({ project: p, onOpenChange, onSaved }: { project: PolicyHistory["projects"][number] | null; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const { toast } = useToast()
  const [mode, setMode] = useState<ReserveMode | "INHERIT">("INHERIT")
  const [pct, setPct] = useState("")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (p) { setMode(p.projectReserveMode ?? "INHERIT"); setPct(p.projectReservePct ? String(p.projectReservePct) : ""); setReason("") } }, [p])
  if (!p) return null
  const save = async () => {
    setBusy(true)
    try { await setProjectReserve(p.projectId, { reserveMode: mode, reservePct: mode === "PERCENT" ? Number(pct) : null, reason }); toast({ title: "Project reserve saved" }); onOpenChange(false); onSaved() }
    catch (e) { toast({ title: "Could not save", description: errText(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  return (
    <Dialog open={!!p} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
        <DialogHeader>
          <FormDialogTitle icon={ClipboardCheck} color="slate">Reserve — {p.label}</FormDialogTitle>
          <DialogDescription>{p.source === "Agreement" ? "This project's agreement sets its own reserve, which takes precedence over anything chosen here." : "Overrides the company reserve for this project only."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Select value={mode} onValueChange={(v) => setMode(v as ReserveMode | "INHERIT")}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="INHERIT">Use the company policy</SelectItem>
              <SelectItem value="NONE">No reserve</SelectItem>
              <SelectItem value="PERCENT">Keep a percentage</SelectItem>
              <SelectItem value="COMPLETION">Completion-only</SelectItem>
            </SelectContent>
          </Select>
          {mode === "PERCENT" && <Input inputMode="decimal" placeholder="%" value={pct} onChange={(e) => setPct(e.target.value)} />}
          <div className="space-y-1"><Label className="text-xs">Reason</Label><Input value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        </div>
        <FormDialogFooter onCancel={() => onOpenChange(false)}>
          <Button className={FORM_DIALOG_PRIMARY.slate} disabled={busy || !reason.trim() || (mode === "PERCENT" && !(Number(pct) > 0))} onClick={save}>Save</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
