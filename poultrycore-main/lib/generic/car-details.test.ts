import { describe, expect, it } from "vitest"
import { carDetails } from "@/lib/generic/car-actions"
import type { CarVehicleInput } from "@/lib/api/generic-cars"

const car = (p: Partial<CarVehicleInput>) => ({ vin: "3N1AB7AP8JY700007", make: "Nissan", model: "Sentra", condition: "GhanaUsed", acquisition: "TradeIn", ...p }) as CarVehicleInput

// 747: the seller's details and papers typed on the form were never sent, so the car's page showed them blank
describe("carDetails", () => {
  it("sends who gave us a trade-in car, and its papers", () => {
    const d = carDetails(car({ ownerName: " Ama ", ownerPhone: "0244", ownerGhanaCard: "GHA-1", hasVrc: true, roadworthyExpiry: "2027-05-01" }))
    expect(d.owner).toEqual({ name: "Ama", phone: "0244", ghanaCard: "GHA-1", address: null })
    expect(d.papers).toMatchObject({ hasVrc: true, hasTitle: false, roadworthyExpiry: "2027-05-01" })
  })
  it("sends the seller of a car bought locally, and nothing for an import", () => {
    expect(carDetails(car({ acquisition: "LocalPurchase", ownerName: "Kofi" })).owner?.name).toBe("Kofi")
    expect(carDetails(car({ acquisition: "Import", ownerName: "Kofi" })).owner).toBeUndefined()
  })
})
