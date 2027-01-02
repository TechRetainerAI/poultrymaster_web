import { describe, expect, it } from "vitest"
import { draftOf, draftOfDay, finishedAtFirst, needsReport, overviewOf, overviewText, reportMissing, reportText, type ReportAnswers, type TaskReport } from "./task-report"
import { teamView, type TaskRights } from "./tasks"

const rep = (x: Partial<TaskReport> = {}): TaskReport => ({ reportId: 1, by: "Ama Mensah", at: "2027-01-01T10:00:00Z", codeChanged: true, codeText: "Fees page", dbChanged: false, dbText: null, settingsChanged: false, settingsText: null, note: null, ...x })
const rights = (x: Partial<TaskRights> = {}): TaskRights => ({ tasks: true, self: true, approval: true, links: true, proof: true, report: true, isAdmin: false, staffId: 1, leadOf: [], ...x })

describe("task report", () => {
  it("says what is missing", () => {
    const d = draftOf(null)
    expect(reportMissing(d)).toMatch(/all three/)
    const no = { ...d, codeChanged: false, dbChanged: false, settingsChanged: false }
    expect(reportMissing(no)).toMatch(/what you did/)
    expect(reportMissing({ ...no, note: "Called the school" })).toBeNull()
    expect(reportMissing({ ...no, dbChanged: true, dbText: "  " })).toBe("Write down the database changes.")
    expect(reportMissing(draftOf(rep()))).toBeNull()
  })
  it("is needed for one's own task, and again after it came back", () => {
    const t = { staffId: 1, report: null, sentBackNote: null }
    expect([needsReport(rights(), t), needsReport(rights(), { ...t, report: rep() }), needsReport(rights(), { ...t, report: rep(), sentBackNote: "Total is wrong" }), needsReport(rights(), { ...t, staffId: 2 }), needsReport(rights({ report: false }), t), needsReport(rights({ staffId: null }), { ...t, staffId: null })])
      .toEqual([true, false, true, false, false, false])
  })
  it("keeps the order of the report rules in text", () => {
    expect(reportText(rep({ dbChanged: true, dbText: "New table: a" }), { number: "DEV-1", title: "Fees" })).toBe("DEV-1: Fees\n\nDeveloper: Ama Mensah\n1. Code changes: yes\nFees page\n2. Database changes: yes\nNew table: a\n3. App settings changes: no")
  })
})

describe("the team's tasks", () => {
  it("puts each open task with its person and what waits for a manager first", () => {
    const t = (itemId: number, x: object = {}) => ({ itemId, stage: "InProgress", approval: "Approved", origin: "Assigned", blockedReason: null, productId: 7, staffId: 2, late: false, ...x }) as any
    const v = teamView([t(1), t(2, { stage: "Review" }), t(3, { blockedReason: "x", approval: "Pending", origin: "Self" }), t(4, { stage: "Done" }), t(5, { staffId: null, late: true }), t(6, { stage: "Done", approval: "Rejected" })], rights({ isAdmin: true }))
    expect(v.waiting.map((x) => x.itemId)).toEqual([2, 3])
    expect([v.of(2).map((x) => x.itemId), v.of(null).map((x) => x.itemId), v.closed.map((x) => x.itemId)]).toEqual([[1, 2, 3], [5], [4, 6]])
    expect([v.late, v.working]).toEqual([1, 3])
  })
})

describe("the final report of the day", () => {
  const answers = (x: Partial<ReportAnswers> = {}): ReportAnswers => ({ codeChanged: false, codeText: null, dbChanged: false, dbText: null, settingsChanged: false, settingsText: null, note: null, ...x })
  it("starts with the task reports of that day", () => {
    const d = draftOfDay([{ ...answers({ codeChanged: true, codeText: "- a", note: "ok" }), number: "DEV-1", title: "Fees" }, { ...answers({ codeChanged: true, codeText: "- b" }), number: "DEV-2", title: "Login" }])
    expect(d.codeText).toBe("## DEV-1: Fees\n- a\n\n## DEV-2: Login\n- b"); expect(d.dbChanged).toBe(false); expect(d.note).toBe("**DEV-1:** ok"); expect(draftOfDay([]).codeChanged).toBeNull()
  })
  it("ticks what was worked on, and a single task nobody moved", () => {
    const t = (itemId: number, stage: string, blocked = false) => ({ itemId, stage, blocked })
    expect(finishedAtFirst([t(1, "InProgress"), t(2, "ToDo"), t(3, "Review")])).toEqual([1, 3])
    expect(finishedAtFirst([t(4, "ToDo")])).toEqual([4]); expect(finishedAtFirst([t(4, "ToDo"), t(5, "ToDo")])).toEqual([]); expect(finishedAtFirst([t(6, "InProgress", true)])).toEqual([])
  })
  it("puts everybody under the same headings", () => {
    const r = [{ ...answers({ codeChanged: true, codeText: "- a" }), name: "Ama" }, { ...answers({ note: "calls" }), name: "Kofi" }]
    expect(overviewOf(r)[0].from.map((x) => x.name)).toEqual(["Ama"]); expect(overviewOf(r)[0].none).toEqual(["Kofi"])
    expect(overviewText("Friday", r)).toContain("## 1. Code changes\n\n### Ama\n- a\n\n## 2. Database changes\nNone.")
  })
})
