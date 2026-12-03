import { describe, expect, it } from "vitest"
import { isAdministrableCategory, isHealthStockCategory, planTone, splitQuantity, stateTone } from "./medications"

describe("splitQuantity", () => {
  it("splits by percent and keeps the whole", () => {
    const parts = splitQuantity(5000, [
      { flockId: 1, birds: 10, percent: 60 },
      { flockId: 2, birds: 10, percent: 40 },
    ], "Percent")
    expect(parts).toEqual([{ flockId: 1, quantity: 3000 }, { flockId: 2, quantity: 2000 }])
  })

  it("splits by birds", () => {
    const parts = splitQuantity(100, [{ flockId: 1, birds: 4900 }, { flockId: 2, birds: 1000 }, { flockId: 3, birds: 100 }], "ByBirds")
    expect(parts.reduce((a, p) => a + p.quantity, 0)).toBeCloseTo(100, 10)
    expect(parts[0].quantity).toBeGreaterThan(parts[1].quantity)
  })

  it("puts the rounding remainder on the largest share", () => {
    const parts = splitQuantity(1, [{ flockId: 1, birds: 1 }, { flockId: 2, birds: 1 }, { flockId: 3, birds: 1 }], "Equally")
    const sum = parts.reduce((a, p) => a + p.quantity, 0)
    expect(Math.round(sum * 10000) / 10000).toBe(1)
  })

  it("gives zeros when there is nothing to split by", () => {
    expect(splitQuantity(10, [{ flockId: 1, birds: 0 }], "ByBirds")).toEqual([{ flockId: 1, quantity: 0 }])
    expect(splitQuantity(0, [{ flockId: 1, birds: 5 }], "ByBirds")).toEqual([{ flockId: 1, quantity: 0 }])
  })
})

describe("categories", () => {
  it("knows what can be given to birds", () => {
    expect(isAdministrableCategory("Medication")).toBe(true)
    expect(isAdministrableCategory("Vaccine")).toBe(true)
    expect(isAdministrableCategory("Supplement")).toBe(true)
    expect(isAdministrableCategory("Disinfectant")).toBe(false)
    expect(isHealthStockCategory("Disinfectant")).toBe(true)
    expect(isHealthStockCategory("FeedIngredient")).toBe(false)
  })
})

describe("tones", () => {
  it("maps states", () => {
    expect(stateTone("Expired")).toBe("bad")
    expect(stateTone("Expiring soon")).toBe("warn")
    expect(planTone("Overdue")).toBe("bad")
    expect(planTone("Due")).toBe("warn")
  })
})
