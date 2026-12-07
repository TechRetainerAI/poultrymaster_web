/**
 * Worldwide currency catalogue (regional settings, migration 587).
 *
 * WHERE THE DATA COMES FROM
 * -------------------------
 * - Which codes exist, and how many decimals each uses: ISO 4217 (maintained by
 *   SIX). The list of CURRENT codes is kept below, because the runtime's own
 *   list (`Intl.supportedValuesOf("currency")`) also carries retired codes such
 *   as BGN (replaced by the euro on 1 Jan 2026), HRK, SLL, ZWL and CUC.
 * - Names, symbols, decimal places and symbol placement: Unicode CLDR, read
 *   through the browser's `Intl` (DisplayNames + NumberFormat). Nothing here
 *   hand-copies a name or a decimal count that CLDR already knows.
 * - Which countries use which currency: ISO 3166 alpha-2 -> ISO 4217 table
 *   below. A currency can belong to many countries (EUR, XOF, XAF, XCD, USD)
 *   and a country can use more than one (Panama: PAB and USD).
 *
 * The financial identifier is always the ISO CODE, never a country or a symbol.
 *
 * Customer-facing names follow the product's wording where it differs from
 * CLDR's ("Cedi", not "Ghanaian Cedi"). The CLDR name is kept as `standardName`
 * and is searchable, so "Ghana Cedi" still finds the cedi.
 *
 * To update: add or retire a code in CURRENT_CODES / RETIRED_CODES and, for a
 * new code, its countries in COUNTRY_CURRENCIES. Everything else is derived.
 */

export interface CurrencyMeta {
  /** ISO 4217 alphabetic code, e.g. "GHS". The stored financial identifier. */
  code: string
  /** Customer-facing name, e.g. "Cedi". */
  name: string
  /** CLDR / ISO-style name, e.g. "Ghanaian Cedi". */
  standardName: string
  /** Preferred display symbol, e.g. "GH₵". Falls back to the code. */
  symbol: string
  /** ISO minor-unit precision: 2 for GHS, 0 for JPY, 3 for KWD. */
  minorUnits: number
  /** ISO 3166 alpha-2 codes of the countries/territories that use it. */
  countries: string[]
  /** Country names, in English, for display and search. */
  countryNames: string[]
  /** True for codes that are still legal tender. */
  current: boolean
  /** Extra search words: former names, common nicknames. */
  aliases: string[]
}

/** Codes a business may keep its books in today (ISO 4217, current, money only). */
export const CURRENT_CODES = [
  "AED", "AFN", "ALL", "AMD", "AOA", "ARS", "AUD", "AWG", "AZN", "BAM", "BBD", "BDT", "BHD", "BIF",
  "BMD", "BND", "BOB", "BRL", "BSD", "BTN", "BWP", "BYN", "BZD", "CAD", "CDF", "CHF", "CLP", "CNY",
  "COP", "CRC", "CUP", "CVE", "CZK", "DJF", "DKK", "DOP", "DZD", "EGP", "ERN", "ETB", "EUR", "FJD",
  "FKP", "GBP", "GEL", "GHS", "GIP", "GMD", "GNF", "GTQ", "GYD", "HKD", "HNL", "HTG", "HUF", "IDR",
  "ILS", "INR", "IQD", "IRR", "ISK", "JMD", "JOD", "JPY", "KES", "KGS", "KHR", "KMF", "KPW", "KRW",
  "KWD", "KYD", "KZT", "LAK", "LBP", "LKR", "LRD", "LSL", "LYD", "MAD", "MDL", "MGA", "MKD", "MMK",
  "MNT", "MOP", "MRU", "MUR", "MVR", "MWK", "MXN", "MYR", "MZN", "NAD", "NGN", "NIO", "NOK", "NPR",
  "NZD", "OMR", "PAB", "PEN", "PGK", "PHP", "PKR", "PLN", "PYG", "QAR", "RON", "RSD", "RUB", "RWF",
  "SAR", "SBD", "SCR", "SDG", "SEK", "SGD", "SHP", "SLE", "SOS", "SRD", "SSP", "STN", "SVC", "SYP",
  "SZL", "THB", "TJS", "TMT", "TND", "TOP", "TRY", "TTD", "TWD", "TZS", "UAH", "UGX", "USD", "UYU",
  "UZS", "VES", "VND", "VUV", "WST", "XAF", "XCD", "XCG", "XOF", "XPF", "YER", "ZAR", "ZMW", "ZWG",
] as const

