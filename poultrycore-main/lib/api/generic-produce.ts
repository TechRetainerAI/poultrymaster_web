import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export interface ProduceHarvest { id: number; farmid: string; producename?: string | null; variety?: string | null; harvestdate: string; quantity: number; unit: string; qualitygrade: string; farmername?: string | null; farmlocation?: string | null; costperunit: number; totalcost: number; notes?: string | null; createdby?: string | null; createdat: string }
export interface ProduceMarketPrice { id: number; farmid: string; producename?: string | null; variety?: string | null; marketname?: string | null; priceperunit: number; unit: string; pricedate: string; source?: string | null; notes?: string | null; createdat: string }
export interface ProduceSpoilage { id: number; farmid: string; producename?: string | null; quantity: number; unit: string; reason: string; estimatedloss: number; spoilagedate: string; notes?: string | null; createdby?: string | null; createdat: string }
export interface ProduceDashboard { thisMonthHarvest: number; harvestValue: number; activeProduce: number; spoilageThisMonth: number; spoilageLoss: number; latestMarketPrices: number; topProduce?: string | null; avgPricePerKg: number }
export interface ProduceReport { harvestByProduce: Array<{ producename: string; qty: number; cost: number }>; spoilageByReason: Array<{ reason: string; qty: number; loss: number }> }

function base() { const { farmId } = getUserContext(); return `/generic-company/${encodeURIComponent(farmId)}/produce` }
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext(); const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }) })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) { const text = await r.text().catch(() => ""); throw new Error(explainHttpError(method, endpoint, r.status, text)) }
  const txt = await r.text(); return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

export const getHarvests = () => send<ProduceHarvest[]>("GET", "/harvest")
export const createHarvest = (d: Partial<ProduceHarvest>) => send<{ id: number }>("POST", "/harvest", d)
export const updateHarvest = (id: number, d: Partial<ProduceHarvest>) => send<void>("PUT", `/harvest/${id}`, d)
export const deleteHarvest = (id: number) => send<void>("DELETE", `/harvest/${id}`)
export const getMarketPrices = () => send<ProduceMarketPrice[]>("GET", "/marketprices")
export const createMarketPrice = (d: Partial<ProduceMarketPrice>) => send<{ id: number }>("POST", "/marketprices", d)
export const updateMarketPrice = (id: number, d: Partial<ProduceMarketPrice>) => send<void>("PUT", `/marketprices/${id}`, d)
export const deleteMarketPrice = (id: number) => send<void>("DELETE", `/marketprices/${id}`)
export const getSpoilage = () => send<ProduceSpoilage[]>("GET", "/spoilage")
export const createSpoilage = (d: Partial<ProduceSpoilage>) => send<{ id: number }>("POST", "/spoilage", d)
export const updateSpoilage = (id: number, d: Partial<ProduceSpoilage>) => send<void>("PUT", `/spoilage/${id}`, d)
export const deleteSpoilage = (id: number) => send<void>("DELETE", `/spoilage/${id}`)
export const getProduceDashboard = () => send<ProduceDashboard>("GET", "/dashboard")
export const getProduceReport = (from: string, to: string) => send<ProduceReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
