import { readFileSync } from "fs"
import { join } from "path"
import { describe, expect, it } from "vitest"
import { byPressing, CHANGE_STAGES, canTakeDeposit, changeTotals, draftNotes, estimatePrice, hoursText, matchesBoard, minutesSince, nextChangeStages, NO_FILTER, parseHours, weekDays, weekStartOf, type ChangeStage } from "./software-work"
import { changeRequestHtml, releaseNotesHtml } from "./software-work-print"

const sql = readFileSync(join(process.cwd(), "../poultrycore_Backend/PoultryFarmAPI/Migrations/737_Winchester_GenericSoftwareWork.postgres.sql"), "utf8")
const fmt = (n: number) => `GHS ${n.toFixed(2)}`

describe("software work rules", () => {
  it("lets a change request move exactly as the database does", () => {
    const fn = sql.slice(sql.indexOf("FUNCTION fngenericsoftware_changenext"))
    for (const s of Object.keys(CHANGE_STAGES) as ChangeStage[]) {
      const m = fn.slice(0, fn.indexOf("$$;")).match(new RegExp(`WHEN '${s}'\\s+THEN ARRAY\\[([^\\]]*)\\]`))
      expect(nextChangeStages(s), s).toEqual(m ? m[1].split(",").map((x) => x.trim().replace(/'/g, "")) : [])
    }
    expect((Object.keys(CHANGE_STAGES) as ChangeStage[]).filter(canTakeDeposit)).toEqual(["Approved", "InProgress", "Delivered"])
  })
  it("reads hours the way people write them", () => {
    expect(["1.5", "1,5", "1:30", "1h30", "90m", "45 min", "2h", "2", ".5", "24"].map(parseHours)).toEqual([90, 90, 90, 90, 90, 45, 120, 120, 30, 1440])
    expect(["", "abc", "0", "25", "1:75", "-1", "1.5.2"].map(parseHours)).toEqual([null, null, null, null, null, null, null])
    expect([5, 60, 95].map(hoursText)).toEqual(["5 min", "1 h", "1 h 35 min"])
  })
  it("starts a week on Monday", () => {
    expect(["2026-12-21", "2026-12-23", "2026-12-27", "2027-01-01"].map(weekStartOf)).toEqual(["2026-12-21", "2026-12-21", "2026-12-21", "2026-12-28"])
    expect(weekDays("2026-12-28")[6]).toBe("2027-01-03")
    expect(minutesSince("2026-12-23T10:00:00Z", Date.parse("2026-12-23T11:05:30Z"))).toBe(65)
  })
  it("works out prices to the pesewa", () => {
    expect([estimatePrice("10", "100"), estimatePrice("1.1", "33.33"), estimatePrice("", "5"), estimatePrice("0", "5")]).toEqual([1000, 36.66, null, 0])
    expect(changeTotals(1000, 15)).toEqual({ tax: 150, total: 1150 })
    expect(changeTotals(33.33, 12.5)).toEqual({ tax: 4.17, total: 37.5 })
  })
  it("filters and sorts the board", () => {
    const i = { number: "DEV-0001", title: "Dark mode", kind: "Feature" as const, productId: 3, productName: "SchoolPro", staffId: null, staffName: null, sprintId: 2, labels: ["ui"] }
    const f = (x: object) => matchesBoard(i, { ...NO_FILTER, ...x })
    expect([f({}), f({ find: "dark" }), f({ find: "ui" }), f({ product: "3" }), f({ person: "none" }), f({ sprint: "2" }), f({ kind: "Feature", label: "ui" })]).toEqual(Array(7).fill(true))
    expect([f({ find: "zz" }), f({ product: "4" }), f({ person: "1" }), f({ sprint: "none" }), f({ kind: "Bug" }), f({ label: "x" })]).toEqual(Array(6).fill(false))
    const s = [{ itemId: 1, priority: "Low", dueDate: null }, { itemId: 2, priority: "Urgent", dueDate: null }, { itemId: 3, priority: "Urgent", dueDate: "2026-12-01" }, { itemId: 4, priority: "Low", dueDate: null }]
    expect(s.sort(byPressing).map((x) => x.itemId)).toEqual([3, 2, 4, 1])
  })
  it("drafts release notes from the items", () => {
    expect(draftNotes([{ kind: "Bug", title: "Login" }, { kind: "Feature", title: "SMS" }, { kind: "Task", title: "Faster" }])).toEqual({ notesNew: "- SMS", notesImproved: "- Faster", notesFixed: "- Login" })
  })
})

describe("printed papers", () => {
  const c: any = { number: "CR-0001", title: "SMS <alerts>", customerName: "Accra & Sons", stage: "Approved", price: 1000, taxPercent: 15, tax: 150, total: 1150, hours: 10, rate: 100, deposits: 300, parts: [{ title: "Screen", hours: 5 }], approvedBy: "Mr Mensah", approvedOn: "2026-12-23", createdAt: "2026-12-20T10:00:00Z", balance: null }
  it("prints the change request with its price, deposit and who approved", () => {
    const h = changeRequestHtml(c, "Soft & Co", fmt)
    for (const x of ["CR-0001", "SMS &lt;alerts&gt;", "Accra &amp; Sons", "GHS 1150.00", "GHS 300.00", "GHS 850.00", "Mr Mensah"]) expect(h).toContain(x)
    expect(h).not.toContain("<alerts>")
    expect(changeRequestHtml({ ...c, stage: "Billed", balance: 0 }, "S", fmt)).toContain("GHS 0.00")
    expect(changeRequestHtml({ ...c, price: null, approvedOn: null }, "S", fmt)).toContain("not worked out yet")
  })
  it("prints release notes, only the parts that were written", () => {
    const h = releaseNotesHtml({ productName: "SchoolPro", version: "2.1", stage: "Released", releaseDate: "2026-12-23", notesNew: null, notesImproved: null, notesFixed: "- Login <b>" } as any, "Soft")
    expect(h).toContain("- Login &lt;b&gt;"); expect(h).not.toContain("<h2>New</h2>")
  })
})
