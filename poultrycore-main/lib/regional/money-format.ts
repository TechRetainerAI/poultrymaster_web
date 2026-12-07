/**
 * Money formatting by currency (regional settings, migration 587).
 *
 * FORMATTING IS NOT CONVERSION. Every function here takes an amount already in
 * the company's currency and only decides how it LOOKS. Nothing multiplies.
 *
 * - Decimals follow the currency's ISO minor units (GHS 2, JPY 0, KWD 3), read
 *   from CLDR via Intl. A caller may ask for more (unit costs) or fewer
 *   (headline cards); it never silently gets 2 for a 0- or 3-decimal currency.
 * - The layout (where the symbol goes, the sign, separators) comes from CLDR's
 *   pattern for the presentation locale (English by default). The company's own
 *   symbol is then put where CLDR put the currency, so "GH₵" sits exactly where
 *   "GHS" would have, with no space for a sign-like symbol and a space for a
 *   lettered one: GH₵1,500.00, $15,000.00, KD 15,000.000, −GH₵500.00.
 * - Amounts are rounded for DISPLAY only. Stored values are never changed here.
 */

import { minorUnitsFor, preferredSymbol } from "./currency-catalog"

export interface MoneyStyle {
  /** ISO code, e.g. "GHS". */
  code: string
  /** Display symbol, e.g. "GH₵". Defaults to the catalogue's preferred symbol. */
  symbol?: string
  /** False shows the number only. */
  showSymbol?: boolean
  /** BCP 47 locale for separators and placement. Default "en". */
  locale?: string
}

export interface MoneyOptions {
  /** Override the currency's decimals (e.g. 0 for headline cards, 4 for unit costs). */
  decimals?: number
  /** Show the ISO code instead of the symbol ("GHS 1,500.00"), for reports. */
  useCode?: boolean
  /** Accounting style: negatives in brackets, "(GH₵500.00)". */
  accounting?: boolean
  /** Force the symbol on or off for this call. */
  showSymbol?: boolean
}

const MINUS = "−"

function numberFormat(locale: string, code: string, decimals: number): Intl.NumberFormat | null {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency", currency: code, currencyDisplay: "code",
      minimumFractionDigits: decimals, maximumFractionDigits: decimals,
    })
  } catch {
    return null
  }
}

/** True when the symbol ends in a letter ("KD", "KSh", "CFA"), which needs a space before a number. */
function needsSpace(symbol: string): boolean {
  return /\p{L}$/u.test(symbol)
}

