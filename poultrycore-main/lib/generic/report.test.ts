import { describe, expect, it } from "vitest"
import { countText, didText, type ReportTask } from "./report"

const t = (x: Partial<ReportTask> = {}): ReportTask => ({ itemId: 1, number: "DEV-1", title: "x", productName: null, mine: true, who: "Ama", own: false, added: false, from: null, to: null, approved: false, sentBack: false, rejected: false, blocked: null, links: [], proof: [], ...x })
describe("daily report", () => {
  it("says what happened to a task", () => {
    expect([
      t({ from: "To do", to: "Review" }), t({ own: true, added: true, from: "Backlog", to: "In progress" }), t({ from: "In progress", to: "In progress", sentBack: true }),
      t({ mine: false, to: "Done", from: "Review", approved: true }), t({ mine: false, who: null, sentBack: true }), t({ blocked: "Waiting for access" }), t({ links: ["a"] }),
    ].map(didText)).toEqual(["To do → Review", "Started by themselves, Backlog → In progress", "In progress, sent back by a manager", "Review → Done, approved for Ama", "Sent back", "Blocked: Waiting for access", "Worked on"])
  })
  it("counts", () => {
    expect([countText([]), countText([t({ links: ["a", "b"] }), t({ proof: ["p"] })])]).toEqual(["", "2 tasks, 2 links, 1 picture"])
  })
})
