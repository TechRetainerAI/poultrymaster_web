import { readdirSync, readFileSync } from "fs"
import { describe, expect, it } from "vitest"
import { addDays, addMonths, agreementTypeName, AGREEMENT_TYPES, carriesLicence, daysLeftText, FILL_WORDS, fillAgreement, progress, starterBody } from "./software-lifecycle"
import { agreementHtml, agreementText, goLiveSheetHtml, licenceCertificateHtml } from "./software-print"
import { PAPER_ACCENTS } from "./paper"

const fmt = (n: number) => `GHS ${n.toFixed(2)}`
const agreement: any = {
  agreementId: 1, number: "AG-0001", type: "Service", title: "Service <b>", isStaff: false, customerId: 5, party: "Accra & Sons", partyContact: null, productName: "SchoolPro", startDate: "2026-12-01", endDate: "2027-11-30", termEnd: "2027-11-30",
  value: 1200, renews: true, renewMonths: 12, noticeDays: 30, stage: "Draft", signedOn: null, body: starterBody("Service"), signedBody: null, signedByThem: null, signedByUs: null, files: [], partyPhone: "0244", partyEmail: null, partyAddress: null, contactName: "Kofi", history: [],
}

describe("software lifecycle rules", () => {
  it("adds months without drifting past the end of a month", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28")
    expect(addMonths("2026-12-23", 12)).toBe("2027-12-23")
    expect(addMonths("2026-12-01", -1)).toBe("2026-11-01")
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01")
  })
  it("says how long is left", () => {
    expect([null, -5, -1, 0, 1, 30].map(daysLeftText)).toEqual(["No end date", "ended 5 days ago", "ended yesterday", "ends today", "ends tomorrow", "30 days left"])
  })
  it("counts progress, also with no step", () => {
    expect(progress({ stepsDone: 1, stepsTotal: 3 })).toBe(33)
    expect(progress({ stepsDone: 0, stepsTotal: 0 })).toBe(0)
  })
  it("fills known words, leaves a line for missing ones, keeps unknown ones", () => {
    expect(fillAgreement("{{customer}} {{ CLIENT }} {{phone}} {{other}}", { customer: "Esi" })).toBe("Esi Esi ____________ {{other}}")
  })
  it("has starting words for every type, using only words that can be filled", () => {
    for (const t of [...AGREEMENT_TYPES.map(([k]) => k), "Staff"]) {
      for (const [, w] of starterBody(t).matchAll(/\{\{(\w+)\}\}/g)) expect(FILL_WORDS.map(([k]) => k as string)).toContain(w)
      expect(agreementTypeName(t)).not.toBe(t)
    }
  })
})

describe("software papers", () => {
  it("prints an agreement with the details filled in and nothing unescaped", () => {
    const html = agreementHtml(agreement, "Soft Co", fmt)
    expect(html).toContain(`--accent:${PAPER_ACCENTS.software}`)
    expect(html).toContain("Accra &amp; Sons")
    expect(html).toContain("GHS 1200.00")
    expect(html).toMatch(/1 December 2026|December 1, 2026/)
    expect(html).toContain("renews by itself for 12 months")
    expect(html).not.toContain("{{")
    expect(html).not.toContain("Service <b>")
  })
  it("prints the licence on the agreement: what they may use, and the key once signed", () => {
    const with_ = { ...agreement, productId: 2, maxUsers: 20, maxDevices: null, maxBranches: 1, licenceKey: null }
    const draft = agreementHtml(with_, "Soft Co", fmt), signed = agreementHtml({ ...with_, signedOn: "2026-12-01", licenceKey: "ABCD-EFGH-JKLM-NPQR" }, "Soft Co", fmt)
    expect(draft).toContain("Licence for SchoolPro"); expect(draft).toContain("Users allowed"); expect(draft).toContain("No limit"); expect(draft).toContain("once both sides have signed")
    expect(signed).toContain("ABCD-EFGH-JKLM-NPQR"); expect(signed).not.toContain("once both sides")
    for (const x of [{ type: "Nda" }, { productId: null }, { customerId: null }]) expect(agreementHtml({ ...with_, ...x }, "Soft Co", fmt)).not.toContain("Users allowed")
  })
  it("gives a licence to the same agreements as the database", () => {
    const dir = `${process.cwd()}/../poultrycore_Backend/PoultryFarmAPI/Migrations/`, sql = readFileSync(dir + readdirSync(dir).find((f) => f.startsWith("756_Winchester"))!, "utf8")
    const types = [...sql.match(/fngenericsoftware_carrieslicence\(p_type[^$]*\$\$[^(]*\(([^)]*)\)/)![1].matchAll(/'(\w+)'/g)].map((m) => m[1])
    expect(AGREEMENT_TYPES.map(([k]) => k as string).filter((type) => carriesLicence({ type, customerId: 1, productId: 1 }))).toEqual(types)
    expect(carriesLicence({ type: "Service", customerId: "other", productId: "3" })).toBe(false)
  })
  it("keeps the words as they were signed", () => {
    expect(agreementText({ ...agreement, signedBody: "Old words", party: "New name" }, "Soft Co", fmt)).toBe("Old words")
  })
  it("prints the licence certificate and the go-live sheet", () => {
    const l: any = { number: "LIC-0001", stage: "Active", startDate: "2026-12-01", endDate: null, customerName: "A", productName: "P", planName: null, key: "ABCD-EFGH-JKLM-NPQR", maxUsers: 5, maxDevices: null, maxBranches: null }
    const c = licenceCertificateHtml(l, "Soft Co")
    expect(c).toContain("ABCD-EFGH-JKLM-NPQR"); expect(c).toContain("No limit"); expect(c).toContain("No end date")
    const o: any = { number: "ON-0001", stage: "Finished", startDate: "2026-12-01", targetDate: "2026-12-20", goLiveDate: "2026-12-19", signedOffOn: "2026-12-20", signedOffBy: "Kofi", customerName: "A", productName: "P", managerName: null, licence: l, notes: null,
      steps: [{ title: "Welcome <call>", state: "Done", doneOn: "2026-12-02", staffName: null, notes: null }], trainings: [{ date: "2026-12-10", topic: "Fees", mode: "Online", trainerName: null, attendees: "Esi" }] }
    const g = goLiveSheetHtml(o, "Soft Co")
    expect(g).toContain("Welcome &lt;call&gt;"); expect(g).toContain("Kofi"); expect(g).toContain("Esi")
  })
})
