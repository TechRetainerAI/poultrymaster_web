import { readFileSync, readdirSync } from "fs"
import { join } from "path"
import { describe, expect, it } from "vitest"
import { byUrgency, cardClock, inView, isLate, nextStages, parseTags, safeUrl, STAGES, timeAway, wordFor, LIMITS } from "./software"

const t = (x: object = {}) => ({
  stage: "New", replyClock: "OK", fixClock: "OK", replyDueAt: "2026-12-23T10:00:00Z", fixDueAt: "2026-12-24T10:00:00Z",
  firstReplyAt: null, staffId: null, openedAt: "2026-12-23T08:00:00Z", ...x,
}) as any

describe("software company rules", () => {
  it("moves tickets exactly as the database does", () => {
    const dir = join(process.cwd(), "../poultrycore_Backend/PoultryFarmAPI/Migrations")
    const sql = readFileSync(join(dir, readdirSync(dir).find((f) => f.startsWith("735_Winchester"))!), "utf8")
    const body = sql.split("FUNCTION fngenericsoftware_nextstages")[1].split("$$;")[0]
    for (const s of STAGES) {
      const db = body.match(new RegExp(`WHEN '${s.key}'\\s+THEN ARRAY\\[([^\\]]+)\\]`))![1].match(/\w+/g)
      expect(nextStages(s.key)).toEqual(db)
    }
  })
  it("shows the reply clock until someone answers, then the fix clock", () => {
    expect(cardClock(t())?.what).toBe("Reply")
    expect(cardClock(t({ firstReplyAt: "x", replyClock: "Met" }))?.what).toBe("Fix")
    expect(cardClock(t({ stage: "Closed" }))).toBeNull()
    expect(cardClock(t({ replyClock: "None", fixClock: "None" }))).toBeNull()
  })
  it("counts only open tickets as late", () => {
    expect(isLate(t({ fixClock: "Late" }))).toBe(true)
    expect(isLate(t({ fixClock: "Late", stage: "Closed" }))).toBe(false)
  })
  it("filters the views", () => {
    expect(inView(t({ staffId: 3 }), "mine", [3])).toBe(true)
    expect(inView(t(), "mine", [])).toBe(false)
    expect(inView(t(), "unassigned", [])).toBe(true)
    expect(inView(t({ stage: "Solved" }), "unassigned", [])).toBe(false)
  })
  it("puts the late ones first, then the nearest target", () => {
    const late = t({ replyClock: "Late", replyDueAt: "2026-12-23T12:00:00Z" })
    const soon = t({ replyDueAt: "2026-12-23T09:00:00Z" })
    const none = t({ replyClock: "None", fixClock: "None" })
    expect([none, soon, late].sort(byUrgency)).toEqual([late, soon, none])
  })
  it("says how far a moment is", () => {
    const now = new Date("2026-12-23T10:00:00Z")
    expect(timeAway("2026-12-23T13:00:00Z", now)).toBe("in 3 h")
    expect(timeAway("2026-12-20T10:00:00Z", now)).toBe("3 days ago")
    expect(timeAway(null, now)).toBe("")
  })
  it("cleans tags and links", () => {
    expect(parseTags("vip, School , VIP,")).toEqual(["vip", "School"])
    expect(safeUrl("javascript:alert(1)")).toBeNull()
    expect(safeUrl("https://a.com")).toBe("https://a.com")
    expect(wordFor(LIMITS, "storageGb")).toBe("Storage (GB)")
  })
})
