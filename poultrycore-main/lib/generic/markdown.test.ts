import { describe, expect, it } from "vitest"
import { blocks, inline, nextLine } from "./markdown"

describe("markdown of reports", () => {
  it("reads headings, lists in lists, ticks, quotes and code", () => {
    const b = blocks("# Fees\nOne line\nnext line\n\n- a\n  - b\n- [x] c\n\n1. one\n2. two\n\n> said\n\n```\nx = 1\n\n# no heading\n```\n---")
    expect(b.map((x) => x.t)).toEqual(["h", "p", "list", "list", "quote", "code", "hr"])
    expect(b[1]).toEqual({ t: "p", lines: ["One line", "next line"] })
    const l = b[2] as any
    expect(l.items[0].of[0].items[0].text).toBe("b"); expect(l.items[1].done).toBe(true); expect(l.items[0].done).toBeNull()
    expect((b[3] as any).ordered).toBe(true); expect((b[5] as any).text).toBe("x = 1\n\n# no heading")
  })
  it("keeps setting and file names as they are", () => {
    expect(inline("SMS__SenderName = my_file_name and A__B__C")).toEqual([{ t: "text", text: "SMS__SenderName = my_file_name and A__B__C" }])
    expect(inline("2 * 3 * 4")).toEqual([{ t: "text", text: "2 * 3 * 4" }])
  })
  it("reads bold, italic, code and links", () => {
    expect(inline("**a *b*** `c*d*`").map((x) => x.t)).toContain("code")
    expect(inline("**big** and _small_").map((x) => x.t)).toEqual(["b", "text", "i"])
    expect(inline("see https://a.b/c_d_e.")[1]).toMatchObject({ t: "link", href: "https://a.b/c_d_e" })
  })
  it("never makes a link or picture out of something unsafe", () => {
    expect(inline("[x](javascript:alert(1))").every((x) => x.t === "text")).toBe(true)
    for (const p of ["https://evil.example/p.png", "/receipt-uploads/../x", "javascript:1"]) expect(inline(`![p](${p})`).some((x) => x.t === "img")).toBe(false)
    expect(inline("![p](/receipt-uploads/F/p1.png)")).toEqual([{ t: "img", src: "/receipt-uploads/F/p1.png", alt: "p" }])
  })
  it("goes on with a list on Enter", () => {
    expect([nextLine("- a"), nextLine("  2. b"), nextLine("- [x] c"), nextLine("- "), nextLine("word")]).toEqual(["- ", "  3. ", "- [ ] ", "", null])
  })
  it("ends quickly on strange text", () => {
    const t = Date.now(); blocks("*_[".repeat(7000)); inline("*a _b [c](".repeat(2000)); inline("**".repeat(10000)); expect(Date.now() - t).toBeLessThan(1500)
  })
})
