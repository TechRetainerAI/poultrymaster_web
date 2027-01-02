"use client"

import { usePermissions } from "@/hooks/use-permissions"
import { useGenericModules } from "@/hooks/use-generic-modules"

/**
 * May this person start an ordinary Generic sale ("New sale")? It needs "Sales"
 * with create. In a car dealership the cars are stock items the New sale page can
 * list, so there it needs "Point of Sale" too, like the Sell button on a car
 * (tester R22). Until the business type is known the stricter rule applies, so
 * the button never flashes up for someone who should not have it.
 */
export function useCanStartSale(): boolean {
  const { can, canOpen } = usePermissions()
  const modules = useGenericModules()
  if (!can("generic.sales.create")) return false
  return (!modules.isLoading && modules.industry !== "CarDealership") || canOpen("/generic-cars/sell")
}
