/**
 * Worldwide time zone catalogue (regional settings, migration 587).
 *
 * The ZONES THEMSELVES come from the server (GET /CompanyTime/zones), which reads
 * Postgres's own tz database -- the same one that does every AT TIME ZONE -- so
 * anything listed is guaranteed to save. This file only adds what that list
 * lacks: the COUNTRY of each zone (from the IANA zone.tab table), a readable
 * city/region, search words, and the offset at a given instant.
 *
 * Offsets are never stored: `offsetMinutesAt(zone, instant)` asks Intl for the
 * offset in force at that instant, so New York shows UTC−05:00 in winter and
 * UTC−04:00 in summer while the stored id stays America/New_York.
 *
 * Countries with several zones (US, Canada, Australia, Brazil, Russia, ...) list
 * each zone separately ("United States — Chicago"), never one "United States".
 *
 * To update after an IANA release: add the new zone id under its country in
 * ZONE_COUNTRIES. A zone missing here still works; it is labelled from its id.
 */

import { countryName, normalizeSearch } from "./currency-catalog"

/** country -> its zones (IANA zone.tab, canonical ids). */
const ZONE_COUNTRIES: Record<string, string> = {
  AD: "Europe/Andorra", AE: "Asia/Dubai", AF: "Asia/Kabul", AG: "America/Antigua", AI: "America/Anguilla",
  AL: "Europe/Tirane", AM: "Asia/Yerevan", AO: "Africa/Luanda",
  AQ: "Antarctica/McMurdo Antarctica/Casey Antarctica/Davis Antarctica/Mawson Antarctica/Palmer Antarctica/Rothera Antarctica/Syowa Antarctica/Troll Antarctica/Vostok Antarctica/DumontDUrville",
  AR: "America/Argentina/Buenos_Aires America/Argentina/Cordoba America/Argentina/Salta America/Argentina/Jujuy America/Argentina/Tucuman America/Argentina/Catamarca America/Argentina/La_Rioja America/Argentina/San_Juan America/Argentina/Mendoza America/Argentina/San_Luis America/Argentina/Rio_Gallegos America/Argentina/Ushuaia",
  AS: "Pacific/Pago_Pago", AT: "Europe/Vienna",
  AU: "Australia/Sydney Australia/Melbourne Australia/Brisbane Australia/Adelaide Australia/Perth Australia/Darwin Australia/Hobart Australia/Lord_Howe Australia/Broken_Hill Australia/Lindeman Australia/Eucla Antarctica/Macquarie",
  AW: "America/Aruba", AX: "Europe/Mariehamn", AZ: "Asia/Baku", BA: "Europe/Sarajevo", BB: "America/Barbados",
  BD: "Asia/Dhaka", BE: "Europe/Brussels", BF: "Africa/Ouagadougou", BG: "Europe/Sofia", BH: "Asia/Bahrain",
  BI: "Africa/Bujumbura", BJ: "Africa/Porto-Novo", BL: "America/St_Barthelemy", BM: "Atlantic/Bermuda",
  BN: "Asia/Brunei", BO: "America/La_Paz", BQ: "America/Kralendijk",
  BR: "America/Sao_Paulo America/Noronha America/Belem America/Fortaleza America/Recife America/Araguaina America/Maceio America/Bahia America/Campo_Grande America/Cuiaba America/Santarem America/Porto_Velho America/Boa_Vista America/Manaus America/Eirunepe America/Rio_Branco",
  BS: "America/Nassau", BT: "Asia/Thimphu", BW: "Africa/Gaborone", BY: "Europe/Minsk", BZ: "America/Belize",
  CA: "America/Toronto America/Vancouver America/Edmonton America/Winnipeg America/Halifax America/St_Johns America/Regina America/Glace_Bay America/Moncton America/Goose_Bay America/Iqaluit America/Resolute America/Rankin_Inlet America/Swift_Current America/Cambridge_Bay America/Inuvik America/Creston America/Dawson_Creek America/Fort_Nelson America/Whitehorse America/Dawson America/Atikokan America/Blanc-Sablon",
  CC: "Indian/Cocos", CD: "Africa/Kinshasa Africa/Lubumbashi", CF: "Africa/Bangui", CG: "Africa/Brazzaville",
  CH: "Europe/Zurich", CI: "Africa/Abidjan", CK: "Pacific/Rarotonga",
  CL: "America/Santiago America/Punta_Arenas Pacific/Easter", CM: "Africa/Douala", CN: "Asia/Shanghai Asia/Urumqi",
  CO: "America/Bogota", CR: "America/Costa_Rica", CU: "America/Havana", CV: "Atlantic/Cape_Verde",
  CW: "America/Curacao", CX: "Indian/Christmas", CY: "Asia/Nicosia Asia/Famagusta", CZ: "Europe/Prague",
  DE: "Europe/Berlin Europe/Busingen", DJ: "Africa/Djibouti", DK: "Europe/Copenhagen", DM: "America/Dominica",
  DO: "America/Santo_Domingo", DZ: "Africa/Algiers", EC: "America/Guayaquil Pacific/Galapagos", EE: "Europe/Tallinn",
  EG: "Africa/Cairo", EH: "Africa/El_Aaiun", ER: "Africa/Asmara", ES: "Europe/Madrid Africa/Ceuta Atlantic/Canary",
  ET: "Africa/Addis_Ababa", FI: "Europe/Helsinki", FJ: "Pacific/Fiji", FK: "Atlantic/Stanley",
  FM: "Pacific/Chuuk Pacific/Pohnpei Pacific/Kosrae", FO: "Atlantic/Faroe", FR: "Europe/Paris", GA: "Africa/Libreville",
  GB: "Europe/London", GD: "America/Grenada", GE: "Asia/Tbilisi", GF: "America/Cayenne", GG: "Europe/Guernsey",
  GH: "Africa/Accra", GI: "Europe/Gibraltar", GL: "America/Nuuk America/Danmarkshavn America/Scoresbysund America/Thule",
  GM: "Africa/Banjul", GN: "Africa/Conakry", GP: "America/Guadeloupe", GQ: "Africa/Malabo", GR: "Europe/Athens",
  GS: "Atlantic/South_Georgia", GT: "America/Guatemala", GU: "Pacific/Guam", GW: "Africa/Bissau", GY: "America/Guyana",
  HK: "Asia/Hong_Kong", HN: "America/Tegucigalpa", HR: "Europe/Zagreb", HT: "America/Port-au-Prince",
  HU: "Europe/Budapest", ID: "Asia/Jakarta Asia/Pontianak Asia/Makassar Asia/Jayapura", IE: "Europe/Dublin",
  IL: "Asia/Jerusalem", IM: "Europe/Isle_of_Man", IN: "Asia/Kolkata", IO: "Indian/Chagos", IQ: "Asia/Baghdad",
  IR: "Asia/Tehran", IS: "Atlantic/Reykjavik", IT: "Europe/Rome", JE: "Europe/Jersey", JM: "America/Jamaica",
  JO: "Asia/Amman", JP: "Asia/Tokyo", KE: "Africa/Nairobi", KG: "Asia/Bishkek", KH: "Asia/Phnom_Penh",
  KI: "Pacific/Tarawa Pacific/Kanton Pacific/Kiritimati", KM: "Indian/Comoro", KN: "America/St_Kitts",
  KP: "Asia/Pyongyang", KR: "Asia/Seoul", KW: "Asia/Kuwait", KY: "America/Cayman",
  KZ: "Asia/Almaty Asia/Qyzylorda Asia/Qostanay Asia/Aqtobe Asia/Aqtau Asia/Atyrau Asia/Oral", LA: "Asia/Vientiane",
  LB: "Asia/Beirut", LC: "America/St_Lucia", LI: "Europe/Vaduz", LK: "Asia/Colombo", LR: "Africa/Monrovia",
  LS: "Africa/Maseru", LT: "Europe/Vilnius", LU: "Europe/Luxembourg", LV: "Europe/Riga", LY: "Africa/Tripoli",
  MA: "Africa/Casablanca", MC: "Europe/Monaco", MD: "Europe/Chisinau", ME: "Europe/Podgorica", MF: "America/Marigot",
  MG: "Indian/Antananarivo", MH: "Pacific/Majuro Pacific/Kwajalein", MK: "Europe/Skopje", ML: "Africa/Bamako",
  MM: "Asia/Yangon", MN: "Asia/Ulaanbaatar Asia/Hovd Asia/Choibalsan", MO: "Asia/Macau", MP: "Pacific/Saipan",
  MQ: "America/Martinique", MR: "Africa/Nouakchott", MS: "America/Montserrat", MT: "Europe/Malta",
  MU: "Indian/Mauritius", MV: "Indian/Maldives", MW: "Africa/Blantyre",
  MX: "America/Mexico_City America/Cancun America/Merida America/Monterrey America/Matamoros America/Chihuahua America/Ciudad_Juarez America/Ojinaga America/Mazatlan America/Bahia_Banderas America/Hermosillo America/Tijuana",
  MY: "Asia/Kuala_Lumpur Asia/Kuching", MZ: "Africa/Maputo", NA: "Africa/Windhoek", NC: "Pacific/Noumea",
  NE: "Africa/Niamey", NF: "Pacific/Norfolk", NG: "Africa/Lagos", NI: "America/Managua", NL: "Europe/Amsterdam",
  NO: "Europe/Oslo", NP: "Asia/Kathmandu", NR: "Pacific/Nauru", NU: "Pacific/Niue",
  NZ: "Pacific/Auckland Pacific/Chatham", OM: "Asia/Muscat", PA: "America/Panama", PE: "America/Lima",
  PF: "Pacific/Tahiti Pacific/Marquesas Pacific/Gambier", PG: "Pacific/Port_Moresby Pacific/Bougainville",
  PH: "Asia/Manila", PK: "Asia/Karachi", PL: "Europe/Warsaw", PM: "America/Miquelon", PN: "Pacific/Pitcairn",
  PR: "America/Puerto_Rico", PS: "Asia/Gaza Asia/Hebron", PT: "Europe/Lisbon Atlantic/Madeira Atlantic/Azores",
  PW: "Pacific/Palau", PY: "America/Asuncion", QA: "Asia/Qatar", RE: "Indian/Reunion", RO: "Europe/Bucharest",
  RS: "Europe/Belgrade",
  RU: "Europe/Moscow Europe/Kaliningrad Europe/Kirov Europe/Volgograd Europe/Astrakhan Europe/Saratov Europe/Ulyanovsk Europe/Samara Asia/Yekaterinburg Asia/Omsk Asia/Novosibirsk Asia/Barnaul Asia/Tomsk Asia/Novokuznetsk Asia/Krasnoyarsk Asia/Irkutsk Asia/Chita Asia/Yakutsk Asia/Khandyga Asia/Vladivostok Asia/Ust-Nera Asia/Magadan Asia/Sakhalin Asia/Srednekolymsk Asia/Kamchatka Asia/Anadyr",
  RW: "Africa/Kigali", SA: "Asia/Riyadh", SB: "Pacific/Guadalcanal", SC: "Indian/Mahe", SD: "Africa/Khartoum",
  SE: "Europe/Stockholm", SG: "Asia/Singapore", SH: "Atlantic/St_Helena", SI: "Europe/Ljubljana",
  SJ: "Arctic/Longyearbyen", SK: "Europe/Bratislava", SL: "Africa/Freetown", SM: "Europe/San_Marino",
  SN: "Africa/Dakar", SO: "Africa/Mogadishu", SR: "America/Paramaribo", SS: "Africa/Juba", ST: "Africa/Sao_Tome",
  SV: "America/El_Salvador", SX: "America/Lower_Princes", SY: "Asia/Damascus", SZ: "Africa/Mbabane",
  TC: "America/Grand_Turk", TD: "Africa/Ndjamena", TF: "Indian/Kerguelen", TG: "Africa/Lome", TH: "Asia/Bangkok",
  TJ: "Asia/Dushanbe", TK: "Pacific/Fakaofo", TL: "Asia/Dili", TM: "Asia/Ashgabat", TN: "Africa/Tunis",
  TO: "Pacific/Tongatapu", TR: "Europe/Istanbul", TT: "America/Port_of_Spain", TV: "Pacific/Funafuti",
  TW: "Asia/Taipei", TZ: "Africa/Dar_es_Salaam", UA: "Europe/Kyiv Europe/Simferopol", UG: "Africa/Kampala",
  UM: "Pacific/Midway Pacific/Wake",
  US: "America/New_York America/Chicago America/Denver America/Los_Angeles America/Phoenix America/Anchorage Pacific/Honolulu America/Detroit America/Boise America/Juneau America/Sitka America/Metlakatla America/Yakutat America/Nome America/Adak America/Menominee America/Kentucky/Louisville America/Kentucky/Monticello America/Indiana/Indianapolis America/Indiana/Vincennes America/Indiana/Winamac America/Indiana/Marengo America/Indiana/Petersburg America/Indiana/Vevay America/Indiana/Tell_City America/Indiana/Knox America/North_Dakota/Center America/North_Dakota/New_Salem America/North_Dakota/Beulah",
  UY: "America/Montevideo", UZ: "Asia/Tashkent Asia/Samarkand", VA: "Europe/Vatican", VC: "America/St_Vincent",
  VE: "America/Caracas", VG: "America/Tortola", VI: "America/St_Thomas", VN: "Asia/Ho_Chi_Minh", VU: "Pacific/Efate",
  WF: "Pacific/Wallis", WS: "Pacific/Apia", YE: "Asia/Aden", YT: "Indian/Mayotte", ZA: "Africa/Johannesburg",
  ZM: "Africa/Lusaka", ZW: "Africa/Harare",
}

