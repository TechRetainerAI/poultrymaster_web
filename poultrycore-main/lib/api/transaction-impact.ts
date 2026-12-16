// =============================================================================
// Transaction Impact Explorer -- API client (backend 628-634).
//
// One endpoint per question, all read-only:
//   types   which record types this user may explore in this company
//   search  the full Explorer page's transaction list
//   get     the impact of one record -- used by BOTH the drawer and the page,
//           so the two can never show different figures.
// =============================================================================

import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export type ImpactKind =
  | "header" | "direct" | "projected" | "related" | "position" | "audit" | "diagnostic" | "derived"
export type ImpactSection = "financial" | "inventory" | "operational" | "administrative"
export type ImpactDirection = "increase" | "decrease" | "none"
export type ImpactVerification =
  | "verified" | "partial" | "no_direct" | "expected_missing" | "unverifiable"
  | "historical_gap" | "projected" | "derived"

export interface ImpactEffect {
  kind: ImpactKind
  section: ImpactSection
  effect: string
  label: string | null
  amount: number | null
  quantity: number | null
  unit: string | null
  direction: ImpactDirection
  effectiveDate: string | null
  sourceType: string | null
  sourceId: string | null
  sourceRef: string | null
  relationship: string | null
  verification: ImpactVerification
  restricted: boolean
  sensitivity: string | null
  detail: string | null
  party: string | null
  status: string | null
  actor: string | null
  canOpenImpact: boolean
  seq: number
}

export interface ImpactHeader {
  family: string
  type: string
  typeLabel: string
  id: string
  reference: string | null
  description: string | null
  businessDate: string | null
  amount: number | null
  party: string | null
  status: string | null
  createdBy: string | null
  isProjection: boolean
}

export interface ImpactResult {
  farmId: string
  transaction: ImpactHeader
  asOf: string | null
  direct: ImpactEffect[]
  projected: ImpactEffect[]
  related: ImpactEffect[]
  positions: ImpactEffect[]
  audit: ImpactEffect[]
  diagnostics: ImpactEffect[]
  derived: ImpactEffect[]
  restrictedGroups: string[]
  verification: ImpactVerification
}

export interface ImpactType {
  type: string
  label: string
  resource: string
  section: string
}

export interface ImpactSearchRow {
  type: string
  typeLabel: string
  id: string
  reference: string | null
  businessDate: string | null
  description: string | null
  party: string | null
  amount: number | null
  status: string | null
}

export interface ImpactSearchResult {
  rows: ImpactSearchRow[]
  total: number
  page: number
  pageSize: number
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function normalizeEffect(r: any): ImpactEffect {
  return {
    kind: r?.kind ?? "direct",
    section: r?.section ?? "financial",
    effect: r?.effect ?? "",
    label: r?.label ?? null,
    amount: num(r?.amount),
    quantity: num(r?.quantity),
    unit: r?.unit ?? null,
    direction: r?.direction ?? "none",
    effectiveDate: r?.effectiveDate ?? null,
    sourceType: r?.sourceType ?? null,
    sourceId: r?.sourceId != null ? String(r.sourceId) : null,
    sourceRef: r?.sourceRef ?? null,
    relationship: r?.relationship ?? null,
    verification: r?.verification ?? "verified",
    restricted: !!r?.restricted,
    sensitivity: r?.sensitivity ?? null,
    detail: r?.detail ?? null,
    party: r?.party ?? null,
    status: r?.status ?? null,
    actor: r?.actor ?? null,
    canOpenImpact: !!r?.canOpenImpact,
    seq: Number(r?.seq ?? 0),
  }
}

export function normalizeImpact(raw: any): ImpactResult {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(normalizeEffect) : [])
  const t = raw?.transaction ?? {}
  return {
    farmId: raw?.farmId ?? "",
    asOf: raw?.asOf ?? null,
    transaction: {
      family: t.family ?? "",
      type: t.type ?? "",
      typeLabel: t.typeLabel ?? t.type ?? "",
      id: t.id != null ? String(t.id) : "",
      reference: t.reference ?? null,
      description: t.description ?? null,
      businessDate: t.businessDate ?? null,
      amount: num(t.amount),
      party: t.party ?? null,
      status: t.status ?? null,
      createdBy: t.createdBy ?? null,
      isProjection: !!t.isProjection,
    },
    direct: list(raw?.direct),
    projected: list(raw?.projected),
    related: list(raw?.related),
    positions: list(raw?.positions),
    audit: list(raw?.audit),
    diagnostics: list(raw?.diagnostics),
    derived: list(raw?.derived),
    restrictedGroups: Array.isArray(raw?.restrictedGroups) ? raw.restrictedGroups : [],
    verification: raw?.verification ?? "verified",
  }
}

async function getJson(path: string): Promise<any> {
  const res = await fetch(farmApiUrl(path), { method: "GET", headers: getAuthHeaders() })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    let message: string | null = null
    try { message = JSON.parse(text)?.message ?? null } catch { /* not JSON */ }
    throw new Error(message ?? explainHttpError("GET", path, res.status, text))
  }
  return res.json()
}

export async function getTransactionImpact(
  type: string, id: string | number, opts?: { asOf?: string | null; farmId?: string },
): Promise<ImpactResult> {
  const farmId = opts?.farmId ?? getUserContext().farmId ?? ""
  const qs = new URLSearchParams({ farmId })
  if (opts?.asOf) qs.append("asOf", opts.asOf)
  const path = `/transaction-impact/${encodeURIComponent(type)}/${encodeURIComponent(String(id))}?${qs}`
  return normalizeImpact(await getJson(path))
}

export async function getTransactionImpactTypes(farmId?: string): Promise<ImpactType[]> {
  const f = farmId ?? getUserContext().farmId ?? ""
  const raw = await getJson(`/transaction-impact/types?farmId=${encodeURIComponent(f)}`)
  return Array.isArray(raw) ? raw.map((t: any) => ({
    type: t.type ?? "", label: t.label ?? t.type ?? "", resource: t.resource ?? "", section: t.section ?? "",
  })) : []
}

export async function searchTransactions(q: {
  q?: string; type?: string; from?: string; to?: string; status?: string; page?: number; pageSize?: number; farmId?: string
}): Promise<ImpactSearchResult> {
  const farmId = q.farmId ?? getUserContext().farmId ?? ""
  const qs = new URLSearchParams({ farmId })
  if (q.q) qs.append("q", q.q)
  if (q.type) qs.append("type", q.type)
  if (q.from) qs.append("from", q.from)
  if (q.to) qs.append("to", q.to)
  if (q.status) qs.append("status", q.status)
  qs.append("page", String(q.page ?? 1))
  qs.append("pageSize", String(q.pageSize ?? 25))
  const raw = await getJson(`/transaction-impact/search?${qs}`)
  return {
    rows: Array.isArray(raw?.rows) ? raw.rows.map((r: any): ImpactSearchRow => ({
      type: r.type ?? "", typeLabel: r.typeLabel ?? r.type ?? "", id: r.id != null ? String(r.id) : "",
      reference: r.reference ?? null, businessDate: r.businessDate ?? null, description: r.description ?? null,
      party: r.party ?? null, amount: num(r.amount), status: r.status ?? null,
    })) : [],
    total: Number(raw?.total ?? 0),
    page: Number(raw?.page ?? 1),
    pageSize: Number(raw?.pageSize ?? 25),
  }
}
