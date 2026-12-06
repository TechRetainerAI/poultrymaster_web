"use client"

// Partners & Capital — Partners register, Profit Sharing agreements, Project
// participation, Statements and History.

import { useEffect, useMemo, useState } from "react"
import { ProfitSharingTab } from "./profit-sharing"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { useAuthStore } from "@/lib/store/auth-store"
import { getProjectOptions, type ProjectOption } from "@/lib/api/generic-projects"
import {
  approveAgreement, cancelAgreement, getForecast, listPartners, getPartnerHistory, getProjectPartnership, getStatement, listAgreements,
  saveProjectPartnership,
  type Agreement, type Forecast, type HistoryRow, type Partner, type ProjectPartnership, type Statement,
} from "@/lib/api/generic-partners"
import { BALANCE_NOT_CASH, KIND_LABELS } from "@/lib/generic/partner-math"
import { AgreementDialog, PartnerDialog, PartnerStatusDialog, ReasonDialog } from "./dialogs"
import { ExportButtons, Hint, ImpactDialog, Kpi, PartnerSelect, PartnerScopeFilter, StatusBadge, usePartnerAccess, usePartnershipsEnabled, yearStartIso, todayIso } from "./shared"

const errText = (e: any) => e?.message ?? String(e)
type ReasonState = Parameters<typeof ReasonDialog>[0]["state"]
const pct = (v?: number | null) => (v == null ? "—" : `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 })}%`)

// ============================================================ partners register

