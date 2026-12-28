// Why a car cannot be sold yet, in plain words (Report 64 Part 8).
// The car's page used to show "Sell this car" for any car still in stock (even one In transit), while the
// Car sales counter and the server (fngenericcar_assertsellable, migration 725) only sell a car whose stage is
// in Dealership settings → "sell stages" (default Received, In prep, Available), that is in the yard and not
// marked unavailable. This mirrors that rule so the page can say what is missing instead of a dead button.
import type { CarVehicle } from "@/lib/api/generic-cars"
import { STATUSES, labelOf } from "@/lib/generic/cars"

/** The server's default when Dealership settings has no sell stages (724: fngenericcar_setting). */
export const DEFAULT_SELL_STAGES = ["Received", "InPrep", "Available"]

const stage = (s: string) => labelOf(STATUSES, s as never)
const listOf = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`)
const SOLD = ["SoldPendingDvla", "Delivered"]

/**
 * Sold now? A car that was sold and came back (a trade-in, or bought again) keeps its old sale on record,
 * so for a car connected to stock its stage decides, as on the server (fngenericcar_issold). An older
 * car that is not connected has only its sale to go by.
 */
export const isSoldNow = (car: Pick<CarVehicle, "status" | "sale" | "linked">) => SOLD.includes(car.status) || (!!car.sale && !car.linked)

export interface SellCheck {
  /** True: show "Sell this car" (the counter will accept it). */
  canSell: boolean
  /** Sold already: the page shows the sale instead of a reason list. */
  sold: boolean
  /** Each thing that stops the sale now, with what to do about it. Empty when canSell. */
  blocks: string[]
  /** Not a block for the sale, but needed before the car is handed over. */
  notes: string[]
}

export function carSellCheck(
  car: Pick<CarVehicle, "status" | "sale" | "ownership" | "stockOwnership" | "physical" | "availability" | "sellable"
    | "reservation" | "linked" | "inStock" | "missingDocs">,
  sellStages?: string[] | null,
): SellCheck {
  const stages = sellStages?.length ? sellStages : DEFAULT_SELL_STAGES
  const notes = (car.missingDocs ?? []).length ? [`Before the car is released to the buyer, these documents are still needed: ${car.missingDocs!.join(", ")}.`] : []
  const sold = isSoldNow(car)
  if (sold) return { canSell: false, sold: true, blocks: [], notes: [] }

  const blocks: string[] = []
  if (car.ownership === "Consignment") {
    blocks.push("This is an owner's car (consignment). Sell it from Consignment, so the owner's share is worked out.")
  } else if (car.status === "Draft") {
    blocks.push("The car is on a draft purchase. Approve the purchase first.")
  } else if (["Withdrawn", "Returned", "WrittenOff"].includes(car.status)) {
    blocks.push(`The car is ${stage(car.status)}. ${car.status === "WrittenOff" ? "A written-off car cannot be sold." : "It is no longer in stock, so it cannot be sold."}`)
  } else if (car.status === "Reserved") {
    if (!car.reservation) blocks.push("The car is reserved, but the reservation could not be found. Open Reservations and check it.")
  } else if (!stages.includes(car.status)) {
    blocks.push(`The car is still ${stage(car.status)}. A car can be sold once it is ${listOf(stages.map(stage))}. `
      + "When it arrives, use Move stage above (the stages you can sell from are set in Dealership settings).")
  }
  if (!blocks.length && car.status !== "Reserved") {
    if (car.linked && car.physical && car.physical !== "InStock") blocks.push(`The car is not in the yard yet (${car.physical.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}).`)
    if (car.availability === "Unavailable") blocks.push("The car is marked unavailable. Make it available again first.")
    if (!car.linked && (car.inStock ?? 1) < 1) blocks.push("The car shows no stock. Check its purchase was approved.")
  }
  // the server's own answer wins when it has one: a car it calls sellable is sellable
  const serverSays = car.sellable === true || (car.status === "Reserved" && !!car.reservation)
  const canSell = car.ownership !== "Consignment" && (car.sellable === undefined ? blocks.length === 0 : serverSays)
  if (!canSell && blocks.length === 0) blocks.push("The car cannot be sold right now. Open the Car sales counter to see the cars that can be sold.")
  return { canSell, sold: false, blocks: canSell ? [] : blocks, notes }
}