/**
 * Retired codes kept so old records still read correctly. Never offered for a
 * new company. GHC is the pre-2007 cedi (10,000 GHC = 1 GHS): it is NOT a
 * spelling of GHS, so it is never silently treated as one.
 */
export const RETIRED_CODES: Record<string, { name: string; replacedBy?: string; note?: string }> = {
  GHC: { name: "Old Cedi (before 2007)", replacedBy: "GHS", note: "10,000 GHC = 1 GHS" },
  BGN: { name: "Bulgarian Lev", replacedBy: "EUR" },
  HRK: { name: "Croatian Kuna", replacedBy: "EUR" },
  ANG: { name: "Netherlands Antillean Guilder", replacedBy: "XCG" },
  SLL: { name: "Sierra Leonean Leone (old)", replacedBy: "SLE" },
  ZWL: { name: "Zimbabwean Dollar (2009)", replacedBy: "ZWG" },
  CUC: { name: "Cuban Convertible Peso", replacedBy: "CUP" },
  VEF: { name: "Venezuelan Bolívar (2008)", replacedBy: "VES" },
  MRO: { name: "Mauritanian Ouguiya (old)", replacedBy: "MRU" },
  STD: { name: "São Tomé Dobra (old)", replacedBy: "STN" },
}

/**
 * Not money a business keeps books in: precious metals, IMF/fund units,
 * testing codes. Never selectable. Mirrors the list in spgenericregional_save.
 */
export const NON_BUSINESS_CODES = new Set([
  "XAU", "XAG", "XPT", "XPD", "XTS", "XXX", "XDR", "XSU", "XUA", "XBA", "XBB", "XBC", "XBD",
  "BOV", "CHE", "CHW", "CLF", "COU", "MXV", "UYI", "UYW", "USN", "USS",
])