/**
 * Old names the tz database still accepts. A company saved on one keeps working
 * (it resolves and saves); the list shows it only while it is the saved value.
 */
const LEGACY_ALIASES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata", "Asia/Saigon": "Asia/Ho_Chi_Minh", "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon", "Europe/Kiev": "Europe/Kyiv", "America/Godthab": "America/Nuuk",
  "Asia/Ulan_Bator": "Asia/Ulaanbaatar", "Atlantic/Faeroe": "Atlantic/Faroe", "Africa/Asmera": "Africa/Asmara",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires", "America/Indianapolis": "America/Indiana/Indianapolis",
  "Asia/Chongqing": "Asia/Shanghai", "Asia/Harbin": "Asia/Shanghai", "Asia/Tel_Aviv": "Asia/Jerusalem",
  "Pacific/Truk": "Pacific/Chuuk", "Pacific/Ponape": "Pacific/Pohnpei", "Pacific/Enderbury": "Pacific/Kanton",
  "US/Eastern": "America/New_York", "US/Central": "America/Chicago", "US/Mountain": "America/Denver",
  "US/Pacific": "America/Los_Angeles", "US/Alaska": "America/Anchorage", "US/Hawaii": "Pacific/Honolulu",
  "US/Arizona": "America/Phoenix", "GB": "Europe/London", "Japan": "Asia/Tokyo", "Singapore": "Asia/Singapore",
  "Egypt": "Africa/Cairo", "Turkey": "Europe/Istanbul", "Hongkong": "Asia/Hong_Kong", "PRC": "Asia/Shanghai",
  "ROK": "Asia/Seoul", "ROC": "Asia/Taipei", "Israel": "Asia/Jerusalem", "Iran": "Asia/Tehran", "Eire": "Europe/Dublin",
}

