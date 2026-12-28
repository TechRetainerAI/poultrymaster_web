"use client"

// Pieces shared by the hosting, outage, overview, product, client and ticket pages (migration 739).

import { useEffect, useState } from "react"
import Link from "next/link"
import { Card, fmtMoment, Pill, useSoftwareRights } from "@/components/generic/software/software-shell"
import { IncompleteMark } from "@/components/generic/software/quick-add"
import { hostingGaps } from "@/lib/generic/software-quick-add"
import { getRunning, type Hosting, type Outage, type Running } from "@/lib/api/generic-software-running"
import { BACKUP_STATE, HOSTING_STATE, hostingKindName, longText, outageStageOf, perWord, renewText, SERIOUSNESS, uptimeText, uptimeTone, type BackupState, type HostingState, type OutageStage, type Seriousness } from "@/lib/generic/software-running"
import { fmtMoney } from "@/lib/currency"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export const HostingBadge = ({ state }: { state: HostingState }) => <Pill tone={HOSTING_STATE[state].tone}>{HOSTING_STATE[state].label}</Pill>
export const BackupBadge = ({ state }: { state: BackupState }) => (state === "None" ? null : <Pill tone={BACKUP_STATE[state].tone}>{BACKUP_STATE[state].label}</Pill>)
export const SeriousBadge = ({ s }: { s: Seriousness }) => <Pill tone={SERIOUSNESS[s].tone}>{SERIOUSNESS[s].label}</Pill>
export const OutageBadge = ({ stage }: { stage: OutageStage }) => <Pill tone={outageStageOf(stage).tone}>{outageStageOf(stage).label}</Pill>

/** "GHS 120 a year", or in the provider's own money: "USD 12 a month" */
export const priceText = (h: Pick<Hosting, "price" | "currency" | "per">) => h.price == null ? (h.per === "Usage" ? "Paid by use" : "No price yet") : `${h.currency ? `${h.currency} ${h.price.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : fmtMoney(h.price)} ${perWord(h.per)}`
export const renewalText = (h: Pick<Hosting, "renewalDate" | "daysLeft" | "renewsItself">) => h.renewalDate ? `${h.renewsItself ? "Renews by itself" : "Renew by"} ${fmtBusinessDate(h.renewalDate)}, ${renewText(h.daysLeft)}` : "No renewal date"

export function HostingRows({ list, empty, end }: { list: Hosting[]; empty: string; end?: (h: Hosting) => React.ReactNode }) {
  if (list.length === 0) return <p className="text-sm text-slate-500">{empty}</p>
  return (
    <ul className="divide-y">{list.map((h) => (
      <li key={h.hostingId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
        <span className="min-w-[180px] flex-1">
          <Link href={`/generic-software/hosting/${h.hostingId}`} className="break-words font-medium text-violet-700 hover:underline">{h.name}</Link> <IncompleteMark gaps={hostingGaps(h)} />
          <span className="block text-xs text-slate-500">{[hostingKindName(h.kind), h.provider, h.productName, h.customerName, h.staffName ?? "Nobody looks after it", h.forSale && `for sale${h.sellPrice != null ? ` at ${fmtMoney(h.sellPrice)}` : ""}`].filter(Boolean).join(", ")}</span>
          {!h.endedOn && <span className={cn("block text-xs", h.state === "Late" ? "font-medium text-rose-700" : h.state === "Soon" ? "text-amber-800" : "text-slate-500")}>{renewalText(h)}</span>}
        </span>
        <span className="tabular-nums text-slate-700">{priceText(h)}</span>
        {(h.backupState === "Late" || h.backupState === "Failed" || h.backupState === "Never") && <BackupBadge state={h.backupState} />}
        <HostingBadge state={h.state} />{end?.(h)}
      </li>))}</ul>
  )
}

export function OutageRows({ list, empty }: { list: Outage[]; empty: string }) {
  if (list.length === 0) return <p className="text-sm text-slate-500">{empty}</p>
  return (
    <ul className="divide-y">{list.map((o) => (
      <li key={o.outageId}><Link href={`/generic-software/outages/${o.outageId}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm hover:bg-slate-50">
        <span className="font-medium text-violet-700">{o.number}</span>
        <span className="min-w-[180px] flex-1"><span className="break-words text-slate-900">{o.title}</span>
          <span className="block text-xs text-slate-500">{[o.products.map((p) => p.name).join(", ") || o.hostingName, fmtMoment(o.startedAt), o.endedAt ? `lasted ${longText(o.minutes)}` : `for ${longText(o.minutes)} now`, `${o.clients} customer${o.clients === 1 ? "" : "s"}`].filter(Boolean).join(", ")}</span></span>
        <SeriousBadge s={o.seriousness} /><OutageBadge stage={o.stage} />
      </Link></li>))}</ul>
  )
}

/** Outages, uptime and running services on a product, client or ticket page. Says nothing when there is nothing. */
export function RunningCard({ kind, id }: { kind: "product" | "client" | "ticket"; id: number }) {
  const rights = useSoftwareRights()
  const [r, setR] = useState<Running | null>(null)
  useEffect(() => { if (rights.seeClients) getRunning(kind, id).then(setR).catch(() => setR(null)) }, [kind, id, rights.seeClients])
  if (!r || (kind !== "product" && r.outages.length + r.services.length === 0)) return null
  return (
    <Card title={kind === "ticket" ? "Outage" : "Uptime, outages and services"}>
      {r.uptime.length > 0 && <div className="flex flex-wrap gap-6">{r.uptime.map((m) => (
        <div key={m.month}><p className="text-xs text-slate-500">{fmtBusinessDate(m.month, { month: "long", year: "numeric" })}</p><p className={cn("text-lg font-semibold tabular-nums", uptimeTone(m.percent))}>{uptimeText(m.percent)}</p><p className="text-xs text-slate-500">{m.downMinutes > 0 ? `${longText(m.downMinutes)} down` : m.percent == null ? "" : "never down"}</p></div>))}</div>}
      {(kind !== "client" || r.outages.length > 0) && <OutageRows list={r.outages} empty="No outages." />}
      {r.services.length > 0 && <div><p className="text-xs font-medium text-slate-600">Hosting and services</p><ul className="text-sm">{r.services.map((s) => (
        <li key={s.hostingId} className="py-1">{rights.seeCosts ? <Link className="text-violet-700 hover:underline" href={`/generic-software/hosting/${s.hostingId}`}>{s.name}</Link> : s.name}<span className="text-slate-500">, {hostingKindName(s.kind).toLowerCase()}{s.renewalDate ? `, renews ${fmtBusinessDate(s.renewalDate)}` : ""}</span></li>))}</ul></div>}
    </Card>
  )
}
