import { expect, it } from "vitest"
import { clashOf, otherUserNames } from "./name-clash"

it("knows which box the problem is in", () => {
  expect(clashOf("Error creating employee: Failed to create employee: Username 'may' is already taken.")).toBe("userName")
  expect(clashOf("Error creating employee: Failed to create employee: Email 'a@b.c' is already taken.")).toBe("email")
  expect(clashOf("Passwords must be longer")).toBeNull()
})
it("offers other names the form accepts", () => {
  const n = otherUserNames("may", "May", "Cass-Ann")
  expect(n[0]).toBe("may_cassann"); expect(n).not.toContain("may"); for (const x of n) expect(x).toMatch(/^[a-zA-Z0-9_]+$/)
  expect(otherUserNames("may_cassann", "May", "Cass-Ann")).not.toContain("may_cassann")
})