/** Country words people type that the English country name does not contain. */
const COUNTRY_ALIASES: Record<string, string[]> = {
  US: ["USA", "US", "America", "United States of America"], GB: ["UK", "Britain", "England", "Scotland", "Wales"],
  AE: ["UAE", "Emirates"], CI: ["Ivory Coast", "Cote d'Ivoire"], CD: ["DRC", "Congo Kinshasa"], CG: ["Congo Brazzaville"],
  KR: ["South Korea"], KP: ["North Korea"], CZ: ["Czech Republic"], NL: ["Holland"], RU: ["Russian Federation"],
  ZA: ["RSA"], VN: ["Viet Nam"], TR: ["Turkiye", "Türkiye"], MM: ["Burma"], SZ: ["Swaziland"],
}

const zoneCountry = (() => {
  const m = new Map<string, string>()
  for (const [cc, zones] of Object.entries(ZONE_COUNTRIES)) for (const z of zones.split(" ")) m.set(z, cc)
  return m
})()

export interface TimeZoneMeta {
  /** IANA id, exactly as stored, e.g. "Africa/Accra". */
  id: string
  /** ISO 3166 alpha-2, or "" for zones that belong to no country (Etc/UTC). */
  country: string
  /** "Ghana". "" when none. */
  countryName: string
  /** "Accra", "Indianapolis (Indiana)". */
  city: string
  /** Canonical id for a legacy alias, else the id itself. */
  canonical: string
  legacy: boolean
}

