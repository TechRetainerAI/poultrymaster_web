import { describe, expect, it } from "vitest"
import { buildGenericNavConfig } from "@/lib/nav/generic-nav-config"
import { templateLabels } from "@/lib/generic/template-labels"

const GENERIC = templateLabels("GeneralRetail")
type Modules = Parameters<typeof buildGenericNavConfig>[0]
type Permissions = Parameters<typeof buildGenericNavConfig>[1]
const modules = (x: object) => ({ settings: { enableStaffPayments: true }, showNew: () => true, showExisting: () => true, labels: GENERIC, industry: "SaaS", isSubscriptionBusiness: true, isEnabled: () => true, isSubscription: false, template: "SaaS", industryTemplate: "SaaS", workOn: true, workTasks: true, leadsTeam: false, ...x }) as unknown as Modules
const who = (pages: string[], isAdmin = false) => ({ isAdmin, featureAccess: {}, can: () => true, canOpen: (h: string) => isAdmin || pages.includes(h) }) as unknown as Permissions
const rows = (m: object, p: Permissions) => buildGenericNavConfig(modules(m), p).people.find((g) => g.key === "people-management")?.items.map((i) => i.title)

describe("the Employee Management group", () => {
  it("is complete for the owner", () => {
    expect(rows({ leadsTeam: true }, who([], true))).toEqual(["My day", "Team tasks", "Task board", "Team reports", "Attendance", "Work settings"])
  })
  it("gives an employee the board and their own reports but no manager pages, a lead the team", () => {
    expect(rows({}, who([]))).not.toEqual(expect.arrayContaining(["Team tasks"]))
    expect(rows({}, who([]))?.[0]).toBe("My day")
    expect(rows({}, who([]))?.slice(0, 3)).toEqual(["My day", "Task board", "Reports"])
    expect(rows({ workTasks: false }, who([]))?.slice(0, 2)).toEqual(["My day", "Reports"])
    expect(rows({ leadsTeam: true }, who([]))).toEqual(expect.arrayContaining(["Team tasks", "Team reports"]))
    expect(rows({ leadsTeam: true }, who([]))).not.toContain("Work settings")
    expect(rows({}, who(["/generic-attendance"]))).toEqual(["My day", "Task board", "Reports", "Attendance"])
  })
  it("is gone while the switch is off, and Attendance is back under Team", () => {
    expect(rows({ workOn: false }, who([], true))).toBeUndefined()
    expect(buildGenericNavConfig(modules({ workOn: false }), who([], true)).people.flatMap((g) => g.items.map((i) => i.title))).toContain("Attendance")
  })
})
