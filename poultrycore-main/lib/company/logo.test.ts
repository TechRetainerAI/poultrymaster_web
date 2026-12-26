import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { jsPDF } from "jspdf"
import { cacheCompanyLogo, currentCompanyLogo, drawPdfLogo, logoAndNameHtml, logoHtml, placePdfLogo, printWhenReady } from "./logo"
import { paperHeader } from "@/lib/generic/paper"

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
const store: Record<string, string> = {}

beforeEach(() => {
  Object.assign(store, { farmId: "A", farmName: "Ama & <b>Sons</b>" })
  vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store[k] ?? null } })
  cacheCompanyLogo("A", PNG)
  cacheCompanyLogo("B", null)
})
afterEach(() => vi.unstubAllGlobals())

const head = () => paperHeader({ business: "Ama Motors", tagline: "", title: "Receipt", facts: [] })

describe("company logo", () => {
  it("is printed on the shared papers, beside the name, instead of the letters", () => {
    expect(head()).toContain(PNG)
    expect(head()).toContain("Ama Motors")
    expect(head()).not.toContain('class="mono"')
  })

  it("never shows another company's logo after switching", () => {
    store.farmId = "B"
    expect(currentCompanyLogo()).toBeNull()
    expect(head()).toContain('class="mono"')
    expect(logoHtml("plate") + logoAndNameHtml()).toBe("")
  })

  it("refuses anything that is not a plain PNG or JPEG, because it goes into HTML", () => {
    for (const bad of ['data:image/png;base64,AA" onerror="alert(1)', "data:image/svg+xml;base64,AAAA", "https://x.test/a.png"]) {
      cacheCompanyLogo("A", bad)
      expect(currentCompanyLogo()).toBeNull()
    }
  })

  it("escapes the company name", () => {
    expect(logoAndNameHtml()).toContain("Ama &amp; &lt;b&gt;Sons&lt;/b&gt;")
  })

  it("moves a PDF receipt down for the logo, and leaves it alone without one", async () => {
    expect(drawPdfLogo(new jsPDF({ format: "a5", unit: "mm" }), 15)).toBe(31)
    store.farmId = "B"
    expect(drawPdfLogo(new jsPDF({ format: "a5", unit: "mm" }), 15)).toBe(15)
  })

  it("prints only after the pictures are ready, then closes when asked", async () => {
    const steps: string[] = []
    const win = {
      document: { images: [{ decode: async () => { await new Promise((r) => setTimeout(r, 20)); steps.push("ready") } }] },
      closed: false, focus: () => {}, print: () => steps.push("print"), close: () => steps.push("close"),
    }
    await printWhenReady(win as unknown as Window, { close: true })
    expect(steps).toEqual(["ready", "print", "close"])
  })
})

describe("report PDFs", () => {
  it("makes room for the logo, and takes no space without one", async () => {
    const box = { x: 100, y: 3, maxW: 44, maxH: 16 }
    expect(placePdfLogo(new jsPDF(), box)).toBe(16)
    store.farmId = "B"
    expect(placePdfLogo(new jsPDF(), box)).toBe(0)
  })
})
