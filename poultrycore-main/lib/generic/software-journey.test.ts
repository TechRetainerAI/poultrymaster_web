import { describe, expect, it } from "vitest"
import { customerJourney } from "./software-journey"

const none = { agreements: [], onboardings: [], quotes: [], leads: [], products: [], projects: [] }
const agreement = (stage: string) => [{ agreementId: 4, number: "AG-4", stage }]

describe("where a customer stands", () => {
  it("starts with the agreement when they walked in", () => {
    expect(customerJourney(none)).toMatchObject({ next: "agree", agreed: false, link: null })
    expect(customerJourney({ ...none, agreements: agreement("Sent") })).toMatchObject({ next: "agree", note: "AG-4 is sent, not signed yet.", link: "/generic-software/agreements/4" })
  })
  it("goes to the work after a signed agreement, an accepted quote or a won lead", () => {
    expect(customerJourney({ ...none, agreements: agreement("Signed") }).next).toBe("work")
    expect(customerJourney({ ...none, quotes: [{ quoteId: 1, number: "QT-1", stage: "Accepted" }] }).next).toBe("work")
    expect(customerJourney({ ...none, leads: [{ stage: "Won" }] })).toMatchObject({ next: "work", agreed: true })
    expect(customerJourney({ ...none, leads: [{ stage: "Quote" }] }).next).toBe("agree")
  })
  it("counts software they bought as agreed", () => {
    expect(customerJourney({ ...none, products: [{ name: "POS", status: "Trial", boughtOn: "2026-12-28" }] })).toMatchObject({ next: "work", note: "They bought POS." })
    expect(customerJourney({ ...none, products: [{ name: "POS", status: "Stopped", boughtOn: "2026-12-28" }] }).next).toBe("agree")
  })
  it("is being worked on with a running project or onboarding, not with a stopped one", () => {
    const won = { ...none, leads: [{ stage: "Won" }] }
    expect(customerJourney({ ...won, projects: [{ projectId: 2, name: "POS", status: "Active" }] })).toMatchObject({ next: "use", note: "You are building POS.", link: "/generic-projects/2" })
    expect(customerJourney({ ...won, projects: [{ projectId: 2, name: "POS", status: "Cancelled" }] }).next).toBe("work")
    expect(customerJourney({ ...won, onboardings: [{ onboardingId: 9, stage: "InProgress" }] })).toMatchObject({ next: "use", link: "/generic-software/onboarding/9" })
  })
  it("has nothing left to do once they use it", () => {
    expect(customerJourney({ ...none, products: [{ status: "Active" }] }).next).toBeNull()
    expect(customerJourney({ ...none, products: [{ status: "Trial" }] }).next).toBe("agree")
  })
})
