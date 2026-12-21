import { describe, expect, it } from "vitest"
import { duplicateIdentifiers, mapImport, normId, parseAmount, parseCsv, parseDateLoose, spreadCost, trackingProgress } from "./tracking"

describe("spreadCost", () => {
  it("adds up exactly, the last share taking the remainder", () => {
    const parts = spreadCost(100, [1, 1, 1], 2)
    expect(parts).toEqual([33.33, 33.33, 33.34])
    expect(parts.reduce((s, x) => s + x, 0)).toBeCloseTo(100, 10)
  })
  it("follows the weights", () => {
    expect(spreadCost(300000, [90000, 110000, 100000])).toEqual([90000, 110000, 100000])
    expect(spreadCost(1530, [200, 100])).toEqual([1020, 510])
  })
  it("shares equally when the weights add to nothing", () => {
    expect(spreadCost(10, [0, 0], 2)).toEqual([5, 5])
  })
})

describe("identifiers", () => {
  it("normalises like the database", () => {
    expect(normId(" jtd 123 ")).toBe("JTD123")
  })
  it("finds duplicates after normalising", () => {
    const d = duplicateIdentifiers(["A1", "b 2", "a1", "", "B2"])
    expect([...d.keys()].sort()).toEqual(["A1", "B2"])
    expect(d.get("A1")).toEqual([0, 2])
  })
})

describe("trackingProgress", () => {
  it("counts serial items and batch quantity", () => {
    expect(trackingProgress("Serial", [{ identifier: "x" }, { identifier: " " }], 3)).toMatchObject({ entered: 1, done: false })
    expect(trackingProgress("Batch", [{ quantity: 200 }, { quantity: 100 }], 300)).toMatchObject({ entered: 300, done: true })
    expect(trackingProgress("Batch", [{ quantity: 400 }], 300).over).toBe(true)
  })
})

describe("parseCsv", () => {
  it("reads quotes, embedded commas and CRLF", () => {
    expect(parseCsv('VIN,Cost\r\n"AB,1","1,000"\r\n"C""D",5\r\n')).toEqual([["VIN", "Cost"], ["AB,1", "1,000"], ['C"D', "5"]])
  })
  it("reads tab-separated paste and skips blank lines", () => {
    expect(parseCsv("a\tb\n\n c \td\n")).toEqual([["a", "b"], ["c", "d"]])
  })
})

describe("mapImport", () => {
  it("maps headers by alias and reports missing and empty required columns", () => {
    const t = parseCsv("Serial No,Purchase cost\nX1,100\n,200")
    const m = mapImport(t, [
      { key: "identifier", label: "Identifier", aliases: ["serial no", "vin", "imei"], required: true },
      { key: "cost", label: "Cost", aliases: ["purchase cost"] },
      { key: "expiry", label: "Expiry", aliases: [], required: false },
    ])
    expect(m.missing).toEqual([])
    expect(m.rows[0]).toMatchObject({ line: 2, values: { identifier: "X1", cost: "100" }, errors: [] })
    expect(m.rows[1].errors).toEqual(["Identifier is empty"])
  })
})

describe("parsing values", () => {
  it("reads dates in both orders and refuses impossible ones", () => {
    expect(parseDateLoose("2027-1-31")).toBe("2027-01-31")
    expect(parseDateLoose("31/01/2027")).toBe("2027-01-31")
    expect(parseDateLoose("31/02/2027")).toBeNull()
    expect(parseDateLoose("Jan 2027")).toBeNull()
  })
  it("reads amounts with separators", () => {
    expect(parseAmount("GHS 1,250.50")).toBe(1250.5)
    expect(parseAmount("")).toBeNull()
  })
})
