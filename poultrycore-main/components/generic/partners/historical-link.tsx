"use client"

// Link older Owner Money entries to partners. Nothing is reposted: the cash
// and the entry stay exactly as they are; only "whose money was this" is set.

import { useEffect, useMemo, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { getLinkCandidates, linkOwnerEntries, type LinkCandidate, type Partner, type PartnerMovement } from "@/lib/api/generic-partners"
import { KIND_LABELS } from "@/lib/generic/partner-math"
import { PartnerSelect, usePartnerAccess } from "./shared"

export function HistoricalLinkView({ partners, onChanged }: { partners: Partner[]; onChanged?: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [type, setType] = useState("All")
  const [linked, setLinked] = useState<"unlinked" | "linked" | "all">("unlinked")
  const [rows, setRows] = useState<LinkCandidate[]>([])
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [pid, setPid] = useState<number | null>(null)
  const [draw, setDraw] = useState<PartnerMovement>("CapitalWithdrawal")
  const [reason, setReason] = useState("")
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = () => getLinkCandidates({ from: from || undefined, to: to || undefined, entryType: type, linked }).then((r) => { setRows(r); setSel(new Set()) })
    .catch((e) => toast({ title: "Could not load Owner Money", description: e?.message ?? String(e), variant: "destructive" }))
  useEffect(() => { load() }, [from, to, type, linked]) // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = rows.filter((r) => sel.has(r.entryId))
  const relinks = chosen.filter((r) => r.partnerId != null && r.partnerId !== pid)
  const inTotal = chosen.filter((r) => r.entryType === "Contribution").reduce((s, r) => s + r.amount, 0)
  const outTotal = chosen.filter((r) => r.entryType === "Draw").reduce((s, r) => s + r.amount, 0)
  // Money in can only be a capital contribution; the draw types apply to money out only.
  const hasIn = chosen.some((r) => r.entryType === "Contribution")
  const hasOut = chosen.some((r) => r.entryType === "Draw")
  const partnerName = useMemo(() => partners.find((p) => p.partnerId === pid)?.name, [partners, pid])
  const apply = async () => {
    setBusy(true)
    try {
      const r = await linkOwnerEntries({ entryIds: chosen.map((c) => c.entryId), partnerId: pid, drawMovement: draw, reason: reason || undefined })
      toast({ title: `${r.changed} entr${r.changed === 1 ? "y" : "ies"} updated`, description: "No cash was reposted." })
      setPreview(false); setReason(""); load(); onChanged?.()
    } catch (e: any) { toast({ title: "Could not link", description: e?.message ?? String(e), variant: "destructive" }) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">Older Owner Money is not assumed to belong to anyone. Pick entries, choose the partner, preview, then apply. Every change is logged; an entry already linked needs a reason to move.</p>
      <div className="flex flex-wrap items-end gap-2 rounded border bg-white p-2">
        <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /></div>
        <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></div>
        <Select value={type} onValueChange={setType}><SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="All">Money in and out</SelectItem><SelectItem value="Contribution">Contributions</SelectItem><SelectItem value="Draw">Draws</SelectItem></SelectContent></Select>
        <Select value={linked} onValueChange={(v) => setLinked(v as any)}><SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="unlinked">Not linked yet</SelectItem><SelectItem value="linked">Already linked</SelectItem><SelectItem value="all">All</SelectItem></SelectContent></Select>
      </div>
      <div className="rounded border bg-white overflow-x-auto max-h-[50vh]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8"><Checkbox checked={rows.length > 0 && sel.size === rows.filter((r) => !r.inDistribution).length} onCheckedChange={(v) => setSel(v ? new Set(rows.filter((r) => !r.inDistribution).map((r) => r.entryId)) : new Set())} /></TableHead>
              <TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Owner name on entry</TableHead><TableHead>Reference</TableHead><TableHead>Projects</TableHead><TableHead>Now linked to</TableHead><TableHead className="text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-slate-500 py-6">No Owner Money entries for this filter.</TableCell></TableRow>}
            {rows.map((r) => (
              <TableRow key={r.entryId}>
                <TableCell><Checkbox disabled={r.inDistribution} checked={sel.has(r.entryId)} onCheckedChange={(v) => setSel((s) => { const n = new Set(s); v ? n.add(r.entryId) : n.delete(r.entryId); return n })} /></TableCell>
                <TableCell className="whitespace-nowrap">{r.date}</TableCell><TableCell>{r.entryType}</TableCell><TableCell>{r.ownerName ?? "—"}</TableCell>
                <TableCell className="text-xs">{r.reference ?? `OM-${r.entryId}`}</TableCell>
                <TableCell className="text-xs">{r.projects.length ? r.projects.map((p) => p.label).join(", ") : "General"}</TableCell>
                <TableCell className="text-xs">{r.partnerName ? `${r.partnerName} · ${KIND_LABELS[r.movement ?? ""] ?? r.movement}` : "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(r.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {access.recordCapital && (
        <div className="flex flex-wrap items-end gap-2 rounded border bg-white p-2">
          <div className="w-64 space-y-1"><Label className="text-xs">Assign to</Label><PartnerSelect partners={partners} value={pid} onChange={setPid} allowAll="Nobody (unlink)" includeExited /></div>
          {hasIn && (
            <div className="space-y-1"><Label className="text-xs">Money in recorded as</Label>
              <div className="h-9 w-52 rounded-md border bg-slate-50 px-3 text-sm leading-9 text-slate-700">{KIND_LABELS.Contribution}</div></div>
          )}
          {hasOut && (
            <div className="space-y-1"><Label className="text-xs">Money out (withdrawal) recorded as</Label>
              <Select value={draw} onValueChange={(v) => setDraw(v as PartnerMovement)}><SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
                <SelectContent>{(["CapitalWithdrawal", "ProfitDistribution", "Drawing", "Settlement"] as const).map((m) => <SelectItem key={m} value={m}>{KIND_LABELS[m]}</SelectItem>)}</SelectContent></Select></div>
          )}
          <div className="flex-1 min-w-48 space-y-1"><Label className="text-xs">Reason {relinks.length ? "*" : "(optional)"}</Label><Input value={reason} onChange={(e) => setReason(e.target.value)} /></div>
          <Button disabled={chosen.length === 0} onClick={() => setPreview(true)}>Preview ({chosen.length})</Button>
        </div>
      )}
      {preview && (
        <div className="rounded border border-sky-300 bg-sky-50 p-3 text-sm space-y-2">
          <div><b>{chosen.length}</b> entries → <b>{pid ? partnerName : "unlinked"}</b>: {hasIn && <>money in {fmt(inTotal)} (as {KIND_LABELS.Contribution})</>}{hasIn && hasOut && ", "}{hasOut && <>money out {fmt(outTotal)} (as {KIND_LABELS[draw]})</>}.</div>
          {relinks.length > 0 && <div className="text-amber-800">{relinks.length} of them already belong to another partner and will be moved.</div>}
          <div className="text-xs text-slate-600">Cash balances, Cash Flow and the P&amp;L do not change. Entries dated on or before a partner's opening-balance cutoff will be refused (already in that balance).</div>
          <div className="flex gap-2"><Button variant="outline" onClick={() => setPreview(false)}>Back</Button><Button onClick={apply} disabled={busy || (relinks.length > 0 && !reason.trim())}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Apply</Button></div>
        </div>
      )}
    </div>
  )
}
