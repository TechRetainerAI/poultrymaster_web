import { describe, expect, it } from "vitest"
import { carSellCheck } from "./car-sell-check"

const base = { status: "Available", sale: null, ownership: "Owned", stockOwnership: "Owned", physical: "InStock", availability: "Available",
  sellable: true, reservation: null, linked: true, inStock: 1, missingDocs: [] } as any

describe("carSellCheck", () => {
  it("an available car in the yard can be sold", () => {
    expect(carSellCheck(base)).toMatchObject({ canSell: true, blocks: [] })
  })
  it("an in-transit car says why and which stages can sell", () => {
    const c = carSellCheck({ ...base, status: "InTransit", physical: "InTransit", sellable: false })
    expect(c.canSell).toBe(false)
    expect(c.blocks[0]).toContain("still In transit")
    expect(c.blocks[0]).toContain("Received, In prep / repairs or Available on lot")
  })
  it("follows the dealership's own sell stages", () => {
    const c = carSellCheck({ ...base, status: "Received", sellable: false }, ["Available"])
    expect(c.blocks[0]).toContain("once it is Available on lot")
  })
  it("lists unavailable and not-in-yard together", () => {
    const c = carSellCheck({ ...base, physical: "AtPort", availability: "Unavailable", sellable: false })
    expect(c.blocks).toHaveLength(2)
  })
  it("a sold car shows no reasons", () => {
    expect(carSellCheck({ ...base, status: "SoldPendingDvla", sellable: false })).toMatchObject({ canSell: false, sold: true, blocks: [] })
  })
  it("a car that was sold and came back can be sold again, though its old sale is on record", () => {
    expect(carSellCheck({ ...base, sale: { genericSaleId: 1 } })).toMatchObject({ canSell: true, sold: false })
    expect(carSellCheck({ ...base, sale: { genericSaleId: 1 }, linked: false }).sold).toBe(true)
  })
  it("a reserved car with its reservation can be sold to that customer", () => {
    expect(carSellCheck({ ...base, status: "Reserved", sellable: false, reservation: { reservationId: 1 } }).canSell).toBe(true)
  })
  it("a consignment car is sent to Consignment", () => {
    const c = carSellCheck({ ...base, ownership: "Consignment" })
    expect(c.canSell).toBe(false); expect(c.blocks[0]).toContain("Consignment")
  })
  it("missing documents are a note, not a block", () => {
    const c = carSellCheck({ ...base, status: "InTransit", sellable: false, missingDocs: ["Bill of lading"] })
    expect(c.notes[0]).toContain("Bill of lading")
  })
})
