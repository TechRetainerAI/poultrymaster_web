// Car dealership: what is still open on a consignment or an ended reservation (748).
// A row stays in the default list while money is owed either way, even after the car went back or was cancelled.

import type { CarConsignment, CarReservation } from "@/lib/api/generic-car-dealer"

type Consignment = Pick<CarConsignment, "status" | "ownerStillOwed" | "buyerStillOwes" | "ownerCostsDue" | "ownerBill">
type Reservation = Pick<CarReservation, "status" | "depositLeft" | "refundedAmount" | "refundAccount" | "retainedAmount" | "retainedReceipt">

/** Costs charged to the owner that they have not paid: not yet recovered or billed, plus what is unpaid on the bill. */
export const ownerOwesUs = (c: Consignment) => (c.ownerCostsDue ?? 0) + (c.ownerBill?.balance ?? 0)

export const consignmentIsOpen = (c: Consignment) =>
  c.status === "Active" || c.status === "Sold" || ownerOwesUs(c) > 0 || (c.ownerStillOwed ?? 0) > 0 || (c.buyerStillOwes ?? 0) > 0

export const reservationIsOpen = (r: Pick<Reservation, "status" | "depositLeft">) => r.status === "Active" || (r.depositLeft ?? 0) > 0

/** Where the deposit of an ended reservation went, one line each. */
export function depositSplit(r: Reservation, fmt: (n: number) => string) {
  const out: { key: "refunded" | "retained" | "left"; text: string }[] = []
  if ((r.refundedAmount ?? 0) > 0) out.push({ key: "refunded", text: `${fmt(r.refundedAmount ?? 0)} refunded${r.refundAccount ? ` from ${r.refundAccount}` : ""}` })
  if ((r.retainedAmount ?? 0) > 0) out.push({ key: "retained", text: `${fmt(r.retainedAmount ?? 0)} kept by us${r.retainedReceipt ? ` (${r.retainedReceipt})` : ""}` })
  if (r.status !== "Active" && (r.depositLeft ?? 0) > 0) out.push({ key: "left", text: `${fmt(r.depositLeft)} left as their credit` })
  return out
}