/** ISO 3166 alpha-2 -> currencies in use. First entry is the main one. */
const COUNTRY_CURRENCIES: Record<string, string[]> = {
  AD: ["EUR"], AE: ["AED"], AF: ["AFN"], AG: ["XCD"], AI: ["XCD"], AL: ["ALL"], AM: ["AMD"], AO: ["AOA"],
  AR: ["ARS"], AS: ["USD"], AT: ["EUR"], AU: ["AUD"], AW: ["AWG"], AX: ["EUR"], AZ: ["AZN"], BA: ["BAM"],
  BB: ["BBD"], BD: ["BDT"], BE: ["EUR"], BF: ["XOF"], BG: ["EUR"], BH: ["BHD"], BI: ["BIF"], BJ: ["XOF"],
  BL: ["EUR"], BM: ["BMD"], BN: ["BND"], BO: ["BOB"], BQ: ["USD"], BR: ["BRL"], BS: ["BSD"], BT: ["BTN", "INR"],
  BV: ["NOK"], BW: ["BWP"], BY: ["BYN"], BZ: ["BZD"], CA: ["CAD"], CC: ["AUD"], CD: ["CDF"], CF: ["XAF"],
  CG: ["XAF"], CH: ["CHF"], CI: ["XOF"], CK: ["NZD"], CL: ["CLP"], CM: ["XAF"], CN: ["CNY"], CO: ["COP"],
  CR: ["CRC"], CU: ["CUP"], CV: ["CVE"], CW: ["XCG"], CX: ["AUD"], CY: ["EUR"], CZ: ["CZK"], DE: ["EUR"],
  DJ: ["DJF"], DK: ["DKK"], DM: ["XCD"], DO: ["DOP"], DZ: ["DZD"], EC: ["USD"], EE: ["EUR"], EG: ["EGP"],
  EH: ["MAD"], ER: ["ERN"], ES: ["EUR"], ET: ["ETB"], FI: ["EUR"], FJ: ["FJD"], FK: ["FKP"], FM: ["USD"],
  FO: ["DKK"], FR: ["EUR"], GA: ["XAF"], GB: ["GBP"], GD: ["XCD"], GE: ["GEL"], GF: ["EUR"], GG: ["GBP"],
  GH: ["GHS"], GI: ["GIP"], GL: ["DKK"], GM: ["GMD"], GN: ["GNF"], GP: ["EUR"], GQ: ["XAF"], GR: ["EUR"],
  GS: ["GBP"], GT: ["GTQ"], GU: ["USD"], GW: ["XOF"], GY: ["GYD"], HK: ["HKD"], HM: ["AUD"], HN: ["HNL"],
  HR: ["EUR"], HT: ["HTG"], HU: ["HUF"], ID: ["IDR"], IE: ["EUR"], IL: ["ILS"], IM: ["GBP"], IN: ["INR"],
  IO: ["USD"], IQ: ["IQD"], IR: ["IRR"], IS: ["ISK"], IT: ["EUR"], JE: ["GBP"], JM: ["JMD"], JO: ["JOD"],
  JP: ["JPY"], KE: ["KES"], KG: ["KGS"], KH: ["KHR"], KI: ["AUD"], KM: ["KMF"], KN: ["XCD"], KP: ["KPW"],
  KR: ["KRW"], KW: ["KWD"], KY: ["KYD"], KZ: ["KZT"], LA: ["LAK"], LB: ["LBP"], LC: ["XCD"], LI: ["CHF"],
  LK: ["LKR"], LR: ["LRD"], LS: ["LSL", "ZAR"], LT: ["EUR"], LU: ["EUR"], LV: ["EUR"], LY: ["LYD"], MA: ["MAD"],
  MC: ["EUR"], MD: ["MDL"], ME: ["EUR"], MF: ["EUR"], MG: ["MGA"], MH: ["USD"], MK: ["MKD"], ML: ["XOF"],
  MM: ["MMK"], MN: ["MNT"], MO: ["MOP"], MP: ["USD"], MQ: ["EUR"], MR: ["MRU"], MS: ["XCD"], MT: ["EUR"],
  MU: ["MUR"], MV: ["MVR"], MW: ["MWK"], MX: ["MXN"], MY: ["MYR"], MZ: ["MZN"], NA: ["NAD", "ZAR"], NC: ["XPF"],
  NE: ["XOF"], NF: ["AUD"], NG: ["NGN"], NI: ["NIO"], NL: ["EUR"], NO: ["NOK"], NP: ["NPR"], NR: ["AUD"],
  NU: ["NZD"], NZ: ["NZD"], OM: ["OMR"], PA: ["PAB", "USD"], PE: ["PEN"], PF: ["XPF"], PG: ["PGK"], PH: ["PHP"],
  PK: ["PKR"], PL: ["PLN"], PM: ["EUR"], PN: ["NZD"], PR: ["USD"], PS: ["ILS", "JOD"], PT: ["EUR"], PW: ["USD"],
  PY: ["PYG"], QA: ["QAR"], RE: ["EUR"], RO: ["RON"], RS: ["RSD"], RU: ["RUB"], RW: ["RWF"], SA: ["SAR"],
  SB: ["SBD"], SC: ["SCR"], SD: ["SDG"], SE: ["SEK"], SG: ["SGD"], SH: ["SHP"], SI: ["EUR"], SJ: ["NOK"],
  SK: ["EUR"], SL: ["SLE"], SM: ["EUR"], SN: ["XOF"], SO: ["SOS"], SR: ["SRD"], SS: ["SSP"], ST: ["STN"],
  SV: ["USD", "SVC"], SX: ["XCG"], SY: ["SYP"], SZ: ["SZL", "ZAR"], TC: ["USD"], TD: ["XAF"], TF: ["EUR"], TG: ["XOF"],
  TH: ["THB"], TJ: ["TJS"], TK: ["NZD"], TL: ["USD"], TM: ["TMT"], TN: ["TND"], TO: ["TOP"], TR: ["TRY"],
  TT: ["TTD"], TV: ["AUD"], TW: ["TWD"], TZ: ["TZS"], UA: ["UAH"], UG: ["UGX"], UM: ["USD"], US: ["USD"],
  UY: ["UYU"], UZ: ["UZS"], VA: ["EUR"], VC: ["XCD"], VE: ["VES"], VG: ["USD"], VI: ["USD"], VN: ["VND"],
  VU: ["VUV"], WF: ["XPF"], WS: ["WST"], XK: ["EUR"], YE: ["YER"], YT: ["EUR"], ZA: ["ZAR"], ZM: ["ZMW"],
  ZW: ["ZWG", "USD"],
}

