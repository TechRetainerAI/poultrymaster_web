import { describe, expect, it } from "vitest"
import { initials, NO_TEAM, teamOf, toggleMember } from "./software-team"

describe("the team of a software", () => {
  it("makes the first one chosen the lead, and keeps that lead when others join", () => {
    expect(toggleMember(toggleMember(NO_TEAM, 4), 2)).toEqual({ ids: [4, 2], lead: 4 })
  })
  it("gives the team another lead when the lead is taken out", () => {
    expect(toggleMember({ ids: [4, 2], lead: 4 }, 4)).toEqual({ ids: [2], lead: 2 })
    expect(toggleMember({ ids: [2], lead: 2 }, 2)).toEqual(NO_TEAM)
  })
  it("reads a saved team, also one without a lead", () => {
    expect(teamOf([{ staffId: 1, isLead: false }, { staffId: 2, isLead: true }])).toEqual({ ids: [1, 2], lead: 2 })
    expect(teamOf([{ staffId: 1, isLead: false }]).lead).toBe(1)
    expect(teamOf([])).toEqual(NO_TEAM)
  })
  it("makes initials", () => { expect(["Ama Serwaa Boss", " kojo ", ""].map(initials)).toEqual(["AB", "K", "?"]) })
})