/** "America/Indiana/Indianapolis" -> "Indianapolis (Indiana)"; "Europe/Kyiv" -> "Kyiv". */
function cityOf(id: string): string {
  const parts = id.split("/")
  const nice = (s: string) => s.replace(/_/g, " ")
  if (parts.length >= 3) return `${nice(parts[parts.length - 1])} (${nice(parts[parts.length - 2])})`
  if (parts.length === 2) return nice(parts[1])
  return nice(id)
}

export function timeZoneMeta(id: string): TimeZoneMeta {
  const canonical = LEGACY_ALIASES[id] ?? id
  const cc = zoneCountry.get(canonical) ?? ""
  const isUtc = /^(Etc\/)?(UTC|UCT|GMT|Universal|Zulu)$/i.test(id)
  return {
    id,
    country: cc,
    countryName: cc ? countryName(cc) : isUtc ? "Coordinated Universal Time" : "",
    city: isUtc ? "UTC" : cityOf(canonical === id ? id : canonical),
    canonical,
    legacy: canonical !== id,
  }
}

/** Offset of `zone` at `instant`, in minutes east of UTC (Accra 0, Kolkata 330, New York −300/−240). */
export function offsetMinutesAt(zone: string, instant: Date = new Date()): number {
  try {
    const s = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
      .formatToParts(instant).find((p) => p.type === "timeZoneName")?.value ?? "GMT"
    const m = /GMT([+-−])(\d{1,2})(?::?(\d{2}))?/.exec(s)
    if (!m) return 0
    const sign = m[1] === "+" ? 1 : -1
    return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0))
  } catch {
    return 0
  }
}