/** Product wording where it differs from CLDR's English name. */
const NAME_OVERRIDES: Record<string, string> = {
  GHS: "Cedi",
  NGN: "Naira",
  GBP: "Pound Sterling",
  ZAR: "Rand",
  XOF: "West African CFA Franc",
  XAF: "Central African CFA Franc",
}

/**
 * Preferred symbols where CLDR's English "symbol" is just the code. Only codes
 * whose local symbol is settled and unambiguous are listed.
 */
const SYMBOL_OVERRIDES: Record<string, string> = {
  GHS: "GH₵", NGN: "₦", ZAR: "R", KES: "KSh", UGX: "USh", TZS: "TSh", KWD: "KD", BHD: "BD",
  XOF: "CFA", XAF: "FCFA", EGP: "E£", UAH: "₴", PHP: "₱", THB: "฿", KRW: "₩", VND: "₫",
  TRY: "₺", RUB: "₽", PLN: "zł", ZMW: "ZK", RWF: "FRw", ETB: "Br", MAD: "DH",
}

/** Extra search words. */
const ALIASES: Record<string, string[]> = {
  GHS: ["Ghana Cedi", "Ghanaian Cedi", "cedis", "pesewa", "GH¢", "₵", "GHC"],
  USD: ["dollar", "US dollar", "American dollar", "greenback"],
  GBP: ["pound", "British pound", "sterling", "UK"],
  EUR: ["euro", "eurozone", "European Union", "EU"],
  NGN: ["Nigerian Naira", "kobo"],
  XOF: ["CFA", "BCEAO", "West Africa"],
  XAF: ["CFA", "BEAC", "Central Africa"],
  XCD: ["East Caribbean", "EC dollar"],
  CNY: ["renminbi", "RMB", "yuan"],
  JPY: ["Japanese yen", "yen"],
  AED: ["dirham", "UAE"],
  INR: ["rupee"],
  KES: ["Kenyan shilling", "bob"],
}

let display: Intl.DisplayNames | null | undefined
let regionNames: Intl.DisplayNames | null | undefined

function currencyDisplay(): Intl.DisplayNames | null {
  if (display === undefined) {
    try { display = new Intl.DisplayNames(["en"], { type: "currency" }) } catch { display = null }
  }
  return display
}

/** "GH" -> "Ghana". Exported for the time zone catalogue. */
export function countryName(cc: string): string {
  if (regionNames === undefined) {
    try { regionNames = new Intl.DisplayNames(["en"], { type: "region" }) } catch { regionNames = null }
  }
  try { return regionNames?.of(cc) ?? cc } catch { return cc }
}

function cldrSymbol(code: string): string {
  for (const currencyDisplay of ["symbol", "narrowSymbol"] as const) {
    try {
      const part = new Intl.NumberFormat("en", { style: "currency", currency: code, currencyDisplay })
        .formatToParts(1).find((p) => p.type === "currency")?.value
      if (part && part !== code) return part
    } catch { /* unknown to this runtime */ }
  }
  return code
}

/** ISO minor units, read from CLDR via Intl. 2 when the runtime does not know the code. */
export function minorUnitsFor(code: string | null | undefined): number {
  const c = (code ?? "").trim().toUpperCase()
  if (c === "GHC") return 2
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: c }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

const byCountry = (() => {
  const m = new Map<string, string[]>()
  for (const [cc, codes] of Object.entries(COUNTRY_CURRENCIES)) {
    for (const code of codes) {
      const list = m.get(code) ?? []
      list.push(cc)
      m.set(code, list)
    }
  }
  return m
})()