export function formatMoneyIn(amount: number | null | undefined, style: MoneyStyle, opts: MoneyOptions = {}): string {
  const v = Number(amount ?? 0)
  const value = Number.isFinite(v) ? v : 0
  const code = (style.code || "GHS").toUpperCase()
  const decimals = opts.decimals ?? minorUnitsFor(code)
  const show = opts.showSymbol ?? style.showSymbol ?? true
  const symbol = opts.useCode ? code : (style.symbol?.trim() || preferredSymbol(code))
  const negative = value < 0
  const nf = numberFormat(style.locale ?? "en", code, decimals)

  if (!nf) {
    const n = Math.abs(value).toLocaleString("en", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    const body = show ? `${symbol}${needsSpace(symbol) ? " " : ""}${n}` : n
    return negative ? (opts.accounting ? `(${body})` : `${MINUS}${body}`) : body
  }

  // Format the absolute value and put the sign back ourselves, so negatives
  // read the same everywhere: −GH₵500.00 (or (GH₵500.00) in accounting style).
  const p = nf.formatToParts(Math.abs(value))
  const out: string[] = []
  for (let i = 0; i < p.length; i++) {
    const part = p[i]
    if (part.type === "currency") {
      if (!show) continue
      out.push(symbol)
      // The literal after/before the currency is CLDR's spacing for a CODE; we
      // decide spacing for the symbol instead.
      const next = p[i + 1]
      if (next?.type === "literal") { i++; if (needsSpace(symbol) || opts.useCode) out.push(" ") }
      continue
    }
    if (part.type === "literal" && p[i + 1]?.type === "currency") {
      if (show && (needsSpace(symbol) || opts.useCode)) out.push(" ")
      continue
    }
    out.push(part.value)
  }
  const body = out.join("").trim()
  if (!negative || Math.abs(value) < Math.pow(10, -decimals) / 2) return body
  return opts.accounting ? `(${body})` : `${MINUS}${body}`
}

/** Machine-friendly number for CSV: no symbol, no thousands separator, currency decimals. */
export function moneyForCsv(amount: number | null | undefined, code: string, decimals?: number): string {
  const d = decimals ?? minorUnitsFor(code)
  const v = Number(amount ?? 0)
  const n = Number.isFinite(v) ? v : 0
  // toFixed alone rounds 1.2345 down (binary drift); round first, the same way roundMoney does.
  const f = Math.pow(10, d)
  const r = Math.round(Number((Math.abs(n) * f).toPrecision(15))) / f
  return (n < 0 ? -r : r).toFixed(d)
}

export type ParsedMoney = { ok: true; value: number } | { ok: false; reason: string }

/**
 * Read an amount someone typed. Accepted: "1500", "1,500.50", "1 500.5",
 * "GH₵1,500", "-200", "(200)". Refused rather than guessed: "1.500,50" and
 * "1,50" (a comma used as a decimal point), and more decimals than allowed.
 */
export function parseMoneyInput(text: string, opts: { maxDecimals?: number } = {}): ParsedMoney {
  let s = (text ?? "").trim()
  if (!s) return { ok: false, reason: "Enter an amount." }
  let negative = false
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1) }
  s = s.replace(/[−‒-—]/g, "-")
  if (s.startsWith("-")) { negative = !negative; s = s.slice(1) }
  s = s.replace(/^[^\d.,\s]+/, "").replace(/[^\d.,\s]+$/, "").trim()   // symbols / codes either side
  s = s.replace(/[\s  ]/g, "")
  if (!/^[\d.,]+$/.test(s)) return { ok: false, reason: "Use digits, with a dot for decimals." }
  if (/,\d{1,2}$/.test(s) && !/\./.test(s)) return { ok: false, reason: "Use a dot for decimals (1,500.50), not a comma." }
  if (/\..*,/.test(s)) return { ok: false, reason: "Use a dot for decimals (1,500.50), not a comma." }
  if (/,(?!\d{3}(?:[,.]|$))/.test(s)) return { ok: false, reason: "Commas may only separate thousands (1,500,000)." }
  if ((s.match(/\./g) ?? []).length > 1) return { ok: false, reason: "Only one decimal point." }
  const plain = s.replace(/,/g, "")
  const dec = plain.split(".")[1]
  if (opts.maxDecimals !== undefined && dec && dec.length > opts.maxDecimals) {
    return { ok: false, reason: `At most ${opts.maxDecimals} decimal place${opts.maxDecimals === 1 ? "" : "s"}.` }
  }
  const value = Number(plain)
  if (!Number.isFinite(value)) return { ok: false, reason: "Not a number." }
  return { ok: true, value: negative ? -value : value }
}

/**
 * Round a FINAL money amount to the currency's minor units, half away from
 * zero, without binary drift (1.005 -> 1.01). Do not use on unit costs.
 */
export function roundMoney(amount: number, code: string): number {
  const d = minorUnitsFor(code)
  const f = Math.pow(10, d)
  const n = Math.abs(amount)
  const r = Math.round(Number((n * f).toPrecision(15))) / f
  return amount < 0 ? -r : r
}

/**
 * PDF-safe text. The built-in PDF fonts (Helvetica, WinAnsi) have no glyph for
 * ₵, ₦, ₹ and similar signs, or for the true minus sign, and print them as
 * garbage. The spec allows the ISO code in their place, so a PDF reads
 * "GHS 1,500.00" / "-GHS 500.00", which is unambiguous. $, £, € and ¥ render
 * and are kept.
 */
const PDF_UNSAFE_SYMBOLS: [RegExp, string][] = [
  [/GH₵\s?/g, "GHS "], [/₵\s?/g, "GHS "], [/₦\s?/g, "NGN "], [/₹\s?/g, "INR "], [/₱\s?/g, "PHP "],
  [/₩\s?/g, "KRW "], [/₫\s?/g, "VND "], [/₺\s?/g, "TRY "], [/₽\s?/g, "RUB "], [/₴\s?/g, "UAH "],
  [/฿\s?/g, "THB "], [/₪\s?/g, "ILS "], [/₸\s?/g, "KZT "], [/₼\s?/g, "AZN "], [/₾\s?/g, "GEL "],
  [/E£\s?/g, "EGP "], [/\u2212/g, "-"],
]
export function pdfSafeText(s: string): string {
  let out = s
  for (const [re, rep] of PDF_UNSAFE_SYMBOLS) out = out.replace(re, rep)
  return out
}

/** Apply pdfSafeText to every string inside an options object (arrays and plain objects, any depth). */
export function pdfSafeDeep<T>(value: T): T {
  if (typeof value === "string") return pdfSafeText(value) as unknown as T
  if (Array.isArray(value)) return value.map((v) => pdfSafeDeep(v)) as unknown as T
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const o: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) o[k] = pdfSafeDeep(v)
    return o as T
  }
  return value
}