export function PartnersTab({ partners, onChanged, openRegister, onRegisterOpened }: {
  partners: Partner[]; onChanged: () => void
  /** Phase 5: open "Register partner" straight away (sidebar shortcut) */
  openRegister?: boolean; onRegisterOpened?: () => void
}) {
  const fmt = useFmt()
  const access = usePartnerAccess()
  const [edit, setEdit] = useState<Partner | null | undefined>(undefined)
  useEffect(() => {
    if (openRegister && access.managePartners) { setEdit(null); onRegisterOpened?.() }
  }, [openRegister, access.managePartners]) // eslint-disable-line react-hooks/exhaustive-deps
  const [status, setStatus] = useState<Partner | null>(null)
  const [show, setShow] = useState("current")
  const rows = partners.filter((p) => show === "all" || (show === "current" ? p.status === "Active" || p.status === "Inactive" : p.status === "Retired" || p.status === "Exited"))
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <Select value={show} onValueChange={setShow}>
          <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="current">Active & inactive</SelectItem><SelectItem value="left">Retired & exited</SelectItem><SelectItem value="all">All partners</SelectItem></SelectContent>
        </Select>
        {access.managePartners && <Button onClick={() => setEdit(null)}><Plus className="h-4 w-4 mr-1" />Register partner</Button>}
      </div>
      <div className="rounded border bg-white overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead><TableHead>Partner</TableHead><TableHead>Type</TableHead><TableHead>Role</TableHead><TableHead>Joined</TableHead>
              <TableHead className="text-right">Ownership</TableHead><TableHead className="text-right">Profit / loss share</TableHead>
              <TableHead className="text-right text-emerald-700 bg-emerald-50">Account Balance</TableHead><TableHead>Status</TableHead><TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={10} className="text-center text-slate-500 py-6">No partners here.</TableCell></TableRow>}
            {rows.map((p) => (
              <TableRow key={p.partnerId}>
                <TableCell className="text-xs">{p.partnerCode}</TableCell>
                <TableCell><Link className="hover:underline font-medium" href={`/generic-partners/${p.partnerId}`}>{p.name}</Link>{p.projectOnly && <span className="ml-1 text-[11px] text-slate-500">project-only</span>}</TableCell>
                <TableCell>{p.kind}</TableCell><TableCell>{p.role ?? "—"}</TableCell><TableCell>{p.joinedDate?.slice(0, 10) ?? "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{pct(p.ownershipPct)}</TableCell>
                <TableCell className="text-right tabular-nums">{pct(p.profitPct)} / {pct(p.lossPct)}</TableCell>
                <TableCell className="text-right tabular-nums font-semibold text-emerald-700 bg-emerald-50/50">{p.balance == null ? "—" : fmt(p.balance)}</TableCell>
                <TableCell><StatusBadge status={p.status} /></TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  {access.editPartners && <Button variant="ghost" size="sm" onClick={() => setEdit(p)}><Pencil className="h-4 w-4" /></Button>}
                  {access.editPartners && <Button variant="ghost" size="sm" onClick={() => setStatus(p)}>Status</Button>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-slate-500">Partners are financial parties only. Linking one to an application user grants nothing — access is set on Staff Page Access.</p>
      <PartnerDialog open={edit !== undefined} onOpenChange={(o) => !o && setEdit(undefined)} partner={edit ?? null} onSaved={onChanged} />
      <PartnerStatusDialog open={!!status} onOpenChange={(o) => !o && setStatus(null)} partner={status} onSaved={onChanged} />
    </div>
  )
}

// ============================================================ agreements

export function AgreementsTab({ partners, projectId, onChanged }: { partners: Partner[]; projectId?: number | null; onChanged: () => void }) {
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [rows, setRows] = useState<Agreement[]>([])
  const [dialog, setDialog] = useState<{ agreement?: Agreement | null; supersede?: Agreement | null } | null>(null)
  const [reason, setReason] = useState<ReasonState>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const load = () => listAgreements(projectId ? { scope: "Project", projectId } : {}).then(setRows).catch((e) => toast({ title: "Could not load agreements", description: errText(e), variant: "destructive" }))
  useEffect(() => { load() }, [projectId]) // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => { load(); onChanged() }
  const today = todayIso()
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <p className="text-sm text-slate-600 max-w-2xl">
          Ownership, profit share and loss share are set separately. Contributions never change them; a change is a new version from a later date,
          and profit already allocated keeps the ratios it was allocated with.
        </p>
        {access.agreements && <Button onClick={() => setDialog({})}><Plus className="h-4 w-4 mr-1" />New agreement</Button>}
      </div>
      {rows.length === 0 && <Card><CardContent className="py-6 text-center text-sm text-slate-500">No agreements yet. Profit can't be allocated until one is approved.</CardContent></Card>}
      {rows.map((a) => {
        const inForce = a.status === "Approved" && a.effectiveFrom <= today && (!a.effectiveTo || a.effectiveTo >= today)
        return (
          <Card key={a.agreementId} className={inForce ? "border-emerald-300" : ""}>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base flex items-center gap-2">
                  {a.agreementNumber} · {a.name} <StatusBadge status={a.status} />{inForce && <span className="text-xs text-emerald-700">in force today</span>}
                </CardTitle>
                <div className="flex gap-1">
                  {a.status === "Draft" && access.agreements && <Button variant="outline" size="sm" onClick={() => setDialog({ agreement: a })}>Edit</Button>}
                  {a.status === "Draft" && access.approveAgreements && <Button size="sm" disabled={busy === a.agreementId} onClick={async () => {
                    setBusy(a.agreementId)
                    try { const r = await approveAgreement(a.agreementId); toast({ title: "Agreement approved", description: r.ended?.length ? `Ended: ${r.ended.join(", ")} (the day before this one starts).` : undefined }); refresh() }
                    catch (e) { toast({ title: "Could not approve", description: errText(e), variant: "destructive" }) } finally { setBusy(null) }
                  }}>{busy === a.agreementId && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Approve</Button>}
                  {a.status === "Draft" && <Button variant="ghost" size="sm" onClick={() => setReason({ title: "Cancel this draft agreement?", confirm: "Cancel", run: async (r) => { await cancelAgreement(a.agreementId, r); refresh() } })}>Cancel</Button>}
                  {a.status === "Approved" && access.agreements && <Button variant="outline" size="sm" onClick={() => setDialog({ supersede: a })}>New version</Button>}
                </div>
              </div>
              <p className="text-xs text-slate-500">
                {a.scope === "Company" ? "Whole company" : a.projectLabel} · {a.method === "Fixed" ? "Fixed percentages" : a.method === "Ratio" ? "Ratio" : `By capital (${a.contributionBasis}${a.basisCutoff ? ` at ${a.basisCutoff}` : ""})`}
                {" · "}from {a.effectiveFrom}{a.effectiveTo ? ` to ${a.effectiveTo}` : " (until replaced)"} · version {a.version}
                {a.approvedBy && ` · approved by ${a.approvedBy}`}
              </p>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Partner</TableHead>{a.scope === "Company" && <TableHead className="text-right">Ownership</TableHead>}<TableHead className="text-right">Profit share</TableHead><TableHead className="text-right">Loss share</TableHead>{a.method === "Contribution" && <TableHead className="text-right">Capital basis (frozen)</TableHead>}</TableRow></TableHeader>
                <TableBody>{a.lines.map((l) => (
                  <TableRow key={l.partnerId}><TableCell>{l.partnerName}</TableCell>{a.scope === "Company" && <TableCell className="text-right tabular-nums">{pct(l.ownershipPct)}</TableCell>}
                    <TableCell className="text-right tabular-nums">{a.status === "Draft" && a.method === "Contribution" ? "on approval" : pct(l.profitPct)}</TableCell>
                    <TableCell className="text-right tabular-nums">{a.status === "Draft" && a.method === "Contribution" ? "on approval" : pct(l.lossPct)}</TableCell>
                    {a.method === "Contribution" && <TableCell className="text-right tabular-nums">{l.basisAmount ?? l.agreedCapital ?? "—"}</TableCell>}</TableRow>
                ))}</TableBody>
              </Table>
            </CardContent>
          </Card>
        )
      })}
      <AgreementDialog open={!!dialog} onOpenChange={(o) => !o && setDialog(null)} partners={partners} agreement={dialog?.agreement} supersede={dialog?.supersede}
        scope={projectId ? "Project" : "Company"} projectId={projectId ?? null} onSaved={refresh} />
      <ReasonDialog state={reason} onOpenChange={(o) => !o && setReason(null)} />
    </div>
  )
}

// ============================================================ project participation

/** One project's partnership: sharing mode, participants & commitments, positions, forecast. Also used on the project workspace. */
export function ProjectPartnersPanel({ projectId, partners, onChanged }: { projectId: number; partners: Partner[]; onChanged?: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [d, setD] = useState<ProjectPartnership | null>(null)
  const [editing, setEditing] = useState(false)
  const [mode, setMode] = useState<"Inherit" | "Custom" | "None">("Inherit")
  const [parts, setParts] = useState<{ partnerId: number | null; role: string; committed: string; date: string }[]>([])
  const [rev, setRev] = useState("")
  const [cost, setCost] = useState("")
  const [fc, setFc] = useState<Forecast | null>(null)
  const load = () => getProjectPartnership(projectId).then((x) => { setD(x); setFc(x.forecast) }).catch((e) => toast({ title: "Could not load", description: errText(e), variant: "destructive" }))
  useEffect(() => { load() }, [projectId]) // eslint-disable-line react-hooks/exhaustive-deps
  const startEdit = () => {
    if (!d) return
    setMode(d.mode)
    setParts(d.participants.filter((p) => p.status === "Active").map((p) => ({ partnerId: p.partnerId, role: p.role ?? "", committed: String(p.committedCapital ?? ""), date: p.commitmentDate ?? "" })))
    setEditing(true)
  }
  const save = async () => {
    try {
      await saveProjectPartnership(projectId, { mode, participants: parts.filter((p) => p.partnerId).map((p) => ({ partnerId: p.partnerId!, role: p.role, committedCapital: Number(p.committed) || 0, commitmentDate: p.date || null })) })
      toast({ title: "Project partnership saved" }); setEditing(false); load(); onChanged?.()
    } catch (e) { toast({ title: "Could not save", description: errText(e), variant: "destructive" }) }
  }
  if (!d) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
  const current = d.agreements.find((a) => a.agreementId === d.currentAgreementId)
  const modeText = d.mode === "Custom" ? "Shared by this project's own agreement" : d.mode === "None" ? "No separate project allocation — shared in company runs only" : "Shared by the company agreement"
  const committed = d.commitments.reduce((s, c) => s + c.committed, 0), contributed = d.commitments.reduce((s, c) => s + c.contributed, 0)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
        <Kpi label="Project result to date" value={fmt(d.resultToDate)} tone={d.resultToDate < 0 ? "bad" : "good"} hint="The project’s net profit, the same figure as the project P&L." />
        <Kpi label="Shared automatically" value={fmt(d.unshared)} tone="muted" hint="Profit not in an approved run is shared to partners automatically by the agreement ratios." />
        <Kpi label="Retained in project" value={fmt(d.retainedAvailable)} />
        <Kpi label="Capital committed" value={fmt(committed)} hint="A promise. It moves no cash and no capital until money is actually contributed." />
        <Kpi label="Capital contributed" value={fmt(contributed)} sub={committed > contributed ? `${fmt(committed - contributed)} still to come` : undefined} />
      </div>
      <Card>
        <CardHeader className="pb-2 flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">How this project's profit is shared</CardTitle>
            <p className="text-xs text-slate-500">{modeText}{current ? ` · in force: ${current.agreementNumber} ${current.name}` : d.mode === "Custom" ? " · no approved project agreement yet" : ""}</p>
          </div>
          {access.projects && !editing && <Button variant="outline" size="sm" onClick={startEdit}>Edit participants</Button>}
        </CardHeader>
        <CardContent>
          {editing ? (
            <div className="space-y-3">
              <Select value={mode} onValueChange={(v) => setMode(v as any)}>
                <SelectTrigger className="max-w-md"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Inherit">Use the company agreement</SelectItem>
                  <SelectItem value="Custom">Use this project's own agreement</SelectItem>
                  <SelectItem value="None">No separate project allocation</SelectItem>
                </SelectContent>
              </Select>
              <Table>
                <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead>Role</TableHead><TableHead>Committed capital</TableHead><TableHead>Commitment date</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>{parts.map((p, i) => (
                  <TableRow key={i}>
                    <TableCell className="min-w-48"><PartnerSelect partners={partners} value={p.partnerId} onChange={(v) => setParts((x) => x.map((y, j) => j === i ? { ...y, partnerId: v } : y))} /></TableCell>
                    <TableCell><Input value={p.role} onChange={(e) => setParts((x) => x.map((y, j) => j === i ? { ...y, role: e.target.value } : y))} /></TableCell>
                    <TableCell><NumberInput value={p.committed} onChange={(e) => setParts((x) => x.map((y, j) => j === i ? { ...y, committed: e.target.value } : y))} /></TableCell>
                    <TableCell><Input type="date" value={p.date} onChange={(e) => setParts((x) => x.map((y, j) => j === i ? { ...y, date: e.target.value } : y))} /></TableCell>
                    <TableCell><Button variant="ghost" size="icon" onClick={() => setParts((x) => x.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button></TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
              <div className="flex justify-between">
                <Button variant="outline" size="sm" onClick={() => setParts((x) => [...x, { partnerId: null, role: "", committed: "", date: "" }])}><Plus className="h-4 w-4 mr-1" />Add participant</Button>
                <div className="flex gap-2"><Button variant="outline" onClick={() => setEditing(false)}>Close</Button><Button onClick={save}>Save</Button></div>
              </div>
            </div>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead>Role</TableHead><TableHead className="text-right">Committed</TableHead><TableHead className="text-right">Contributed</TableHead><TableHead className="text-right">Remaining</TableHead></TableRow></TableHeader>
              <TableBody>
                {d.commitments.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-slate-500 py-4">No participants recorded. Not every partner has to take part in every project.</TableCell></TableRow>}
                {d.commitments.map((c) => (
                  <TableRow key={c.partnerId} className={c.status !== "Active" ? "text-slate-400" : ""}><TableCell>{c.partnerName}{c.status !== "Active" ? " (withdrawn)" : ""}</TableCell><TableCell>{c.role ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(c.committed)}</TableCell><TableCell className="text-right tabular-nums">{fmt(c.contributed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(c.remaining)}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-1">Partner positions in this project <Hint text="The part of each partner's account that belongs to this project. Not a separate bank account or legal interest unless the agreement says so." /></CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead className="text-right">Capital</TableHead><TableHead className="text-right">Allocated profit</TableHead><TableHead className="text-right">Losses</TableHead><TableHead className="text-right">Withdrawals & distributions</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader>
            <TableBody>{d.positions.filter((p) => (p.balance ?? 0) !== 0 || (p.contributed ?? 0) !== 0 || (p.profitAllocated ?? 0) !== 0).map((p) => (
              <TableRow key={p.partnerId}><TableCell><Link className="hover:underline" href={`/generic-partners/${p.partnerId}?project=${projectId}`}>{p.name}</Link></TableCell>
                <TableCell className="text-right tabular-nums">{fmt(p.netCapital ?? 0)}</TableCell><TableCell className="text-right tabular-nums">{fmt(p.profitAllocated ?? 0)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(p.lossAllocated ?? 0)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt((p.capitalWithdrawn ?? 0) + (p.distributed ?? 0) + (p.drawings ?? 0) + (p.settlements ?? 0))}</TableCell>
                <TableCell className="text-right tabular-nums font-medium">{fmt(p.balance ?? 0)}</TableCell></TableRow>
            ))}</TableBody>
            <TableFooter><TableRow><TableCell>Total</TableCell><TableCell className="text-right tabular-nums">{fmt(d.positions.reduce((s, p) => s + (p.netCapital ?? 0), 0))}</TableCell><TableCell className="text-right tabular-nums">{fmt(d.positions.reduce((s, p) => s + (p.profitAllocated ?? 0), 0))}</TableCell><TableCell className="text-right tabular-nums">{fmt(d.positions.reduce((s, p) => s + (p.lossAllocated ?? 0), 0))}</TableCell><TableCell /><TableCell className="text-right tabular-nums">{fmt(d.positions.reduce((s, p) => s + (p.balance ?? 0), 0))}</TableCell></TableRow></TableFooter>
          </Table>
        </CardContent>
      </Card>
      <Card className="border-dashed">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Forecast profit sharing</CardTitle>
          <p className="text-xs font-medium text-amber-700">{fc?.label ?? "Estimated — not yet earned or allocated"}. Nothing here is posted to any account.</p>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1"><Label className="text-xs">Expected revenue (optional)</Label><NumberInput value={rev} onChange={(e) => setRev(e.target.value)} className="w-40" /></div>
            <div className="space-y-1"><Label className="text-xs">Estimated total cost (optional)</Label><NumberInput value={cost} onChange={(e) => setCost(e.target.value)} className="w-40" /></div>
            <Button variant="outline" onClick={() => getForecast(projectId, rev ? Number(rev) : undefined, cost ? Number(cost) : undefined).then(setFc).catch((e) => toast({ title: "Could not estimate", description: errText(e), variant: "destructive" }))}>Estimate</Button>
          </div>
          {fc?.missing ? <p className="text-sm text-slate-600">{fc.missing}</p> : fc && (
            <>
              <p className="text-sm">Revenue {fmt(fc.revenue ?? 0)} <span className="text-xs text-slate-500">({fc.revenueSource})</span> − cost {fmt(fc.cost ?? 0)} <span className="text-xs text-slate-500">({fc.costSource})</span> = <b>{fmt(fc.forecastProfit ?? 0)}</b> estimated · actual result so far {fmt(fc.actualResultToDate)}</p>
              <Table><TableBody>{fc.partners.map((p) => <TableRow key={p.partnerId}><TableCell>{p.partnerName}</TableCell><TableCell className="text-right tabular-nums">{(p.share * 100).toFixed(2)}%</TableCell><TableCell className="text-right tabular-nums">{fmt(p.amount)} <span className="text-xs text-amber-700">estimated</span></TableCell></TableRow>)}</TableBody></Table>
            </>
          )}
        </CardContent>
      </Card>
      {d.mode === "Custom" && <AgreementsTab partners={partners} projectId={projectId} onChanged={load} />}
    </div>
  )
}

export function ProjectParticipationTab({ partners, onChanged }: { partners: Partner[]; onChanged: () => void }) {
  const [projects, setProjects] = useState<ProjectOption[]>([])
  const [pid, setPid] = useState<number | null>(null)
  useEffect(() => { getProjectOptions(true).then((p) => { setProjects(p); setPid((x) => x ?? p[0]?.projectId ?? null) }).catch(() => setProjects([])) }, [])
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Label className="text-sm">Project / contract</Label>
        <Select value={pid ? String(pid) : ""} onValueChange={(v) => setPid(Number(v))}>
          <SelectTrigger className="w-80"><SelectValue placeholder="Choose a project" /></SelectTrigger>
          <SelectContent>{projects.map((p) => <SelectItem key={p.projectId} value={String(p.projectId)}>{p.projectNumber} — {p.name}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {projects.length === 0 && <p className="text-sm text-slate-500">No projects yet.</p>}
      {pid && <ProjectPartnersPanel key={pid} projectId={pid} partners={partners} onChanged={onChanged} />}
    </div>
  )
}

// ============================================================ statement

/** A partner statement: opening, rows with running balance, closing; pending shown apart. */
export function StatementView({ partners, partnerId: fixedPartner, scope: initialScope }: { partners: Partner[]; partnerId?: number; scope?: string }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const farmName = useAuthStore((s) => s.activeFarmName)
  const [pid, setPid] = useState<number | null>(fixedPartner ?? null)
  const [scope, setScope] = useState(initialScope ?? "all")
  const [from, setFrom] = useState(yearStartIso())
  const [to, setTo] = useState(todayIso())
  const [kind, setKind] = useState("all")
  const [st, setSt] = useState<Statement | null>(null)
  const [loading, setLoading] = useState(false)
  const [impact, setImpact] = useState<{ type: string; id: number } | null>(null)
  useEffect(() => { if (fixedPartner) setPid(fixedPartner) }, [fixedPartner])
  useEffect(() => { if (initialScope) setScope(initialScope) }, [initialScope])
  useEffect(() => {
    if (!pid) { setSt(null); return }
    setLoading(true)
    getStatement(pid, { project: scope, from, to, kinds: kind === "all" ? undefined : kind })
      .then(setSt).catch((e) => toast({ title: "Could not load statement", description: errText(e), variant: "destructive" })).finally(() => setLoading(false))
  }, [pid, scope, from, to, kind]) // eslint-disable-line react-hooks/exhaustive-deps
  const projectText = scope === "all" ? "All projects (entire company)" : scope === "general" ? "General company activity" : `Project #${scope}`
  const pdf = st ? {
    title: `Partner statement — ${st.partner.name}`, filename: `partner-statement-${st.partner.partnerCode}`, farmName: farmName ?? undefined,
    fromDate: from, toDate: to,
    filters: [{ label: "Partner", value: `${st.partner.partnerCode} ${st.partner.name}` }, { label: "Project", value: projectText }],
    summaryCards: [{ label: "Opening balance", value: fmt(st.opening) }, { label: "Closing balance", value: fmt(st.closing) }],
    columns: [
      { header: "Date", key: "date" }, { header: "Type", key: "type" }, { header: "Description", key: "description" }, { header: "Source", key: "ref" },
      { header: "Project", key: "project" }, { header: "Increase", key: "inc", align: "right" as const }, { header: "Decrease", key: "dec", align: "right" as const },
      { header: "Balance", key: "bal", align: "right" as const },
    ],
    rows: [
      { date: from, type: "Opening", description: "Opening balance", ref: "", project: "", inc: "", dec: "", bal: fmt(st.opening) },
      ...st.rows.map((r) => ({ date: r.date, type: KIND_LABELS[r.kind] ?? r.kind, description: r.description, ref: r.reference, project: r.projectLabel ?? "General",
        inc: r.increase ? fmt(r.increase) : "", dec: r.decrease ? fmt(r.decrease) : "", bal: fmt(r.balance) })),
      { date: to, type: "Closing", description: "Closing balance", ref: "", project: "", inc: "", dec: "", bal: fmt(st.closing) },
    ],
    orientation: "landscape" as const,
  } : null
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2 print:hidden">
        {!fixedPartner && <div className="w-64"><PartnerSelect partners={partners} value={pid} onChange={setPid} includeExited /></div>}
        <PartnerScopeFilter value={scope} onChange={setScope} />
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
        <Select value={kind} onValueChange={setKind}>
          <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All transaction types</SelectItem>{Object.entries(KIND_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
        </Select>
        {pdf && pid && <ExportButtons pdf={pdf} canExport={access.exportStatements} check={() => getStatement(pid, { project: scope, from, to }, true)} />}
      </div>
      {!pid && <p className="text-sm text-slate-500">Choose a partner.</p>}
      {loading && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />}
      {st && !loading && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{farmName} — statement for {st.partner.name} ({st.partner.partnerCode})</CardTitle>
            <p className="text-xs text-slate-500">{from} to {to} · {projectText}{st.kindsFiltered ? " · filtered by type: the running balance shows only these rows" : ""}</p>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Description</TableHead><TableHead>Source</TableHead><TableHead>Project</TableHead><TableHead className="text-right">Increase</TableHead><TableHead className="text-right">Decrease</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader>
              <TableBody>
                <TableRow className="bg-slate-50"><TableCell>{from}</TableCell><TableCell colSpan={6}>Opening balance</TableCell><TableCell className="text-right tabular-nums">{fmt(st.opening)}</TableCell></TableRow>
                {st.rows.map((r, i) => (
                  <TableRow key={i}>
                    <TableCell className="whitespace-nowrap">{r.date}</TableCell><TableCell>{KIND_LABELS[r.kind] ?? r.kind}</TableCell><TableCell>{r.description}</TableCell>
                    <TableCell><button className="text-xs text-sky-700 hover:underline" onClick={() => setImpact({ type: r.sourceType, id: r.sourceId })}>{r.reference}</button></TableCell>
                    <TableCell className="text-xs">{r.projectLabel ?? "General"}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.increase ? fmt(r.increase) : ""}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.decrease ? fmt(r.decrease) : ""}</TableCell>
                    <TableCell className={`text-right tabular-nums ${r.balance < 0 ? "text-rose-700" : ""}`}>{fmt(r.balance)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-slate-50 font-medium"><TableCell>{to}</TableCell><TableCell colSpan={6}>Closing balance</TableCell><TableCell className="text-right tabular-nums">{fmt(st.closing)}</TableCell></TableRow>
              </TableBody>
            </Table>
            {st.pending.length > 0 && (
              <div className="mt-3">
                <div className="text-sm font-medium text-amber-800">Pending — not in the balance</div>
                <Table><TableBody>{st.pending.map((p, i) => <TableRow key={i} className="text-slate-500"><TableCell>{p.date}</TableCell><TableCell>{KIND_LABELS[p.kind] ?? p.kind}</TableCell><TableCell>{p.description}</TableCell><TableCell>{p.reference}</TableCell><TableCell className="text-right tabular-nums">{fmt(p.amount)}</TableCell></TableRow>)}</TableBody></Table>
              </div>
            )}
            <p className="mt-2 text-xs text-slate-500">{BALANCE_NOT_CASH}</p>
          </CardContent>
        </Card>
      )}
      <ImpactDialog source={impact} onOpenChange={(o) => !o && setImpact(null)} />
    </div>
  )
}

// ============================================================ history

export function HistoryTab({ partnerId }: { partnerId?: number }) {
  const { toast } = useToast()
  const [rows, setRows] = useState<HistoryRow[]>([])
  const [type, setType] = useState("all")
  useEffect(() => { getPartnerHistory({ partnerId, entityType: type === "all" ? undefined : type }).then(setRows).catch((e) => toast({ title: "Could not load history", description: errText(e), variant: "destructive" })) }, [partnerId, type]) // eslint-disable-line react-hooks/exhaustive-deps
  const show = (v: unknown) => v == null ? "" : JSON.stringify(v).slice(0, 220)
  return (
    <div className="space-y-3">
      <Select value={type} onValueChange={setType}>
        <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
        <SelectContent>{["all", "Partner", "Agreement", "Movement", "Allocation", "Distribution", "OpeningBalance", "Adjustment", "PartnerLoan", "Loan", "Project", "Module"].map((t) => <SelectItem key={t} value={t}>{t === "all" ? "Everything" : t}</SelectItem>)}</SelectContent>
      </Select>
      <div className="rounded border bg-white overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Who</TableHead><TableHead>What</TableHead><TableHead>Partner</TableHead><TableHead>Project</TableHead><TableHead>Reason</TableHead><TableHead>Before → after</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-slate-500 py-6">No history yet.</TableCell></TableRow>}
            {rows.map((h) => (
              <TableRow key={h.id}>
                <TableCell className="whitespace-nowrap text-xs">{h.actedAt?.replace("T", " ").slice(0, 16)}</TableCell><TableCell className="text-xs">{h.actedBy}</TableCell>
                <TableCell className="text-xs">{h.action.replace(/([a-z])([A-Z])/g, "$1 $2")}{h.sourceRef ? ` · ${h.sourceRef}` : ""}</TableCell>
                <TableCell className="text-xs">{h.partnerName ?? ""}</TableCell><TableCell className="text-xs">{h.projectLabel ?? ""}</TableCell>
                <TableCell className="text-xs">{h.reason ?? ""}</TableCell>
                <TableCell className="text-[11px] text-slate-500 max-w-md break-all">{show(h.oldValues)}{h.oldValues != null ? " → " : ""}{show(h.newValues)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

/** The Partners tab on a project workspace: loads the partner list, then the project panel. */
export function ProjectWorkspacePartnersTab({ projectId }: { projectId: number }) {
  const router = useRouter()
  const access = usePartnerAccess()
  const [partners, setPartners] = useState<Partner[]>([])
  const { enabled } = usePartnershipsEnabled()
  useEffect(() => { listPartners(String(projectId)).then((l) => setPartners(l.partners)).catch(() => setPartners([])) }, [projectId])
  return (
    <div className="space-y-2">
      {!enabled && <p className="text-sm text-amber-800">Partnership & Capital is switched off — this is read-only history.</p>}
      <ProjectPartnersPanel projectId={projectId} partners={partners} />
      {/* Phase 5: this contract's result and each partner's share of it (the one calculation, project scope) */}
      {access.viewBalances && (
        <div className="pt-2">
          <h3 className="mb-2 text-sm font-semibold text-slate-800">Profit sharing for this project</h3>
          <ProfitSharingTab scope={String(projectId)} onOpenPartner={(id) => router.push(`/generic-partners/${id}?project=${projectId}`)} />
        </div>
      )}
      <Link className="text-sm text-sky-700 hover:underline" href={`/generic-partners?project=${projectId}`}>Open Partners &amp; Capital for this project</Link>
    </div>
  )
}
