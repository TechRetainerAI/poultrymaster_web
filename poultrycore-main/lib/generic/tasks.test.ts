import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { BLOCK_TAGS, decidesTask, finishesTask, forManager, groupMine, linkName, managesTask, sortOfTask, teamView, worksOnTask, type TaskRights } from "./tasks"

const sql = readFileSync(join(process.cwd(), "../poultrycore_Backend/PoultryFarmAPI/Migrations/758_Winchester_GenericWorkTasks.postgres.sql"), "utf8")
const rights = (x: Partial<TaskRights> = {}): TaskRights => ({ tasks: true, self: true, approval: true, links: true, proof: true, report: true, isAdmin: false, staffId: 1, leadOf: [], ...x })
const t = (x: object = {}) => ({ id: 0, stage: "InProgress" as const, approval: "Approved" as const, origin: "Assigned" as const, blockedReason: null, productId: 7, staffId: 2, ...x }) as any

describe("tasks with approval", () => {
  it("has the same block reasons as the database", () => {
    const fn = sql.slice(sql.indexOf("FUNCTION fngenericsoftware_blocklabel"))
    expect([...fn.slice(0, fn.indexOf("$$;")).matchAll(/WHEN '(\w+)'\s+THEN '([^']+)'/g)].map((m) => [m[1], m[2]])).toEqual(BLOCK_TAGS.map((x) => [...x]))
  })
  it("knows who decides", () => {
    const lead = rights({ leadOf: [7] })
    expect([managesTask(null, 7), managesTask(rights(), 7), managesTask(lead, 7), managesTask(lead, 8), managesTask(lead, null), managesTask(rights({ isAdmin: true }), null)]).toEqual([false, false, true, false, false, true])
    expect([decidesTask(lead, t()), decidesTask(lead, t({ staffId: 1 })), decidesTask(rights({ isAdmin: true }), t({ staffId: 1 })), decidesTask(rights({ leadOf: [7], staffId: null }), t({ staffId: null }))]).toEqual([true, false, true, true])
    expect([finishesTask(rights(), t()), finishesTask(rights({ approval: false }), t()), finishesTask(null, t())]).toEqual([false, true, true])
  })
  it("sorts my tasks and the manager's list", () => {
    const all = [t({ id: 1 }), t({ id: 2, stage: "ToDo" }), t({ id: 3, stage: "Review" }), t({ id: 4, stage: "Done" }), t({ id: 5, stage: "Done", approval: "Rejected" }), t({ id: 6, approval: "Pending", origin: "Self" }), t({ id: 7, blockedReason: "x" }), t({ id: 8, stage: "Testing", approval: "Pending" })]
    const ids = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, (v as any[]).map((x) => x.id)]))
    expect(ids(groupMine(all))).toEqual({ now: [1, 6, 7], next: [2], review: [3, 8], finished: [4, 5] })
    expect(ids(forManager(all, rights({ isAdmin: true })))).toEqual({ review: [3, 8], ideas: [6], blocked: [7], rejected: [5] })
    expect(ids(forManager(all, rights()))).toEqual({ review: [], ideas: [], blocked: [], rejected: [] })
  })
  it("gives a link a readable name", () => {
    expect(["https://github.com/you/school/pull/12", "https://github.com/you/school/commit/abcdef1234", "https://github.com/you/school/tree/fix/login", "https://gitlab.com/you/school/-/merge_requests/3", "https://www.figma.com/file/x", "nonsense"].map(linkName))
      .toEqual(["Pull request 12, school", "Commit abcdef1, school", "Branch fix/login, school", "Pull request 3, school", "figma.com/file/x", "nonsense"])
  })
})

describe("group tasks (761)", () => {
  const people = [{ staffId: 2, name: "Ama", lead: true }, { staffId: 3, name: "Esi", lead: false }]
  it("belongs to everybody in the group", () => {
    expect([2, 3, 4, null].map((x) => worksOnTask(t({ people }), x))).toEqual([true, true, false, false])
    expect(teamView([t({ people })], rights()).of(3)).toHaveLength(1)
  })
  it("says which sort it is for who looks", () => {
    expect([2, 3, 9].map((me) => sortOfTask(t({ people }), me))).toEqual(["lead", "group", "group"])
    expect(sortOfTask(t({ people: people.slice(0, 1) }), 2)).toBe("solo"); expect(sortOfTask(t({ people: people.slice(0, 1), origin: "Self" }), 2)).toBe("own")
  })
  it("a lead who works in the group does not approve it", () => { expect(decidesTask(rights({ staffId: 3, leadOf: [7] }), t({ people }))).toBe(false) })
})
