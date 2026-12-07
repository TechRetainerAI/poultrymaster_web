"use client"

// Partnership Setup Wizard (545-549): switch on, partners, agreements, opening
// balances or historical linking (with a cutoff so nothing counts twice),
// projects, review, done. Every step uses the same functions as the main page.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Check, Wand2 } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { invalidateGenericModules } from "@/hooks/use-generic-modules"
import { useAuthStore } from "@/lib/store/auth-store"
import { getOwnerEntries } from "@/lib/api/generic-money-out"
import {
  getPartnershipSettings, listOpenings, listPartners, reverseOpening, setPartnershipEnabled,
  type DisableCheck, type OpeningBalance, type Partner,
} from "@/lib/api/generic-partners"
import { OpeningDialog, ReasonDialog } from "@/components/generic/partners/dialogs"
import { AgreementsTab, PartnersTab, ProjectParticipationTab } from "@/components/generic/partners/tabs-other"
import { HistoricalLinkView } from "@/components/generic/partners/historical-link"
import { StatusBadge, usePartnerAccess, usePartnershipsEnabled } from "@/components/generic/partners/shared"
import { SharingModeSection } from "@/components/generic/partners/sharing-mode"
import { DistributionPolicyCard } from "@/components/generic/partners/recovery"

const STEPS = ["Switch on", "Partners", "Agreements", "Opening balances", "Link older Owner Money", "Projects", "Review", "Done"]