function build(code: string): CurrencyMeta {
  const c = code.toUpperCase()
  const retired = RETIRED_CODES[c]
  let standard = c
  try { standard = currencyDisplay()?.of(c) ?? c } catch { /* keep code */ }
  if (retired) standard = retired.name
  const countries = byCountry.get(c) ?? []
  const countryNames = countries.map(countryName)
  return {
    code: c,
    name: NAME_OVERRIDES[c] ?? standard,
    standardName: standard,
    symbol: SYMBOL_OVERRIDES[c] ?? (retired ? c : cldrSymbol(c)),
    minorUnits: minorUnitsFor(c),
    countries,
    countryNames,
    current: (CURRENT_CODES as readonly string[]).includes(c),
    aliases: ALIASES[c] ?? [],
  }
}

let cache: CurrencyMeta[] | null = null
const one = new Map<string, CurrencyMeta>()

/** Every selectable currency, alphabetical by name. Built once. */
export function selectableCurrencies(): CurrencyMeta[] {
  if (!cache) {
    cache = CURRENT_CODES.filter((c) => !NON_BUSINESS_CODES.has(c)).map(build)
      .sort((a, b) => a.name.localeCompare(b.name, "en"))
  }
  return cache
}

/** Metadata for any code, current or retired. Undefined for an empty code. */
export function currencyMeta(code: string | null | undefined): CurrencyMeta | undefined {
  const c = (code ?? "").trim().toUpperCase()
  if (!c) return undefined
  if (!one.has(c)) one.set(c, build(c))
  return one.get(c)
}

/** The preferred display symbol for a code: "GHS" -> "GH₵". */
export function preferredSymbol(code: string | null | undefined): string {
  return currencyMeta(code)?.symbol ?? (code ?? "").toUpperCase()
}

/** "Cedi (GHS) — GH₵ — Ghana" (long lists of countries are shortened). */
export function currencyLabel(m: CurrencyMeta): string {
  const where = m.countryNames.length === 0 ? "" :
    m.countryNames.length <= 3 ? m.countryNames.join(", ") :
    `${m.countryNames.slice(0, 2).join(", ")} +${m.countryNames.length - 2} more`
  return [`${m.name} (${m.code})`, m.symbol !== m.code ? m.symbol : null, where || null].filter(Boolean).join(" — ")
}

/** Lower-case, accents and punctuation removed, spaces collapsed. */
export function normalizeSearch(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[−‐-―]/g, "-").replace(/[^\p{L}\p{N}$€£¥₵₦₹₩₫₺₽₴₱฿¢+\-/:]+/gu, " ").trim()
}

/** Case-insensitive match on name, standard name, code, symbol, countries, aliases. */
export function currencyMatches(m: CurrencyMeta, query: string): boolean {
  const q = normalizeSearch(query)
  if (!q) return true
  const hay = normalizeSearch([m.name, m.standardName, m.code, m.symbol, ...m.countryNames, ...m.countries, ...m.aliases].join(" | "))
  return q.split(" ").every((w) => hay.includes(w))
}

/**
 * Rank matches so an exact code or symbol comes first, then names, then the
 * rest alphabetically. Nothing is auto-selected: the caller only orders.
 */
export function searchCurrencies(query: string, list: CurrencyMeta[] = selectableCurrencies()): CurrencyMeta[] {
  const q = normalizeSearch(query)
  if (!q) return list
  const score = (m: CurrencyMeta) => {
    if (normalizeSearch(m.code) === q) return 0
    if (normalizeSearch(m.symbol) === q) return 1
    if (normalizeSearch(m.name).startsWith(q)) return 2
    if (m.countryNames.some((n) => normalizeSearch(n).startsWith(q))) return 3
    return 4
  }
  return list.filter((m) => currencyMatches(m, query))
    .map((m) => [score(m), m] as const)
    .sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name, "en"))
    .map(([, m]) => m)
}

/** Main currency of a country, for setup hints ("GH" -> "GHS"). */
export function currencyForCountry(cc: string): string | undefined {
  return COUNTRY_CURRENCIES[cc.toUpperCase()]?.[0]
}
