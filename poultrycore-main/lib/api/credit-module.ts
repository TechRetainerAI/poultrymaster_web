/**
 * Customer credit is one feature on two company types (poultry 351-371, water
 * 424). The API routes and DTOs are identical -- only the route prefix and a
 * few loaders differ -- so the credit pages and dialogs call these instead of
 * a module's own client.
 */
import { getCustomers } from "@/lib/api"
import { getUserContext } from "@/lib/api/config"
import { listPoultryCashAccounts, type PoultryCashAccount } from "@/lib/api/poultry-finance"
import { listWaterCashAccounts, listWaterCustomers, listWaterSuppliers } from "@/lib/api/water"
import { getSuppliers } from "@/lib/api/supplier"
import { listCashAccounts as listLivestockCashAccounts, listCustomers as listLivestockCustomers } from "@/lib/api/livestock"
import { getCashAccounts as listGenericCashAccounts, getCustomers as listGenericCustomers, getSuppliers as listGenericSuppliers } from "@/lib/api/generic"

export type CreditModule = "Poultry" | "Water" | "Livestock"

/**
 * 449: SUPPLIER credit also runs on Generic (api/Generic/supplier-credits,
 * supplier-debts -- the same routes and shapes). Customer credit stays
 * Poultry / Water: Generic has its own customer credits page.
 */
export type SupplierCreditModule = CreditModule | "Generic"

/** 488: also used by the customer debt and Record customer payment controls. */
/** 592: livestock answers the poultry credit routes under api/Livestock. */
export function isLivestockCompany(): boolean {
  if (typeof window === "undefined") return false
  try { return localStorage.getItem("farmType") === "Livestock" } catch { return false }
}

export function isGenericCompany(): boolean {
  if (typeof window === "undefined") return false
  try { return localStorage.getItem("farmType") === "Generic" } catch { return false }
}

/** The route prefix for the supplier credit / debt calls. */
export function supplierCreditModule(): SupplierCreditModule {
  return isGenericCompany() ? "Generic" : creditModule()
}

/** The active company's module, from what the company switcher stores. */
export function creditModule(): CreditModule {
  if (typeof window === "undefined") return "Poultry"
  try {
    const t = localStorage.getItem("farmType")
    return t === "Water" ? "Water" : t === "Livestock" ? "Livestock" : "Poultry"
  } catch {
    return "Poultry"
  }
}

/** Cash accounts in the poultry shape (water ids mapped onto poultryCashAccountId). */
export async function listCreditCashAccounts(): Promise<PoultryCashAccount[]> {
  if (isGenericCompany()) {
    const rows = await listGenericCashAccounts()
    return rows.map((a) => ({
      poultryCashAccountId: a.genericCashAccountId,
      farmId: getUserContext().farmId ?? "",
      accountName: a.accountName,
      accountType: a.accountType,
      openingBalance: a.openingBalance,
      currentBalance: a.currentBalance,
      allowNegativeBalance: a.allowNegativeBalance,
      isActive: a.isActive,
      notes: a.notes ?? null,
    } as PoultryCashAccount))
  }
  if (isLivestockCompany()) {
    const rows = await listLivestockCashAccounts()
    return rows.map((a) => ({
      poultryCashAccountId: a.accountId,
      farmId: getUserContext().farmId ?? "",
      accountName: a.name,
      accountType: a.accountType,
      openingBalance: a.openingBalance,
      currentBalance: a.balance,
      allowNegativeBalance: a.allowNegative,
      isActive: a.isActive,
      notes: a.notes ?? null,
    } as PoultryCashAccount))
  }
  if (creditModule() === "Water") {
    const rows = await listWaterCashAccounts()
    return rows.map((a) => ({
      poultryCashAccountId: a.waterCashAccountId,
      farmId: a.farmId,
      accountName: a.accountName,
      accountType: a.accountType,
      openingBalance: a.openingBalance,
      currentBalance: a.currentBalance,
      allowNegativeBalance: a.allowNegativeBalance,
      isActive: a.isActive,
      notes: a.notes,
    }))
  }
  return listPoultryCashAccounts()
}

