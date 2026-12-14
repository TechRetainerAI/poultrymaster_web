// Country catalogue for the Organization Profile pickers.
//
// The source of truth is the ISO 3166-1 alpha-2 code list below; every country
// NAME is derived at runtime from Intl.DisplayNames (type: "region") via
// countryName() in the currency catalogue — so names are never hand-maintained
// and come out localised/CLDR-correct ("GH" -> "Ghana"). A code the runtime
// does not recognise (name === code) is dropped rather than shown as a raw code.
//
// What we STORE is the display name (e.g. "Ghana"), to stay compatible with the
// old free-text Country box; the picker resolves a value by name OR code, so a
// legacy "Ghana" still selects correctly. currencyForCountry() in the currency
// catalogue maps a code to its main currency when a location should hint a
// default currency.

import { countryName, currencyForCountry } from "@/lib/regional/currency-catalog"

export interface CountryMeta {
  /** ISO 3166-1 alpha-2 code, e.g. "GH". */
  code: string
  /** Localised display name, e.g. "Ghana". */
  name: string
}

// ISO 3166-1 alpha-2 (officially assigned). Names are derived, not stored here.
export const ISO_COUNTRY_CODES: string[] = [
  "AD","AE","AF","AG","AI","AL","AM","AO","AQ","AR","AS","AT","AU","AW","AX","AZ",
  "BA","BB","BD","BE","BF","BG","BH","BI","BJ","BL","BM","BN","BO","BQ","BR","BS",
  "BT","BV","BW","BY","BZ","CA","CC","CD","CF","CG","CH","CI","CK","CL","CM","CN",
  "CO","CR","CU","CV","CW","CX","CY","CZ","DE","DJ","DK","DM","DO","DZ","EC","EE",
  "EG","EH","ER","ES","ET","FI","FJ","FK","FM","FO","FR","GA","GB","GD","GE","GF",
  "GG","GH","GI","GL","GM","GN","GP","GQ","GR","GS","GT","GU","GW","GY","HK","HM",
  "HN","HR","HT","HU","ID","IE","IL","IM","IN","IO","IQ","IR","IS","IT","JE","JM",
  "JO","JP","KE","KG","KH","KI","KM","KN","KP","KR","KW","KY","KZ","LA","LB","LC",
  "LI","LK","LR","LS","LT","LU","LV","LY","MA","MC","MD","ME","MF","MG","MH","MK",
  "ML","MM","MN","MO","MP","MQ","MR","MS","MT","MU","MV","MW","MX","MY","MZ","NA",
  "NC","NE","NF","NG","NI","NL","NO","NP","NR","NU","NZ","OM","PA","PE","PF","PG",
  "PH","PK","PL","PM","PN","PR","PS","PT","PW","PY","QA","RE","RO","RS","RU","RW",
  "SA","SB","SC","SD","SE","SG","SH","SI","SJ","SK","SL","SM","SN","SO","SR","SS",
  "ST","SV","SX","SY","SZ","TC","TD","TF","TG","TH","TJ","TK","TL","TM","TN","TO",
  "TR","TT","TV","TW","TZ","UA","UG","UM","US","UY","UZ","VA","VC","VE","VG","VI",
  "VN","VU","WF","WS","YE","YT","ZA","ZM","ZW",
]

let _cache: CountryMeta[] | null = null

/** Every country the runtime can name, sorted by name. Memoised per process. */
export function selectableCountries(): CountryMeta[] {
  if (_cache) return _cache
  const seen = new Set<string>()
  const out: CountryMeta[] = []
  for (const code of ISO_COUNTRY_CODES) {
    const cc = code.toUpperCase()
    if (seen.has(cc)) continue
    seen.add(cc)
    const name = countryName(cc)
    if (!name || name === cc) continue // runtime does not know this region
    out.push({ code: cc, name })
  }
  out.sort((a, b) => a.name.localeCompare(b.name))
  _cache = out
  return out
}

function norm(s: string): string {
  return (s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()
}

/**
 * Resolve a stored value to a country. Accepts the display name ("Ghana", what
 * we store) or an alpha-2 code ("GH", legacy/convenience). Returns undefined
 * when nothing matches so the picker shows its placeholder.
 */
export function countryMeta(value: string | null | undefined): CountryMeta | undefined {
  const v = (value ?? "").trim()
  if (!v) return undefined
  const list = selectableCountries()
  const up = v.toUpperCase()
  if (up.length === 2) {
    const byCode = list.find((c) => c.code === up)
    if (byCode) return byCode
  }
  const n = norm(v)
  return list.find((c) => norm(c.name) === n)
}

/** Main currency code for a country, for hinting a default currency ("Ghana"/"GH" -> "GHS"). */
export function currencyForCountryValue(value: string | null | undefined): string | undefined {
  const m = countryMeta(value)
  return m ? currencyForCountry(m.code) : undefined
}

/** Filter + rank: name-prefix first, then code, then substring. */
export function searchCountries(query: string, list: CountryMeta[] = selectableCountries()): CountryMeta[] {
  const q = norm(query)
  if (!q) return list
  const scored: { m: CountryMeta; rank: number }[] = []
  for (const m of list) {
    const name = norm(m.name)
    const code = m.code.toLowerCase()
    let rank = 0
    if (name.startsWith(q)) rank = 4
    else if (code === q) rank = 3
    else if (code.startsWith(q)) rank = 2
    else if (name.includes(q)) rank = 1
    if (rank > 0) scored.push({ m, rank })
  }
  scored.sort((a, b) => b.rank - a.rank || a.m.name.localeCompare(b.m.name))
  return scored.map((s) => s.m)
}