export default function PartnershipSetupPage() {
  const logout = useLogout()
  const { toast } = useToast()
  const fmt = useFmt()
  const farmId = useAuthStore((s) => s.activeFarmId)
  const access = usePartnerAccess()
  const { projectsEnabled } = usePartnershipsEnabled()
  const [step, setStep] = useState(0)
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [check, setCheck] = useState<DisableCheck | null>(null)
  const [reason, setReason] = useState("")
  const [partners, setPartners] = useState<Partner[]>([])
  const [openings, setOpenings] = useState<OpeningBalance[]>([])
  const [openingDialog, setOpeningDialog] = useState(false)
  const [reverse, setReverse] = useState<Parameters<typeof ReasonDialog>[0]["state"]>(null)
  const [owner, setOwner] = useState({ count: 0, linked: 0, inTotal: 0, outTotal: 0, unlinkedIn: 0, unlinkedOut: 0 })

  const load = useCallback(async () => {
    try {
      const s = await getPartnershipSettings(); setEnabled(s.enabled); setCheck(s.disableCheck)
      const [l, o, e] = await Promise.all([listPartners().catch(() => ({ partners: [] })), listOpenings().catch(() => []), getOwnerEntries().catch(() => [])])
      setPartners(l.partners); setOpenings(o)
      const posted = (e as any[]).filter((x) => x.status === "Posted")
      setOwner({
        count: posted.length, linked: posted.filter((x) => x.partnerId).length,
        inTotal: posted.filter((x) => x.entryType === "Contribution").reduce((s, x) => s + x.amount, 0),
        outTotal: posted.filter((x) => x.entryType === "Draw").reduce((s, x) => s + x.amount, 0),
        unlinkedIn: posted.filter((x) => !x.partnerId && x.entryType === "Contribution").reduce((s, x) => s + x.amount, 0),
        unlinkedOut: posted.filter((x) => !x.partnerId && x.entryType === "Draw").reduce((s, x) => s + x.amount, 0),
      })
    } catch (e: any) { toast({ title: "Could not load", description: e?.message ?? String(e), variant: "destructive" }) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])

  const toggle = async (on: boolean) => {
    try {
      await setPartnershipEnabled(on, reason || undefined)
      invalidateGenericModules(farmId ?? undefined)
      toast({ title: on ? "Partnership & Capital is on" : "Partnership & Capital is off", description: on ? undefined : "History is kept and stays readable." })
      setReason(""); load()
    } catch (e: any) { toast({ title: "Could not change", description: e?.message ?? String(e), variant: "destructive" }) }
  }

  const visible = STEPS.map((s, i) => ({ s, i })).filter((x) => x.s !== "Projects" || projectsEnabled)

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
          <Link href="/generic-partners" className="text-sm text-slate-600 hover:underline inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4" />Partners &amp; Capital</Link>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><Wand2 className="h-6 w-6 text-emerald-600" />Partnership setup</h1>
          <ol className="flex flex-wrap gap-1">
            {visible.map(({ s, i }, n) => (
              <li key={s}><button onClick={() => setStep(i)} className={`rounded-full px-3 py-1 text-xs border ${step === i ? "bg-emerald-600 text-white border-emerald-600" : "bg-white"}`}>{n + 1}. {s}</button></li>
            ))}
          </ol>

          {step === 0 && (
            <Card>
              <CardHeader><CardTitle className="text-base">Partnership & Capital Management</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p>Track partners, the capital each puts in or takes out, how profit and losses are shared, and every partner's account — inside this company, using the same books:</p>
                <ul className="list-disc pl-5 space-y-1 text-slate-700">
                  <li>A partner's contribution or withdrawal <b>is</b> an Owner Money entry: cash moves once and is never copied.</li>
                  <li>Profit comes from the existing P&amp;L. Sharing it moves no money and creates no expense.</li>
                  <li>Paying partners (distributions) moves cash once and is not an operating expense.</li>
                  <li>Loans to or from partners are kept separate from capital.</li>
                  <li>Only owners and admins see partner balances until you grant others access on Staff Page Access.</li>
                </ul>
                <div className="flex items-center gap-2">Status: {enabled == null ? "…" : <StatusBadge status={enabled ? "Active" : "Inactive"} />}</div>
                {enabled === false && access.settings && <Button onClick={() => toggle(true)}>Switch on</Button>}
                {enabled === true && access.settings && check && (
                  <div className="rounded border p-2 space-y-2">
                    <div className="text-xs text-slate-600">
                      Switching off keeps every record. Open now: {check.draftAllocations} draft allocation(s), {check.unpaidDistributions} unpaid distribution(s),
                      {" "}{check.draftMovements} draft payment(s), {check.activeProjectAgreements} project agreement(s), {check.activeLoansToPartners} loan(s) to partners,
                      {" "}{check.partnersWithBalance} partner(s) with a balance ({fmt(check.totalBalances)}).
                    </div>
                    {check.blocking > 0 ? <p className="text-xs text-amber-800">Finish or cancel the drafts and approved-but-unpaid distributions before switching off.</p> : (
                      <><Textarea rows={2} placeholder="Reason for switching off" value={reason} onChange={(e) => setReason(e.target.value)} />
                        <Button variant="outline" onClick={() => toggle(false)} disabled={!reason.trim()}>Switch off</Button></>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
          {/* 567: how profit is shared (Automatic / Formal) */}
          {step === 0 && enabled === true && <div className="mt-4"><SharingModeSection canEdit={access.settings} /></div>}
          {step === 0 && enabled === true && <div className="mt-4"><DistributionPolicyCard /></div>}
          {step === 1 && <PartnersTab partners={partners} onChanged={load} />}
          {step === 2 && <AgreementsTab partners={partners} onChanged={load} />}
          {step === 3 && (
            <Card>
              <CardHeader><CardTitle className="text-base">Opening balances</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p>Choose one approach per partner:</p>
                <ul className="list-disc pl-5 text-slate-700 space-y-1">
                  <li><b>Link history</b> — if every contribution and withdrawal is already in Owner Money, skip this step and link them in the next one.</li>
                  <li><b>Opening balance</b> — enter the verified figures at a cutoff date (e.g. from your spreadsheet). Nothing is posted to cash.</li>
                  <li><b>Both</b> — an opening balance up to a cutoff, then link only Owner Money <i>after</i> it. Entries on or before the cutoff are refused, so nothing counts twice.</li>
                </ul>
                {access.approveCapital && <Button onClick={() => setOpeningDialog(true)}>Enter an opening balance</Button>}
                <Table>
                  <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead>Project</TableHead><TableHead>Cutoff</TableHead><TableHead className="text-right">Capital</TableHead><TableHead className="text-right">Undistributed profit</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
                  <TableBody>{openings.map((o) => (
                    <TableRow key={o.id}><TableCell>{o.partnerName}</TableCell><TableCell>{o.projectLabel ?? "General"}</TableCell><TableCell>{o.cutoffDate}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(o.capital)}</TableCell><TableCell className="text-right tabular-nums">{fmt(o.current)}</TableCell>
                      <TableCell><StatusBadge status={o.status} /></TableCell>
                      <TableCell>{o.status === "Approved" && access.reverseCapital && <Button variant="ghost" size="sm" onClick={() => setReverse({ title: "Reverse this opening balance?", confirm: "Reverse", destructive: true, run: async (r) => { await reverseOpening(o.id, r); load() } })}>Reverse</Button>}</TableCell></TableRow>
                  ))}</TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
          {step === 4 && <HistoricalLinkView partners={partners} onChanged={load} />}
          {step === 5 && projectsEnabled && <ProjectParticipationTab partners={partners} onChanged={load} />}
          {step === 6 && (
            <Card>
              <CardHeader><CardTitle className="text-base">Review</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <Table>
                  <TableBody>
                    <TableRow><TableCell>Owner Money entries (posted)</TableCell><TableCell className="text-right">{owner.count} · {owner.linked} linked to partners</TableCell></TableRow>
                    <TableRow><TableCell>Owner contributions in total</TableCell><TableCell className="text-right tabular-nums">{fmt(owner.inTotal)} (not linked: {fmt(owner.unlinkedIn)})</TableCell></TableRow>
                    <TableRow><TableCell>Owner draws in total</TableCell><TableCell className="text-right tabular-nums">{fmt(owner.outTotal)} (not linked: {fmt(owner.unlinkedOut)})</TableCell></TableRow>
                    <TableRow><TableCell>Opening balances entered</TableCell><TableCell className="text-right tabular-nums">{openings.filter((o) => o.status === "Approved").length} · capital {fmt(openings.filter((o) => o.status === "Approved").reduce((s, o) => s + o.capital, 0))}</TableCell></TableRow>
                  </TableBody>
                </Table>
                <Table>
                  <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead className="text-right">Capital</TableHead><TableHead className="text-right">Undistributed profit</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="text-right">Profit share</TableHead></TableRow></TableHeader>
                  <TableBody>{partners.map((p) => (
                    <TableRow key={p.partnerId}><TableCell>{p.name}</TableCell><TableCell className="text-right tabular-nums">{fmt(p.netCapital ?? 0)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(p.currentBalance ?? 0)}</TableCell><TableCell className="text-right tabular-nums">{fmt(p.balance ?? 0)}</TableCell>
                      <TableCell className="text-right">{p.profitPct == null ? <span className="text-amber-700">no agreement</span> : `${p.profitPct}%`}</TableCell></TableRow>
                  ))}</TableBody>
                </Table>
                {owner.unlinkedIn + owner.unlinkedOut > 0 && <p className="text-xs text-slate-600">Unlinked Owner Money stays as ordinary owner money. That is fine if it is not a partner's — it is never assigned automatically.</p>}
              </CardContent>
            </Card>
          )}
          {step === 7 && (
            <Card>
              <CardContent className="py-6 space-y-3 text-sm">
                <p className="flex items-center gap-2"><Check className="h-5 w-5 text-emerald-600" />Setup is complete. From here, record contributions and withdrawals on Partners &amp; Capital, calculate profit allocations when a period closes, and pay distributions.</p>
                <Button asChild><Link href="/generic-partners">Open Partners &amp; Capital</Link></Button>
              </CardContent>
            </Card>
          )}
          <div className="flex justify-between">
            <Button variant="outline" disabled={step === 0} onClick={() => setStep((s) => { let n = s - 1; if (STEPS[n] === "Projects" && !projectsEnabled) n--; return Math.max(n, 0) })}>Back</Button>
            <Button disabled={step === STEPS.length - 1 || !enabled} onClick={() => setStep((s) => { let n = s + 1; if (STEPS[n] === "Projects" && !projectsEnabled) n++; return Math.min(n, STEPS.length - 1) })}>Next</Button>
          </div>
        </main>
      </div>
      <OpeningDialog open={openingDialog} onOpenChange={setOpeningDialog} partners={partners} onSaved={load} />
      <ReasonDialog state={reverse} onOpenChange={(o) => !o && setReverse(null)} />
    </div>
  )
}