/** The company's customers as { id, name }, sorted by name. */
export async function listCreditCustomers(): Promise<{ id: number; name: string }[]> {
  let list: any[] = []
  if (isGenericCompany()) {
    // 488: Generic customers (Record customer debt / payment on Generic).
    list = (await listGenericCustomers()).map((c) => ({ id: c.genericCustomerId, name: c.customerName }))
  } else if (isLivestockCompany()) {
    list = (await listLivestockCustomers()).map((c) => ({ id: c.customerId, name: c.name }))
  } else if (creditModule() === "Water") {
    list = (await listWaterCustomers()).map((c) => ({ id: c.waterCustomerId, name: c.name }))
  } else {
    const { userId, farmId } = getUserContext()
    const r: any = await getCustomers(userId, farmId)
    const raw = (r?.success ? r.data : r) ?? []
    list = (Array.isArray(raw) ? raw : []).map((c: any) => ({
      id: Number(c.customerId ?? c.id), name: String(c.name ?? c.customerName ?? ""),
    }))
  }
  return list
    .filter((c) => c.id > 0 && c.name)
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Permission key for the active module, e.g. "customer-payments.create". */
export function creditPerm(key: string): string {
  if (isGenericCompany()) return `generic.${key}`
  // Livestock names its customer-payments key "payments" (page-catalog FIN).
  if (isLivestockCompany()) return `livestock.${key.replace(/^customer-payments\./, "payments.")}`
  return `${creditModule() === "Water" ? "water" : "poultry"}.${key}`
}

/** Where the credit pages link to, per module. */
export function creditRoutes() {
  if (isLivestockCompany()) return {
    balances: "/livestock-customer-balances",
    credits: "/livestock-customer-credits",
    customer: (_id: number) => "/livestock-customers",
  }
  const water = creditModule() === "Water"
  return {
    balances: water ? "/water-customer-balances" : "/customer-balances",
    credits: water ? "/water-customer-credits" : "/customer-credits",
    customer: (id: number) => (water ? "/water-customers" : `/customers/${id}`),
  }
}

/** The balances-client module name ("poultry" | "water"). */
export function creditBalanceModule(): "poultry" | "water" | "generic" | "livestock" {
  if (isGenericCompany()) return "generic"
  if (isLivestockCompany()) return "livestock"
  return creditModule() === "Water" ? "water" : "poultry"
}

/** The company's suppliers as { id, name }, sorted by name (426). */
export async function listCreditSuppliers(): Promise<{ id: number; name: string }[]> {
  let list: { id: number; name: string }[] = []
  if (isGenericCompany()) {
    list = (await listGenericSuppliers()).map((x) => ({ id: x.genericSupplierId, name: x.supplierName }))
  } else if (creditModule() === "Water") {
    list = (await listWaterSuppliers()).map((x) => ({ id: x.waterSupplierId, name: x.supplierName }))
  } else {
    const { userId, farmId } = getUserContext()
    const r = await getSuppliers(userId, farmId)
    list = (r?.data ?? []).map((x: any) => ({ id: Number(x.supplierId), name: String(x.name ?? "") }))
  }
  return list.filter((x) => x.id > 0 && x.name).sort((a, b) => a.name.localeCompare(b.name))
}

/** Supplier-side links, per module (426). */
export function supplierCreditRoutes() {
  if (isGenericCompany()) return { balances: "/generic-supplier-balances", credits: "/generic-supplier-credits" }
  if (isLivestockCompany()) return { balances: "/livestock-supplier-balances", credits: "/livestock-supplier-credits" }
  const water = creditModule() === "Water"
  return {
    balances: water ? "/water-supplier-balances" : "/supplier-balances",
    credits: water ? "/water-supplier-credits" : "/supplier-credits",
  }
}