/** 330 -> "UTC+05:30", −300 -> "UTC−05:00", 0 -> "UTC+00:00". */
export function formatUtcOffset(minutes: number): string {
  const sign = minutes < 0 ? "−" : "+"
  const a = Math.abs(minutes)
  return `UTC${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`
}

/** "Ghana — Accra (UTC+00:00)". */
export function timeZoneLabel(id: string, instant: Date = new Date()): string {
  const m = timeZoneMeta(id)
  const off = formatUtcOffset(offsetMinutesAt(id, instant))
  return m.countryName && m.country ? `${m.countryName} — ${m.city} (${off})` : `${m.city || id} (${off})`
}

/** True for ids that are not a place (fixed offsets, UTC aliases other than UTC itself). */
function isNonPlace(id: string): boolean {
  return /^Etc\//.test(id) && !/^Etc\/UTC$/.test(id) || /^(GMT|UCT|Universal|Zulu|Greenwich|EST|MST|HST|EST5EDT|CST6CDT|MST7MDT|PST8PDT)/.test(id)
}

export interface TimeZoneOptionView extends TimeZoneMeta {
  offsetMinutes: number
  label: string
  /** Normalised text the search runs against. */
  haystack: string
}

/**
 * Build the picker's options from the server's list. Legacy aliases and
 * non-place ids are left out unless one is the saved value (it must stay
 * visible to stay selected). Sorted by country, then city; zones with no
 * country (UTC) go last.
 */
export function buildTimeZoneOptions(serverIds: string[], keepId?: string | null, instant: Date = new Date()): TimeZoneOptionView[] {
  const seen = new Set<string>()
  const out: TimeZoneOptionView[] = []
  for (const id of serverIds) {
    if (seen.has(id)) continue
    seen.add(id)
    const meta = timeZoneMeta(id)
    // Keep real places, even ones this file has no country for (they are
    // labelled from their id). Drop aliases and non-places, unless saved.
    const placeless = isNonPlace(id) || (!id.includes("/") && id !== "UTC")
    if (id !== keepId && (meta.legacy || placeless)) continue
    const offsetMinutes = offsetMinutesAt(id, instant)
    const off = formatUtcOffset(offsetMinutes)
    const label = meta.countryName && meta.country ? `${meta.countryName} — ${meta.city} (${off})` : `${meta.city || id} (${off})`
    const haystack = normalizeSearch([
      meta.countryName, meta.country, ...(COUNTRY_ALIASES[meta.country] ?? []), meta.city, id, meta.canonical,
      off, off.replace("−", "-"), off.replace("UTC", "GMT"), off.replace(/:00$/, ""),
    ].join(" | "))
    out.push({ ...meta, offsetMinutes, label, haystack })
  }
  return out.sort((a, b) =>
    (a.countryName ? 0 : 1) - (b.countryName ? 0 : 1) ||
    a.countryName.localeCompare(b.countryName, "en") ||
    a.city.localeCompare(b.city, "en"))
}

/**
 * Normalise an offset query so "utc-5", "UTC −05:00", "gmt+5:30" and "+0530"
 * all read as "utc-05:00" / "utc+05:30". Returns null when it is not an offset.
 */
export function normalizeOffsetQuery(q: string): string | null {
  const m = /^(?:utc|gmt)?\s*([+\-−])\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(q.trim())
  if (!m) return null
  const sign = m[1] === "+" ? "+" : "-"
  return `utc${sign}${m[2].padStart(2, "0")}:${(m[3] ?? "00").padStart(2, "0")}`
}

export function searchTimeZones(options: TimeZoneOptionView[], query: string): TimeZoneOptionView[] {
  const raw = query.trim()
  if (!raw) return options
  const off = normalizeOffsetQuery(raw)
  if (off) return options.filter((o) => normalizeSearch(formatUtcOffset(o.offsetMinutes)).replace("−", "-") === off)
  const words = normalizeSearch(raw).split(" ").filter(Boolean)
  return options.filter((o) => words.every((w) => o.haystack.includes(w)))
}
