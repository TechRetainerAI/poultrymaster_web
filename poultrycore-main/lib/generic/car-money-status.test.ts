import { describe, expect, it } from "vitest"
import { consignmentIsOpen, depositSplit, ownerOwesUs, reservationIsOpen } from "./car-money-status"

const con = { status: "Returned", ownerStillOwed: 0, buyerStillOwes: 0, ownerCostsDue: 0, ownerBill: null }
const bill = (balance: number) => ({ saleId: 1, receiptNumber: "VSC-0001", total: 700, balance })

describe("car money status", () => {
  it("keeps a returned consignment open until the owner's bill is paid", () => {
    expect(ownerOwesUs({ ...con, status: "Active", ownerCostsDue: 700 })).toBe(700)
    expect(consignmentIsOpen({ ...con, ownerBill: bill(700) })).toBe(true)
    expect(consignmentIsOpen({ ...con, ownerBill: bill(0) })).toBe(false)
    expect(consignmentIsOpen({ ...con, status: "Settled" })).toBe(false)
    expect(consignmentIsOpen({ ...con, status: "Settled", buyerStillOwes: 5 })).toBe(true)
  })
  it("keeps a cancelled reservation open while its deposit is left", () => {
    expect(reservationIsOpen({ status: "Cancelled", depositLeft: 1000 })).toBe(true)
    expect(reservationIsOpen({ status: "Cancelled", depositLeft: 0 })).toBe(false)
    expect(reservationIsOpen({ status: "Active", depositLeft: 0 })).toBe(true)
  })
  it("shows how a deposit was split", () => {
    const f = (n: number) => `GHC ${n}`
    expect(depositSplit({ status: "Cancelled", depositLeft: 0, refundedAmount: 3000, refundAccount: "Bank Account", retainedAmount: 2000, retainedReceipt: "VSF-0001" }, f).map((x) => x.text))
      .toEqual(["GHC 3000 refunded from Bank Account", "GHC 2000 kept by us (VSF-0001)"])
    expect(depositSplit({ status: "Active", depositLeft: 500 }, f)).toEqual([])
  })
})
