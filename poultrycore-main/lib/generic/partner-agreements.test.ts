import { describe, expect, it } from "vitest"
import {
  AGREEMENT_SOURCE_LABEL, isProjectFilter, newAgreementDefaults, relationText, scopeExplanation, sharingAgreementSource,
} from "./partner-agreements"

describe("612 agreement source", () => {
  it("General with the company agreement is the company default", () => {
    expect(sharingAgreementSource("general", [{ scope: "Company" }])).toBe("CompanyDefault")
    expect(sharingAgreementSource("all", [{ scope: "Company" }])).toBe("CompanyDefault")
  })
  it("a project on the company agreement inherits it", () => {
    expect(sharingAgreementSource("12", [{ scope: "Company" }])).toBe("InheritedCompany")
  })
  it("a project's own agreement is project-specific", () => {
    expect(sharingAgreementSource("26", [{ scope: "Project" }])).toBe("ProjectSpecific")
  })
  it("more than one agreement used is reported as multiple, none as none", () => {
    expect(sharingAgreementSource("all", [{ scope: "Company" }, { scope: "Project" }])).toBe("Multiple")
    expect(sharingAgreementSource("26", [{ scope: "Company" }, { scope: "Project" }])).toBe("Multiple")
    expect(sharingAgreementSource("26", [])).toBe("None")
  })
  it("uses the spec's wording", () => {
    expect(AGREEMENT_SOURCE_LABEL.InheritedCompany).toBe("Inherited Company Agreement")
    expect(AGREEMENT_SOURCE_LABEL.ProjectSpecific).toBe("Project-Specific Agreement")
    expect(AGREEMENT_SOURCE_LABEL.None).toBe("No Applicable Agreement")
  })
})

describe("612 New Agreement defaults", () => {
  it("a selected project pre-fills a project agreement for it", () => {
    expect(newAgreementDefaults("26")).toEqual({ scope: "Project", projectId: 26 })
  })
  it("General and All Projects start at company level", () => {
    expect(newAgreementDefaults("general")).toEqual({ scope: "Company", projectId: null })
    expect(newAgreementDefaults("all")).toEqual({ scope: "Company", projectId: null })
    expect(newAgreementDefaults(undefined)).toEqual({ scope: "Company", projectId: null })
  })
  it("only digits are a project filter", () => {
    expect(isProjectFilter("26")).toBe(true)
    expect(isProjectFilter("general")).toBe(false)
    expect(isProjectFilter("2a")).toBe(false)
  })
})

describe("612 relation and explanation text", () => {
  it("marks inherited company agreements", () => {
    expect(relationText("Inherited")).toBe("Inherited from Company Agreement")
    expect(relationText("Project", "CNT-0001 — Contract 3")).toBe("Project-specific · CNT-0001 — Contract 3")
    expect(relationText("Company")).toBe("Company agreement")
  })
  it("explains what a project uses", () => {
    expect(scopeExplanation("3", "InheritedCompany", "Inherit")).toMatch(/company-level profit and loss sharing arrangement/)
    expect(scopeExplanation("26", "ProjectSpecific", "Inherit")).toMatch(/its own/)
    expect(scopeExplanation("general", null)).toMatch(/General Company Activities/)
    expect(scopeExplanation("all", null)).toBeNull()
  })
})
