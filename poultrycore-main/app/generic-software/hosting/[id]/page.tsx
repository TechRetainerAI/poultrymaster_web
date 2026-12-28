"use client"

// One server, domain, certificate or tool (migration 739).

import { useCallback, useEffect, useState } from "react"
import { useAsked } from "@/hooks/use-asked"
import { useKeptState } from "@/lib/generic/form-return"
import { hostingGaps } from "@/lib/generic/software-quick-add"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { Archive, ArchiveRestore, Banknote, DatabaseBackup, ExternalLink, Pencil, Tag, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, Loading, Pill, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { IncompleteNote } from "@/components/generic/software/quick-add"
import { AskDialog, Failed, HistoryCard, type Ask } from "@/components/generic/software/lifecycle-bits"
import { HostingDialog } from "@/components/generic/software/hosting-dialog"
import { SellHostingDialog } from "@/components/generic/software/sell-hosting-dialog"
import { PayHostingDialog } from "@/components/generic/software/pay-hosting-dialog"
import { BackupBadge, HostingBadge, priceText, renewalText } from "@/components/generic/software/running-bits"
import { actOnHosting, checkBackup, deleteHosting, getHosting, getHostingSales, type HostingDetail, type HostingSale } from "@/lib/api/generic-software-running"
import { BACKUP_EVERY, hostingKindName } from "@/lib/generic/software-running"
import { safeUrl, wordFor } from "@/lib/generic/software"
import { fmtMoney } from "@/lib/currency"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export default function HostingItemPage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [h, setH] = useState<HostingDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [paying, setPaying] = useState(false)
  useKeptState("page:paying", paying, setPaying)
  const [selling, setSelling] = useState(false)
  useKeptState("page:selling", selling, setSelling)
  const [sales, setSales] = useState<HostingSale[] | null>(null)
  const seeSales = rights.ready && rights.seeBills
  const loadSales = useCallback(() => { if (seeSales) getHostingSales(id).then(setSales).catch(() => setSales(null)) }, [id, seeSales])
  useEffect(() => { loadSales() }, [loadSales])
  const [removing, setRemoving] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const load = useCallback(() => getHosting(id).then((x) => { setH(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load it")), [id])
  useEffect(() => { load() }, [load])
  useAsked("edit", !!h && rights.editCosts, () => setEditing(true))
  const run = async (go: () => Promise<unknown>, done: string) => {
    try { await go(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
  }
  if (failed) return <SoftwareShell title="Hosting"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!h) return <SoftwareShell title="Hosting"><Loading /></SoftwareShell>
  const cost = h.payments.reduce((n, p) => n + (p.stands ? p.amount : 0), 0), earned = (sales ?? []).reduce((n, s) => n + s.amount, 0)
  const today = companyToday(), web = safeUrl(h.webUrl)
  const staff = lookups?.staff.find((s) => s.isMe)
  const askCheck = (worked: boolean): Ask => ({ title: worked ? "The backup works" : "The backup did not work", text: worked ? "You opened it or restored it, and it was good." : "It is shown on the overview until a check is good again.", icon: DatabaseBackup, button: "Save", danger: !worked,
    fields: [{ key: "date", label: "Checked on", type: "date", value: today, max: today }, { key: "note", label: worked ? "Note" : "What was wrong", type: "long", optional: worked }], go: (v) => run(() => checkBackup(id, { ...v, worked, staffId: staff?.staffId ?? null }), "Saved") })
  const facts: [string, React.ReactNode][] = [["What it is", hostingKindName(h.kind)], ["Provider", h.provider], ["Plan", h.plan], ["Price", priceText(h)], ["For sale", h.forSale ? (h.sellPrice != null ? fmtMoney(h.sellPrice) : "Yes, no price yet") : null], ["For product", h.productName], ["Belongs to", h.customerName], ["Looked after by", h.staffName ?? "Nobody yet"], ["Login is kept", h.loginPlace]]
  return (
    <SoftwareShell title={<span className="flex flex-wrap items-center gap-2">{h.name} <HostingBadge state={h.state} /></span>} subtitle={h.endedOn ? `Not used since ${fmtBusinessDate(h.endedOn)}` : renewalText(h)}
      actions={<>
        {rights.spend && !h.endedOn && <Button id="ho-pay" className={PRIMARY} onClick={() => setPaying(true)}><Banknote className="h-4 w-4" /> Record payment</Button>}
        {rights.sell && !h.endedOn && <Button id="ho-sell" variant="outline" onClick={() => setSelling(true)}><Tag className="h-4 w-4" /> Sell it</Button>}
        {rights.editCosts && <Button id="ho-edit" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {rights.editCosts && (h.endedOn ? <Button variant="outline" onClick={() => run(() => actOnHosting(id, "resume"), "In use again")}><ArchiveRestore className="h-4 w-4" /> Use it again</Button>
          : <Button id="ho-end" variant="outline" onClick={() => setAsk({ title: "Not used any more", text: "You are no longer warned about it. What was paid stays.", icon: Archive, button: "Save", fields: [{ key: "date", label: "Since", type: "date", value: today, max: today }, { key: "note", label: "Why", optional: true }], go: (v) => run(() => actOnHosting(id, "end", v), "Saved") })}><Archive className="h-4 w-4" /> Not used any more</Button>)}
        {rights.deleteCosts && h.payments.length === 0 && <Button variant="outline" className="text-rose-700" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4" /> Delete</Button>}
      </>}>
      <IncompleteNote gaps={hostingGaps(h)} onComplete={rights.editCosts ? () => setEditing(true) : undefined} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="About it">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-slate-500">{k}</dt><dd className="break-words text-slate-900">{v}</dd></div>)}</dl>
          {web && <a className="inline-flex items-center gap-1 text-sm text-violet-700 hover:underline" href={web} target="_blank" rel="noopener noreferrer">Open the website <ExternalLink className="h-3.5 w-3.5" /></a>}
          {h.notes && <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{h.notes}</p>}
          {h.shares.length > 0 && <div><p className="text-xs font-medium text-slate-600">The cost is shared</p><ul className="text-sm">{h.shares.map((s) => <li key={`${s.productId}-${s.customerId}`} className="flex justify-between gap-2 py-0.5"><span>{s.name}</span><span className="tabular-nums">{s.percent}%</span></li>)}</ul></div>}
        </Card>
        <Card title="Payments">
          {h.payments.length === 0 ? <p className="text-sm text-slate-500">Nothing is paid yet.</p> : <ul className="divide-y text-sm">{h.payments.map((p) => (
            <li key={p.expenseId} className={cn("flex flex-wrap items-center gap-x-3 py-2", !p.stands && "text-slate-400")}><span className="min-w-[150px] flex-1">{fmtBusinessDate(p.date)}<span className="block text-xs text-slate-500">{[p.method, `expense ${p.expenseId}`, p.by].filter(Boolean).join(", ")}</span></span>{!p.stands && <Pill tone="bg-slate-200 text-slate-700">Taken back</Pill>}<span className={cn("font-medium tabular-nums", !p.stands && "line-through")}>{fmtMoney(p.amount)}</span></li>))}</ul>}
        </Card>
        {sales && (sales.length > 0 || h.forSale) && <Card title="Sold to customers">
          <p id="ho-result" className="text-sm text-slate-700">It cost you <b className="tabular-nums">{fmtMoney(cost)}</b> and sold for <b className="tabular-nums">{fmtMoney(earned)}</b>.</p>
          {sales.length === 0 ? <p className="text-sm text-slate-500">Not sold yet.</p> : <ul className="divide-y text-sm">{sales.map((s) => <li key={s.saleId} className="flex flex-wrap items-center gap-x-3 py-2">
            <span className="min-w-[150px] flex-1"><Link className="font-medium text-violet-700 hover:underline" href={`/generic-software/clients/${s.customerId}`}>{s.customerName}</Link><span className="block text-xs text-slate-500">{[fmtBusinessDate(s.date), s.number, s.productName].filter(Boolean).join(", ")}</span></span>
            <span className="text-right tabular-nums">{fmtMoney(s.amount)}<span className={cn("block text-xs", s.paid < s.amount ? "text-amber-800" : "text-emerald-700")}>{s.paid < s.amount ? `${fmtMoney(s.amount - s.paid)} not paid yet` : "paid"}</span></span></li>)}</ul>}
        </Card>}
        <Card title="Backups" actions={h.backupEvery && !h.endedOn && rights.editCosts && <><Button id="bk-ok" size="sm" variant="outline" onClick={() => setAsk(askCheck(true))}>It works</Button><Button id="bk-bad" size="sm" variant="outline" className="text-rose-700" onClick={() => setAsk(askCheck(false))}>It did not work</Button></>}>
          {!h.backupEvery ? <p className="text-sm text-slate-500">No backup is written down for this.</p> : <>
            <p className="flex flex-wrap items-center gap-2 text-sm text-slate-700">{wordFor(BACKUP_EVERY, h.backupEvery)}, checked every {h.backupCheckDays} day{h.backupCheckDays === 1 ? "" : "s"} <BackupBadge state={h.backupState} /></p>
            <ul className="divide-y text-sm">{h.checks.map((c) => <li key={c.checkId} className="py-2"><span className={c.worked ? "text-slate-800" : "font-medium text-rose-700"}>{fmtBusinessDate(c.date)}: {c.worked ? "it works" : "it did not work"}</span><span className="block break-words text-xs text-slate-500">{[c.staffName, c.note].filter(Boolean).join(", ")}</span></li>)}</ul></>}
        </Card>
        <HistoryCard lines={h.history} />
      </div>
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
      <HostingDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} hosting={h} onSaved={() => { setEditing(false); load() }} />
      <SellHostingDialog hosting={selling ? h : null} lookups={lookups} onClose={() => setSelling(false)} onSold={() => { setSelling(false); load(); loadSales() }} />
      <PayHostingDialog hostingId={paying ? id : null} onClose={() => setPaying(false)} onPaid={() => { setPaying(false); load() }} />
      <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} itemLabel={h.name} onConfirm={async () => { await deleteHosting(id); router.push("/generic-software/hosting") }} />
    </SoftwareShell>
  )
}
