import { describe, expect, it } from "vitest"
import {
  baleOutlook, buildGrid, defaultSizeScale, parseColours, priceFloor, priceProblem, shareBaleCost,
  sizesFor, subtypesFor, unitFor, variantName,
} from "./clothing"

describe("shareBaleCost (same rule as spgenericclothingbale_open)", () => {
  it("shares by selling price: 900 over 20 x 25 and 10 x 10", () => {
    expect(shareBaleCost(900, [{ quantity: 20, sellingPrice: 25 }, { quantity: 10, sellingPrice: 10 }], "BySellingPrice"))
      .toEqual([37.5, 15])
  })
  it("shares equally", () => {
    expect(shareBaleCost(900, [{ quantity: 20, sellingPrice: 25 }, { quantity: 10, sellingPrice: 10 }], "Equal"))
      .toEqual([30, 30])
  })
  it("falls back to equal when no prices are known", () => {
    expect(shareBaleCost(100, [{ quantity: 4, sellingPrice: 0 }], "BySellingPrice")).toEqual([25])
  })
  it("gives nothing when there are no pieces", () => {
    expect(shareBaleCost(100, [{ quantity: 0, sellingPrice: 5 }], "Equal")).toEqual([0])
  })
  it("the shares add back up to the bale cost", () => {
    const lines = [{ quantity: 7, sellingPrice: 30 }, { quantity: 13, sellingPrice: 12 }, { quantity: 5, sellingPrice: 50 }]
    const each = shareBaleCost(1000, lines, "BySellingPrice")
    expect(each.reduce((s, u, i) => s + u * lines[i].quantity, 0)).toBeCloseTo(1000, 1)
  })
})

describe("baleOutlook", () => {
  it("adds up pieces, value and profit", () => {
    expect(baleOutlook(900, [{ quantity: 20, sellingPrice: 25 }, { quantity: 10, sellingPrice: 10 }]))
      .toEqual({ pieces: 30, value: 600, profit: -300, costPerPiece: 30 })
  })
})

describe("price floor at the till", () => {
  const item = { productName: "Jeans W32", costPrice: 60, minimumPrice: 90 }
  it("uses the item's lowest price first", () => {
    expect(priceFloor(item, true)).toBe(90)
    expect(priceProblem(85, item, true)).toMatch(/lowest price/)
    expect(priceProblem(90, item, true)).toBeNull()
  })
  it("uses the cost price when the shop does not sell below cost", () => {
    const noMin = { ...item, minimumPrice: null }
    expect(priceFloor(noMin, false)).toBe(60)
    expect(priceProblem(59, noMin, false)).toMatch(/cost price/)
    expect(priceFloor(noMin, true)).toBeNull()
    expect(priceProblem(1, noMin, true)).toBeNull()
  })
})

describe("sizes, subtypes and units", () => {
  it("picks the size scale from department and who it is for", () => {
    expect(defaultSizeScale("Footwear", "Men")).toBe("AdultShoe")
    expect(defaultSizeScale("SlippersSandals", "KidsYouth")).toBe("KidsShoe")
    expect(defaultSizeScale("KidsBaby", "BabyInfant")).toBe("Baby")
    expect(defaultSizeScale("Clothing", "UnisexKids")).toBe("Kids")
    expect(defaultSizeScale("Clothing", "Men", "Jeans")).toBe("Waist")
    expect(defaultSizeScale("Clothing", "Women", "Dresses & Skirts")).toBe("AdultLetter")
    expect(defaultSizeScale("Accessories", null)).toBe("Accessory")
  })
  it("has the baby and shoe sizes", () => {
    expect(sizesFor("Baby")).toContain("Newborn (NB)")
    expect(sizesFor("Baby")).toContain("12-18M")
    expect(sizesFor("AdultShoe")[0]).toBe("EU 35")
    expect(sizesFor("nope")).toEqual([])
  })
  it("offers footwear subtypes for footwear", () => {
    expect(subtypesFor("Footwear")).toContain("Sneakers & Trainers")
    expect(subtypesFor("Clothing")).toContain("Jeans")
    expect(subtypesFor("Accessories")).toContain("Belts")
  })
  it("counts footwear in pairs", () => {
    expect(unitFor("Footwear")).toBe("pair")
    expect(unitFor("SlippersSandals")).toBe("pair")
    expect(unitFor("Clothing")).toBe("piece")
  })
})

describe("names and grids", () => {
  it("names a variant like the database does", () => {
    expect(variantName("Slim jeans ", "W32", "Blue")).toBe("Slim jeans - W32 / Blue")
    expect(variantName("Cap", null, "Red")).toBe("Cap - Red")
    expect(variantName("Belt", null, null)).toBe("Belt")
  })
  it("cleans a colour list", () => {
    expect(parseColours("Blue, black; BLUE\nRed ,")).toEqual(["Blue", "black", "Red"])
  })
  it("builds one cell per size and colour", () => {
    expect(buildGrid(["S", "M"], ["Red", "Blue"])).toHaveLength(4)
    expect(buildGrid(["S", "M"], [])).toEqual([{ size: "S", colour: null }, { size: "M", colour: null }])
  })
})
