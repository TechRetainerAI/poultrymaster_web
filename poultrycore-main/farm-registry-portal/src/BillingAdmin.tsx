// VisibilityCore PLATFORM BILLING administration inside the developer portal
// (ADMIN APP spec): Overview · Markets · Profiles · Tier Rules · Price Books ·
// Presentation · Discounts & Promotions · Organizations · Audit.
// This portal CONFIGURES commercial rules; the shared billing backend
// calculates every amount shown here.

import { useCallback, useEffect, useState } from "react"
import { farmApiBase } from "./api"
import { billingConfig, billingGet, billingSend, moneyFmt, userIdFromJwt, type SendResult } from "./billing-api"

export type Section =
  | "overview" | "markets" | "profiles" | "tiers" | "prices"
  | "presentation" | "discounts" | "orgs" | "audit"

export const BILLING_SECTIONS: { key: Section; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "markets", label: "Markets" },
  { key: "profiles", label: "Billing profiles" },
  { key: "tiers", label: "Tier rules" },
  { key: "prices", label: "Price books" },
  { key: "presentation", label: "Presentation" },
  { key: "discounts", label: "Discounts & promos" },
  { key: "orgs", label: "Organizations" },
  { key: "audit", label: "Billing audit" },
]

type AnyRow = Record<string, any>

export default function BillingAdmin({ token, actor, section, initialOwner }: { token: string; actor: string; section: Section; initialOwner?: string }) {
  const userId = userIdFromJwt(token) ?? ""
  const [cfg, setCfg] = useState<Record<string, AnyRow[]>>({})
  const [coverage, setCoverage] = useState<AnyRow | null>(null)
  const [perms, setPerms] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const reload = useCallback(async () => {
    setLoading(true)
    setErr(null)
    try {
      const [c, cov, p] = await Promise.all([
        billingConfig(token, userId),
        billingGet<AnyRow>(token, userId, "coverage"),
        billingGet<string[]>(token, userId, "my-permissions"),
      ])
      setCfg(c)
      setCoverage(cov)
      setPerms(p)
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Billing admin failed to load.")
    } finally {
      setLoading(false)
    }
  }, [token, userId])
  useEffect(() => { void reload() }, [reload])
  useEffect(() => { setNotice(null); setErr(null) }, [section])

  const act = useCallback(async (p: Promise<SendResult>, refresh = true): Promise<SendResult> => {
    const r = await p
    setNotice(r.ok ? r.message || "Saved." : null)
    setErr(r.ok ? null : r.problems?.join(" · ") || r.message || "Not saved.")
    if (r.ok && refresh) void reload()
    return r
  }, [reload])

  if (!userId) return <div className="card"><p className="error">This token has no user id claim — sign in again.</p></div>
  if (loading) return <div className="card"><p className="subtle-help">Loading billing configuration…</p></div>

  return (
    <div className="billing-admin">
      <div className="card">
        <div className="card-toolbar">
          <h2 className="card-toolbar-title">Billing — {BILLING_SECTIONS.find((x) => x.key === section)?.label ?? "Overview"}</h2>
          <span className="subtle-help">{actor} · {perms.join(", ") || "no billing permissions"}</span>
        </div>
        {err && <p className="error" onClick={() => setErr(null)} style={{ position: "fixed", top: 12, left: "50%", transform: "translateX(-50%)", zIndex: 1000, margin: 0, padding: "10px 18px", borderRadius: 8, background: "#fde8e8", color: "#b42318", border: "1px solid #f3b4b1", boxShadow: "0 6px 18px rgba(0,0,0,.2)", maxWidth: "92%", cursor: "pointer" }}>{err}　✕</p>}
        {notice && <p className="billing-notice" onClick={() => setNotice(null)} style={{ position: "fixed", top: 12, left: "50%", transform: "translateX(-50%)", zIndex: 1000, margin: 0, padding: "10px 18px", borderRadius: 8, boxShadow: "0 6px 18px rgba(0,0,0,.2)", maxWidth: "92%", cursor: "pointer" }}>{notice}　✕</p>}
      </div>

      {section === "overview" && <Overview coverage={coverage} act={act} token={token} userId={userId} />}
      {section === "markets" && <Markets cfg={cfg} act={act} token={token} userId={userId} />}
      {section === "profiles" && <Profiles cfg={cfg} />}
      {section === "tiers" && <Tiers cfg={cfg} act={act} token={token} userId={userId} />}
      {section === "prices" && <Prices cfg={cfg} act={act} token={token} userId={userId} />}
      {section === "presentation" && <Presentation act={act} token={token} userId={userId} />}
      {section === "discounts" && <Discounts cfg={cfg} act={act} token={token} userId={userId} />}
      {section === "orgs" && <Organizations act={act} token={token} userId={userId} initialOwner={initialOwner} />}
      {section === "audit" && <Audit token={token} userId={userId} />}
    </div>
  )
}

function Overview({ coverage, act, token, userId }: AnyRow) {
  return (
    <>
      {(coverage?.pricingWarnings?.length ?? 0) > 0 && (
        <div className="card billing-warn">
          <div className="card-toolbar"><h3 className="card-toolbar-title">Pricing not configured — checkout is blocked for these</h3></div>
          {coverage.pricingWarnings.map((w: string) => <p key={w} className="billing-warn-line">• {w}</p>)}
        </div>
      )}
      <div className="card">
        <div className="card-toolbar">
          <h3 className="card-toolbar-title">Price coverage</h3>
          <button type="button" className="primary primary-inline" onClick={() => void act(billingSend(token, userId, "POST", "run-maintenance", { key: "run" }), false)}>
            Run maintenance
          </button>
        </div>
        <table><thead><tr><th>Market</th><th>Profile</th><th>Tier</th><th>Monthly</th><th>Annual</th></tr></thead>
          <tbody>{(coverage?.priceCoverage ?? []).map((r: AnyRow, i: number) => (
            <tr key={i}><td>{r.marketCode}</td><td>{r.profileCode}</td><td>{r.tierCode}</td>
              <td>{r.hasMonthly ? "✓" : <span className="badge badge-no">missing</span>}</td>
              <td>{r.hasAnnual ? "✓" : <span className="subtle-help">missing</span>}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <div className="card">
        <div className="card-toolbar"><h3 className="card-toolbar-title">Presentation completeness</h3></div>
        {(coverage?.presentationStatus ?? []).map((w: string) => (
          <p key={w} className={w.includes("MISSING") ? "billing-warn-line" : "billing-ok-line"}>{w}</p>
        ))}
      </div>
    </>
  )
}

// ---------------------------------------------------------------- markets + settings
function Markets({ cfg, act, token, userId }: AnyRow) {
  const [edits, setEdits] = useState<Record<string, string>>({})
  return (
    <>
      <div className="card">
        <div className="card-toolbar"><h3 className="card-toolbar-title">Billing markets</h3></div>
        <table><thead><tr><th>Code</th><th>Name</th><th>Currency</th><th>Provider</th><th>Active</th></tr></thead>
          <tbody>{(cfg.markets ?? []).map((m: AnyRow) => (
            <tr key={m.code}><td className="mono">{m.code}</td><td>{m.name}</td><td>{m.currencycode}</td><td>{m.provider}</td>
              <td>{m.active ? <span className="badge badge-yes">active</span> : <span className="badge badge-no">off</span>}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <div className="card">
        <div className="card-toolbar"><h3 className="card-toolbar-title">Platform settings</h3></div>
        {(cfg.settings ?? []).map((s: AnyRow) => (
          <div key={s.key} className="billing-setting-row" title={s.description}>
            <span className="mono">{s.key}</span>
            <input className="audit-filter-input" value={edits[s.key] ?? String(s.value)} onChange={(e) => setEdits({ ...edits, [s.key]: e.target.value })} />
            <button type="button" className="primary primary-inline" disabled={(edits[s.key] ?? String(s.value)) === String(s.value)}
              onClick={() => void act(billingSend(token, userId, "PUT", "setting", { key: s.key, value: edits[s.key] }))}>
              Save
            </button>
          </div>
        ))}
      </div>
    </>
  )
}

// ---------------------------------------------------------------- profiles
function Profiles({ cfg }: AnyRow) {
  return (
    <div className="card">
      <div className="card-toolbar"><h3 className="card-toolbar-title">Billing profiles — the metric each business type is priced on</h3></div>
      <table><thead><tr><th>Code</th><th>Name</th><th>Metric</th><th>Metric provider</th><th>Active</th></tr></thead>
        <tbody>{(cfg.profiles ?? []).map((p: AnyRow) => (
          <tr key={p.code}><td className="mono">{p.code}</td><td>{p.name}</td><td>{p.metrictype}</td>
            <td className="subtle-help">{p.metrictype === "ManualScale" ? "Configured scale" : "Company operational data (read-only)"}</td>
            <td>{p.active ? "✓" : "—"}</td></tr>
        ))}</tbody>
      </table>
      <p className="subtle-help">
        Water bills by ACTIVE PRODUCTION LINES the water company itself records. Admin never types a company's
        metric — use a company custom price / enterprise contract on the organization instead.
      </p>
    </div>
  )
}

// ---------------------------------------------------------------- tier rules
function Tiers({ cfg, act, token, userId }: AnyRow) {
  const profiles: string[] = (cfg.profiles ?? []).map((p: AnyRow) => p.code)
  const tierCodes: string[] = (cfg.tiers ?? []).map((t: AnyRow) => t.code)
  const [profile, setProfile] = useState("POULTRY_BIRDS")
  const [rules, setRules] = useState<AnyRow[]>([])
  const [draft, setDraft] = useState<{ tierCode: string; minValue: string; maxValue: string }[]>([])
  const [effectiveFrom, setEffectiveFrom] = useState("")
  const [problems, setProblems] = useState<string[]>([])

  const load = useCallback(async (p: string) => {
    const all = await billingGet<AnyRow[]>(token, userId, `tier-rules?profileCode=${encodeURIComponent(p)}`)
    setRules(all)
    setDraft(all.filter((r) => r.active).map((r) => ({
      tierCode: r.tierCode, minValue: String(r.minValue), maxValue: r.maxValue == null ? "" : String(r.maxValue),
    })))
    setProblems([])
  }, [token, userId])
  useEffect(() => { void load(profile) }, [profile, load])

  return (
    <>
      <div className="card">
        <div className="card-toolbar">
          <h3 className="card-toolbar-title">Tier thresholds — effective-dated, history preserved</h3>
          <select className="audit-filter-input" value={profile} onChange={(e) => setProfile(e.target.value)}>
            {profiles.map((p: string) => <option key={p}>{p}</option>)}
          </select>
        </div>
        {problems.map((p) => <p key={p} className="error">• {p}</p>)}
        {draft.map((d, i) => (
          <div key={i} className="billing-setting-row">
            <select className="audit-filter-input" value={d.tierCode}
              onChange={(e) => setDraft(draft.map((x, j) => j === i ? { ...x, tierCode: e.target.value } : x))}>
              <option value="">— choose tier —</option>
              {tierCodes.map((code: string) => <option key={code} value={code}>{code}</option>)}
            </select>
            <input className="audit-filter-input" placeholder="min" value={d.minValue}
              onChange={(e) => setDraft(draft.map((x, j) => j === i ? { ...x, minValue: e.target.value } : x))} />
            <input className="audit-filter-input" placeholder="max (empty = no limit)" value={d.maxValue}
              onChange={(e) => setDraft(draft.map((x, j) => j === i ? { ...x, maxValue: e.target.value } : x))} />
            <button type="button" className="audit-filter-reset" onClick={() => setDraft(draft.filter((_, j) => j !== i))}>remove</button>
          </div>
        ))}
        <div className="billing-setting-row">
          <button type="button" className="audit-filter-reset" onClick={() => setDraft([...draft, { tierCode: "", minValue: "", maxValue: "" }])}>Add band</button>
          <input className="audit-filter-input" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} title="Effective from" />
          <button type="button" className="primary primary-inline" onClick={async () => {
            const local: string[] = []
            if (draft.length === 0) local.push("Add at least one tier band first.")
            if (draft.some((d) => !d.tierCode)) local.push("Pick a tier for every band (use the dropdown).")
            if (draft.some((d) => d.minValue === "" || isNaN(Number(d.minValue)))) local.push("Every band needs a numeric minimum.")
            if (local.length) { setProblems(local); return }
            const r = await billingSend(token, userId, "PUT", "tier-rules", {
              profileCode: profile,
              effectiveFrom: effectiveFrom || undefined,
              rules: draft.map((d) => ({ tierCode: d.tierCode, minValue: Number(d.minValue), maxValue: d.maxValue === "" ? null : Number(d.maxValue) })),
            })
            if (!r.ok) { setProblems(r.problems ?? [r.message ?? "Could not save — please check the bands."]); return }
            setProblems([])
            await act(Promise.resolve(r), false)
            void load(profile)
          }}>Validate & save</button>
        </div>
        <p className="subtle-help">Overlaps, gaps, max&lt;min and duplicates are rejected before saving. Issued invoices never change.</p>
      </div>
      <div className="card">
        <div className="card-toolbar"><h3 className="card-toolbar-title">Rule history — {profile}</h3></div>
        <table><thead><tr><th>Tier</th><th>Range</th><th>Effective</th><th>Status</th></tr></thead>
          <tbody>{rules.map((r) => (
            <tr key={r.id} className={r.active ? "" : "billing-muted"}>
              <td>{r.tierCode}</td>
              <td className="mono">{Number(r.minValue).toLocaleString()} – {r.maxValue == null ? "∞" : Number(r.maxValue).toLocaleString()}</td>
              <td className="mono">{String(r.effectiveFrom).slice(0, 10)} → {r.effectiveTo ? String(r.effectiveTo).slice(0, 10) : "…"}</td>
              <td>{r.active ? "active" : "closed"}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  )
}

// ---------------------------------------------------------------- price books
function Prices({ cfg, act, token, userId }: AnyRow) {
  const [f, setF] = useState({ marketCode: "GH", tierCode: "starter", profileCode: "", monthlyPrice: "", annualPrice: "" })
  const suggested = f.monthlyPrice ? (Number(f.monthlyPrice) * 10).toLocaleString() : null
  const entries: AnyRow[] = cfg.priceentries ?? cfg.prices ?? []
  return (
    <>
      <div className="card">
        <div className="card-toolbar"><h3 className="card-toolbar-title">Set a price — closes the current entry, creates a new effective-dated one</h3></div>
        <div className="billing-setting-row billing-wrap">
          <input className="audit-filter-input" placeholder="market (GH)" value={f.marketCode} onChange={(e) => setF({ ...f, marketCode: e.target.value })} />
          <input className="audit-filter-input" placeholder="tier (starter)" value={f.tierCode} onChange={(e) => setF({ ...f, tierCode: e.target.value })} />
          <input className="audit-filter-input" placeholder="profile (empty = any)" value={f.profileCode} onChange={(e) => setF({ ...f, profileCode: e.target.value })} />
          <input className="audit-filter-input" placeholder="monthly" value={f.monthlyPrice} onChange={(e) => setF({ ...f, monthlyPrice: e.target.value })} />
          <input className="audit-filter-input" placeholder={suggested ? `annual (suggest ${suggested})` : "annual — explicit, never ×12"} value={f.annualPrice} onChange={(e) => setF({ ...f, annualPrice: e.target.value })} />
          <button type="button" className="primary primary-inline" onClick={() => void act(billingSend(token, userId, "POST", "price", {
            marketCode: f.marketCode, tierCode: f.tierCode,
            profileCode: f.profileCode || null,
            monthlyPrice: Number(f.monthlyPrice),
            annualPrice: f.annualPrice === "" ? null : Number(f.annualPrice),
          }))}>Save price</button>
        </div>
        <p className="subtle-help">Annual is explicit commercial configuration; the suggestion is display-only.</p>
      </div>
      <div className="card">
        <div className="card-toolbar"><h3 className="card-toolbar-title">Current price book entries</h3></div>
        <table><thead><tr><th>Tier</th><th>Profile</th><th>Monthly</th><th>Annual</th><th>Effective</th><th>Status</th></tr></thead>
          <tbody>{entries.map((e: AnyRow, i: number) => (
            <tr key={i} className={e.active ? "" : "billing-muted"}>
              <td>{e.tiercode}</td><td>{e.profilecode ?? "any"}</td>
              <td className="mono">{Number(e.monthlyprice).toLocaleString()}</td>
              <td className="mono">{e.annualprice == null ? "—" : Number(e.annualprice).toLocaleString()}</td>
              <td className="mono">{String(e.effectivefrom).slice(0, 10)} → {e.effectiveto ? String(e.effectiveto).slice(0, 10) : "…"}</td>
              <td>{e.active ? "active" : "closed"}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  )
}

// ---------------------------------------------------------------- presentation
function Presentation({ act, token, userId }: AnyRow) {
  const [list, setList] = useState<AnyRow[]>([])
  const [sel, setSel] = useState<AnyRow | null>(null)
  const load = useCallback(async () => setList(await billingGet<AnyRow[]>(token, userId, "presentations")), [token, userId])
  useEffect(() => { void load() }, [load])

  return (
    <>
      <div className="card">
        <div className="card-toolbar">
          <h3 className="card-toolbar-title">Pricing presentation — copy only, never amounts</h3>
          <button type="button" className="primary primary-inline"
            onClick={() => setSel({ billingProfileCode: "GENERIC_STANDARD", businessTemplateCode: "", displayName: "", tiers: [] })}>
            New override
          </button>
        </div>
        <table><thead><tr><th>Profile</th><th>Template</th><th>Display</th><th>Tiers</th><th></th></tr></thead>
          <tbody>{list.map((p) => (
            <tr key={p.id}><td className="mono">{p.billingProfileCode}</td><td>{p.businessTemplateCode ?? <span className="subtle-help">default</span>}</td>
              <td>{p.displayName}</td><td>{p.tiers?.length ?? 0}</td>
              <td><button type="button" className="audit-filter-reset" onClick={() => setSel(JSON.parse(JSON.stringify(p)))}>Edit</button></td></tr>
          ))}</tbody>
        </table>
        <p className="subtle-help">A Generic template with no override falls back to the profile default — new templates never break the pricing page.</p>
      </div>
      {sel && (
        <div className="card">
          <div className="card-toolbar"><h3 className="card-toolbar-title">Edit — {sel.billingProfileCode}{sel.businessTemplateCode ? ` / ${sel.businessTemplateCode}` : " (default)"}</h3></div>
          <div className="billing-setting-row billing-wrap">
            <input className="audit-filter-input" placeholder="Profile code" value={sel.billingProfileCode} onChange={(e) => setSel({ ...sel, billingProfileCode: e.target.value })} />
            <input className="audit-filter-input" placeholder="Template (empty = default)" value={sel.businessTemplateCode ?? ""} onChange={(e) => setSel({ ...sel, businessTemplateCode: e.target.value })} />
            <input className="audit-filter-input" placeholder="Display name" value={sel.displayName} onChange={(e) => setSel({ ...sel, displayName: e.target.value })} />
            <input className="audit-filter-input" placeholder="Metric display" value={sel.metricDisplayName ?? ""} onChange={(e) => setSel({ ...sel, metricDisplayName: e.target.value })} />
            <input className="audit-filter-input" placeholder="Metric singular" value={sel.metricSingular ?? ""} onChange={(e) => setSel({ ...sel, metricSingular: e.target.value })} />
            <input className="audit-filter-input" placeholder="Metric plural" value={sel.metricPlural ?? ""} onChange={(e) => setSel({ ...sel, metricPlural: e.target.value })} />
          </div>
          <input className="audit-filter-input billing-full" placeholder="Short description" value={sel.shortDescription ?? ""} onChange={(e) => setSel({ ...sel, shortDescription: e.target.value })} />
          {(sel.tiers ?? []).map((t: AnyRow, i: number) => (
            <div key={i} className="billing-tier-edit">
              <div className="billing-setting-row">
                <input className="audit-filter-input" placeholder="tier (starter…)" value={t.tierCode}
                  onChange={(e) => setSel({ ...sel, tiers: sel.tiers.map((x: AnyRow, j: number) => j === i ? { ...x, tierCode: e.target.value } : x) })} />
                <input className="audit-filter-input billing-grow" placeholder="Headline" value={t.headline ?? ""}
                  onChange={(e) => setSel({ ...sel, tiers: sel.tiers.map((x: AnyRow, j: number) => j === i ? { ...x, headline: e.target.value } : x) })} />
                <label className="subtle-help"><input type="checkbox" checked={!!t.isMostPopular}
                  onChange={(e) => setSel({ ...sel, tiers: sel.tiers.map((x: AnyRow, j: number) => j === i ? { ...x, isMostPopular: e.target.checked } : x) })} /> popular</label>
              </div>
              <textarea className="billing-textarea" rows={3} placeholder="Feature bullets — one per line" value={t.featureBullets ?? ""}
                onChange={(e) => setSel({ ...sel, tiers: sel.tiers.map((x: AnyRow, j: number) => j === i ? { ...x, featureBullets: e.target.value } : x) })} />
            </div>
          ))}
          <div className="billing-setting-row">
            <button type="button" className="audit-filter-reset" onClick={() => setSel({ ...sel, tiers: [...(sel.tiers ?? []), { tierCode: "", displayOrder: (sel.tiers?.length ?? 0) * 10 + 10 }] })}>Add tier copy</button>
            <button type="button" className="primary primary-inline" onClick={async () => {
              const r = await act(billingSend(token, userId, "PUT", "presentation", {
                billingProfileCode: sel.billingProfileCode,
                businessTemplateCode: sel.businessTemplateCode || null,
                displayName: sel.displayName, shortDescription: sel.shortDescription,
                metricDisplayName: sel.metricDisplayName, metricSingular: sel.metricSingular, metricPlural: sel.metricPlural,
                sortOrder: sel.sortOrder ?? 100, active: sel.active ?? true, tiers: sel.tiers ?? [],
              }), false)
              if (r.ok) { setSel(null); void load() }
            }}>Save presentation</button>
            <button type="button" className="audit-filter-reset" onClick={() => setSel(null)}>Cancel</button>
          </div>
        </div>
      )}
    </>
  )
}

// ---------------------------------------------------------------- discounts & promotions
function Discounts({ cfg, act, token, userId }: AnyRow) {
  const [ladder, setLadder] = useState("")
  const [promos, setPromos] = useState<AnyRow[]>([])
  const [promo, setPromo] = useState({ code: "", name: "", value: "", durationPeriods: "3", stackable: false })
  const [assign, setAssign] = useState({ code: "", ownerUserId: "" })
  const [orgs, setOrgs] = useState<AnyRow[]>([])
  const loadPromos = useCallback(async () => setPromos(await billingGet<AnyRow[]>(token, userId, "promotions")), [token, userId])
  const loadOrgs = useCallback(async () => setOrgs(await billingGet<AnyRow[]>(token, userId, "organizations?search=")), [token, userId])
  useEffect(() => {
    void loadPromos()
    void loadOrgs()
    setLadder((cfg.discounts ?? []).filter((d: AnyRow) => d.active).map((d: AnyRow) => `${d.mincompanies}:${d.percent}`).join(", "))
  }, [cfg.discounts, loadPromos, loadOrgs])

  return (
    <>
      <div className="card">
        <div className="card-toolbar"><h3 className="card-toolbar-title">Automatic discount for customers with several companies</h3></div>
        <p className="subtle-help">
          Give an automatic discount when one customer runs more than one company. Write it as <code>companies:percent</code> pairs,
          e.g. <code>2:5, 3:10, 5:15</code> means <strong>2+ companies → 5% off, 3+ → 10%, 5+ → 15%</strong> on their whole bill. Leave empty for none.
        </p>
        <div className="billing-setting-row">
          <input className="audit-filter-input billing-grow" placeholder="e.g. 2:5, 3:10, 5:15" value={ladder} onChange={(e) => setLadder(e.target.value)} />
          <button type="button" className="primary primary-inline" onClick={() => {
            const rules = ladder.split(",").map((p) => p.trim()).filter(Boolean).map((p) => {
              const [m, v] = p.split(":"); return { minCompanies: Number(m), percent: Number(v) }
            })
            void act(billingSend(token, userId, "PUT", "discounts", { rules }))
          }}>Save discount</button>
        </div>
        <p className="subtle-help">Only active, billed companies count.</p>
      </div>
      <div className="card">
        <div className="card-toolbar"><h3 className="card-toolbar-title">Promotions</h3></div>
        <div className="billing-setting-row billing-wrap">
          <input className="audit-filter-input" placeholder="CODE" value={promo.code} onChange={(e) => setPromo({ ...promo, code: e.target.value })} />
          <input className="audit-filter-input" placeholder="Name" value={promo.name} onChange={(e) => setPromo({ ...promo, name: e.target.value })} />
          <input className="audit-filter-input" placeholder="%" value={promo.value} onChange={(e) => setPromo({ ...promo, value: e.target.value })} />
          <input className="audit-filter-input" placeholder="periods" value={promo.durationPeriods} onChange={(e) => setPromo({ ...promo, durationPeriods: e.target.value })} />
          <label className="subtle-help"><input type="checkbox" checked={promo.stackable} onChange={(e) => setPromo({ ...promo, stackable: e.target.checked })} /> stackable</label>
          <button type="button" className="primary primary-inline" onClick={async () => {
            const r = await act(billingSend(token, userId, "POST", "promotion", {
              code: promo.code, name: promo.name, discountType: "Percentage",
              value: Number(promo.value), durationPeriods: Number(promo.durationPeriods), stackable: promo.stackable,
            }), false)
            if (r.ok) void loadPromos()
          }}>Create</button>
        </div>
        <table><thead><tr><th>Code</th><th>Value</th><th>Periods</th><th>Redeemed</th><th>Active</th></tr></thead>
          <tbody>{promos.map((p) => (
            <tr key={p.id}><td className="mono">{p.code}</td><td>{p.discountType === "Fixed" ? moneyFmt(p.value, "GHS") : `${p.value}%`}</td>
              <td>{p.durationPeriods}</td><td>{p.redemptions}{p.maxRedemptions ? ` / ${p.maxRedemptions}` : ""}</td>
              <td>{p.active ? "✓" : "—"}</td></tr>
          ))}</tbody>
        </table>
        <div className="billing-setting-row">
          <input className="audit-filter-input" placeholder="Promo CODE" value={assign.code} onChange={(e) => setAssign({ ...assign, code: e.target.value })} />
          <select className="audit-filter-input billing-grow" value={assign.ownerUserId} onChange={(e) => setAssign({ ...assign, ownerUserId: e.target.value })}>
            <option value="">— choose organization —</option>
            {orgs.map((o: AnyRow) => (
              <option key={o.accountId} value={o.ownerUserId}>{o.primaryCompanyName ?? o.orgCode ?? o.ownerName ?? o.ownerEmail ?? o.ownerUserId}{o.ownerName ? ` — ${o.ownerName}` : ""}</option>
            ))}
          </select>
          <button type="button" className="primary primary-inline" disabled={!assign.code || !assign.ownerUserId} onClick={async () => {
            const r = await act(billingSend(token, userId, "POST", "promotion-assign", assign), false)
            if (r.ok) void loadPromos()
          }}>Assign to organization</button>
        </div>
      </div>
    </>
  )
}

// ---------------------------------------------------------------- organizations inspector
function Organizations({ act, token, userId, initialOwner }: AnyRow) {
  const [search, setSearch] = useState("")
  const [orgs, setOrgs] = useState<AnyRow[]>([])
  const [insp, setInsp] = useState<AnyRow | null>(null)
  const [owner, setOwner] = useState("")
  const [disc, setDisc] = useState({ name: "", discountType: "Percentage", value: "", scope: "Organization", farmId: "", durationPeriods: "", stackable: true, reason: "" })
  const [preview, setPreview] = useState<AnyRow | null>(null)
  const [credit, setCredit] = useState({ amount: "", reason: "", reference: "" })
  const [trialDate, setTrialDate] = useState("")
  const [freeReason, setFreeReason] = useState("")
  const [offline, setOffline] = useState({ amount: "", method: "MoMo", reference: "", note: "", farmId: "" })

  const find = async () => setOrgs(await billingGet<AnyRow[]>(token, userId, `organizations?search=${encodeURIComponent(search)}`))
  const open = async (o: string) => {
    setOwner(o); setPreview(null)
    setInsp(await billingGet<AnyRow>(token, userId, `organization?ownerUserId=${encodeURIComponent(o)}`))
  }
  const refresh = () => owner && void open(owner)
  useEffect(() => { void find(); if (initialOwner) void open(initialOwner) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const discBody = () => ({
    ownerUserId: owner,
    name: disc.name, discountType: disc.discountType, value: Number(disc.value),
    scope: disc.scope, farmId: disc.scope === "Company" ? disc.farmId : null,
    durationPeriods: disc.durationPeriods === "" ? null : Number(disc.durationPeriods),
    stackable: disc.stackable, reason: disc.reason,
  })

  const printInvoice = (i: AnyRow) => {
    if (!insp) return
    const cur = insp.account.currencyCode as string
    const fmt = (v: number) => moneyFmt(v, cur)
    const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch] ?? ch))
    const d = (v: unknown) => String(v ?? "").slice(0, 10)
    const billTo = esc(insp.ownerName ?? insp.ownerEmail ?? "")
    const email = esc(insp.ownerEmail ?? "")
    const items: AnyRow[] = (i.lines && i.lines.length)
      ? i.lines
      : (insp.companies ?? []).map((c: AnyRow) => ({ description: `${c.companyName} ${c.billingProfileName ?? c.businessType ?? ""}`.trim(), lineAmount: c.monthlyAmount }))
    const rows = items.map((l: AnyRow) => `<tr><td>${esc(l.description)}</td><td class="r">${fmt(Number(l.lineAmount ?? 0))}</td></tr>`).join("")
    const disc = Number(i.discountAmount ?? 0), tax = Number(i.taxAmount ?? 0), credit = Number(i.creditApplied ?? 0)
    const payRows = (insp.payments ?? [])
      .filter((p: AnyRow) => String(p.status ?? "").toLowerCase() === "succeeded")
      .map((p: AnyRow) => `<tr><td>${esc(p.provider)}${p.externalReference ? " / " + esc(p.externalReference) : ""}</td><td class="r">${fmt(Number(p.amount ?? 0))}</td></tr>`).join("")
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Invoice ${esc(i.invoiceNumber)}</title><style>
*{box-sizing:border-box}body{font-family:Georgia,'Times New Roman',serif;color:#111;margin:0;padding:40px;font-size:14px}
.wrap{max-width:720px;margin:0 auto}.top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:16px}
.brand{font-size:22px;font-weight:700;letter-spacing:.5px}.muted{color:#555;font-size:13px}
h1{font-size:15px;text-transform:uppercase;letter-spacing:1px;margin:0 0 4px}.meta{text-align:right}
.cols{display:flex;justify-content:space-between;margin:24px 0}
table{width:100%;border-collapse:collapse;margin-top:8px}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #ddd}
th.r,td.r{text-align:right}.totals{margin-top:16px;margin-left:auto;width:300px}
.totals div{display:flex;justify-content:space-between;padding:4px 0}
.totals .grand{border-top:2px solid #111;font-weight:700;margin-top:6px;padding-top:8px}.totals .due{font-weight:700}
.status{display:inline-block;margin-top:10px;padding:2px 8px;border:1px solid #111;font-size:12px;text-transform:uppercase}
.foot{margin-top:40px;font-size:12px;color:#555;border-top:1px solid #ddd;padding-top:12px}
.noprint{max-width:720px;margin:20px auto 0}button{font:inherit;padding:8px 18px;border:1px solid #111;background:#111;color:#fff;cursor:pointer}
@media print{.noprint{display:none}body{padding:0}}
</style></head><body><div class="wrap">
<div class="top"><div><div class="brand">VisibilityCore</div><div class="muted">Platform subscription</div></div>
<div class="meta"><h1>Invoice</h1><div>${esc(i.invoiceNumber)}</div><div class="muted">Issued ${d(i.issueDate)}</div><div class="muted">Due ${d(i.dueDate)}</div></div></div>
<div class="cols"><div><div class="muted">Billed to</div><div><strong>${billTo}</strong></div><div class="muted">${email}</div></div>
<div style="text-align:right"><div class="muted">Billing period</div><div>${d(i.periodStart)} to ${d(i.periodEnd)}</div><div class="muted">${esc(insp.account.marketCode)} / ${esc(insp.account.billingCycle)}</div></div></div>
<table><thead><tr><th>Description</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
<div class="totals"><div><span>Subtotal</span><span>${fmt(Number(i.subtotal ?? 0))}</span></div>
${disc > 0 ? `<div><span>Owner benefit / discounts</span><span>-${fmt(disc)}</span></div>` : ""}
${tax > 0 ? `<div><span>Tax</span><span>${fmt(tax)}</span></div>` : ""}
${credit > 0 ? `<div><span>Credit applied</span><span>-${fmt(credit)}</span></div>` : ""}
<div class="grand"><span>Total</span><span>${fmt(Number(i.totalAmount ?? 0))}</span></div>
<div><span>Paid</span><span>${fmt(Number(i.amountPaid ?? 0))}</span></div>
<div class="due"><span>Balance due</span><span>${fmt(Number(i.balance ?? 0))}</span></div></div>
<div><span class="status">${esc(i.status)}</span></div>
${payRows ? `<h1 style="margin-top:28px">Payments received</h1><table><thead><tr><th>Method / reference</th><th class="r">Amount</th></tr></thead><tbody>${payRows}</tbody></table>` : ""}
<div class="foot">Thank you. For questions about this invoice, contact VisibilityCore support.</div>
</div><div class="noprint"><button onclick="window.print()">Print / Save as PDF</button></div>
<script>window.onload=function(){window.focus()}</script></body></html>`
    const w = window.open("", "_blank", "width=820,height=920")
    if (!w) { window.alert("Allow pop-ups for this site, then click Print again."); return }
    w.document.open(); w.document.write(html); w.document.close()
  }

  return (
    <>
      <div className="card">
        <div className="billing-setting-row">
          <select className="audit-filter-input billing-grow" value={owner} onChange={(e) => { if (e.target.value) void open(e.target.value) }}>
            <option value="">— choose an organization —</option>
            {orgs.map((o: AnyRow) => (
              <option key={o.accountId} value={o.ownerUserId}>
                {o.primaryCompanyName ?? o.orgCode ?? o.ownerName ?? o.ownerEmail ?? o.ownerUserId}{o.ownerName ? ` — ${o.ownerName}` : ""} · {o.companyCount} co.
              </option>
            ))}
          </select>
          {insp && <button type="button" className="audit-filter-reset" onClick={() => setInsp(null)}>← Back</button>}
        </div>
        <div className="billing-setting-row">
          <input className="audit-filter-input billing-grow" placeholder="Or filter the list by email, name or org code"
            value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void find()} />
          <button type="button" className="primary primary-inline" onClick={() => void find()}>Filter</button>
        </div>
        {orgs.length > 0 && !insp && search.trim() !== "" && (
          <table><thead><tr><th>Organization</th><th>Owner</th><th>Market</th><th>Status</th><th>Companies</th><th></th></tr></thead>
            <tbody>{orgs.map((o) => (
              <tr key={o.accountId}><td>{o.primaryCompanyName ?? o.orgCode ?? "—"}</td><td>{o.ownerName ?? o.ownerEmail ?? o.ownerUserId}</td>
                <td>{o.marketCode} · {o.currencyCode}</td><td>{o.status}</td><td>{o.companyCount}</td>
                <td><button type="button" className="audit-filter-reset" onClick={() => void open(o.ownerUserId)}>Inspect</button></td></tr>
            ))}</tbody>
          </table>
        )}
      </div>

      {insp && (() => {
        const cur = insp.account.currencyCode
        return (
          <>
            <div className="card">
              <div className="card-toolbar">
                <h3 className="card-toolbar-title">{insp.ownerName ?? insp.ownerEmail}</h3>
                <span className="subtle-help">{insp.account.marketCode} · {cur} · {insp.account.billingCycle} · {insp.account.status}</span>
              </div>
              <table><thead><tr><th>Company</th><th>Type</th><th>Profile</th><th>Metric</th><th>Tier</th><th>Monthly</th><th>Annual</th><th>Custom/GF</th><th>Status</th></tr></thead>
                <tbody>{insp.companies.map((c: AnyRow) => (
                  <tr key={c.farmId}>
                    <td>{c.companyName}</td><td>{c.businessType}</td><td className="mono">{c.billingProfileCode}</td>
                    <td title={c.metricSource}>{Number(c.metricValue).toLocaleString()} <span className="subtle-help">({c.metricSource})</span></td>
                    <td>{c.tierName ?? "—"}</td>
                    <td className="mono">{moneyFmt(c.monthlyAmount, cur)}</td>
                    <td className="mono">{moneyFmt(c.annualPrice, cur)}</td>
                    <td className="mono">{c.customPrice != null ? `C ${c.customPrice}` : c.grandfatheredPrice != null ? `GF ${c.grandfatheredPrice}` : "—"}</td>
                    <td>{c.participationStatus} · {c.pricingStatus}</td></tr>
                ))}</tbody>
              </table>
            </div>

            <div className="card">
              <div className="card-toolbar"><h3 className="card-toolbar-title">Next invoice preview — backend-computed</h3></div>
              <p className="subtle-help">Total is the recurring price for this period. "Due" is what is still owed after any credit and payments already recorded.</p>
              <p>Subtotal <span className="mono">{moneyFmt(insp.preview.subtotal, cur)}</span></p>
              {(insp.preview.discountBreakdown ?? []).map((d: AnyRow) => (
                <p key={`${d.id}-${d.name}`} className="billing-ok-line">{d.name}: -{moneyFmt(d.amount, cur)}</p>
              ))}
              <p><strong>Total {moneyFmt(insp.preview.total, cur)}</strong>
                {insp.preview.estimatedCreditApplied > 0 && (<> · credit -{moneyFmt(insp.preview.estimatedCreditApplied, cur)}</>)}
                {insp.preview.amountPaid > 0 && (<> · paid -{moneyFmt(insp.preview.amountPaid, cur)}</>)}
                {(insp.preview.estimatedCreditApplied > 0 || insp.preview.amountPaid > 0) && (
                  <> · due <strong>{moneyFmt(insp.preview.estimatedAmountDue, cur)}</strong></>
                )}</p>
              {preview && (
                <p className="billing-notice">
                  With "{disc.name}": total {moneyFmt(preview.withProposed.total, cur)} (now {moneyFmt(preview.current.total, cur)}).
                </p>
              )}
            </div>

            <div className="card">
              <div className="card-toolbar"><h3 className="card-toolbar-title">Assign a discount — reason required, audited</h3></div>
              <div className="billing-setting-row billing-wrap">
                <input className="audit-filter-input" placeholder="Name (Early adopter…)" value={disc.name} onChange={(e) => setDisc({ ...disc, name: e.target.value })} />
                <select className="audit-filter-input" value={disc.discountType} onChange={(e) => setDisc({ ...disc, discountType: e.target.value })}>
                  <option>Percentage</option><option>Fixed</option>
                </select>
                <input className="audit-filter-input" placeholder={disc.discountType === "Fixed" ? cur : "%"} value={disc.value} onChange={(e) => setDisc({ ...disc, value: e.target.value })} />
                <select className="audit-filter-input" value={disc.scope} onChange={(e) => setDisc({ ...disc, scope: e.target.value })}>
                  <option>Organization</option><option>Company</option>
                </select>
                {disc.scope === "Company" ? (
                  <select className="audit-filter-input" value={disc.farmId} onChange={(e) => setDisc({ ...disc, farmId: e.target.value })}>
                    <option value="">— company —</option>
                    {insp.companies.map((c: AnyRow) => <option key={c.farmId} value={c.farmId}>{c.companyName}</option>)}
                  </select>
                ) : (
                  <input className="audit-filter-input" placeholder="Billing periods (empty = open)" value={disc.durationPeriods} onChange={(e) => setDisc({ ...disc, durationPeriods: e.target.value })} />
                )}
                <input className="audit-filter-input billing-grow" placeholder="Reason (required)" value={disc.reason} onChange={(e) => setDisc({ ...disc, reason: e.target.value })} />
                <button type="button" className="audit-filter-reset" onClick={async () => {
                  try { setPreview(await billingGetPreview()) } catch { setPreview(null) }
                }}>Preview impact</button>
                <button type="button" className="primary primary-inline" onClick={async () => {
                  const r = await act(billingSend(token, userId, "POST", "discount", discBody()), false)
                  if (r.ok) refresh()
                }}>Assign</button>
              </div>
              <table><thead><tr><th>Name</th><th>Value</th><th>Scope</th><th>Used / periods</th><th>Status</th><th></th></tr></thead>
                <tbody>{insp.discounts.map((d: AnyRow) => (
                  <tr key={d.id} className={d.revokedBy ? "billing-muted" : ""}>
                    <td title={`${d.reason} — by ${d.createdBy}`}>{d.name}</td>
                    <td>{d.discountType === "Fixed" ? moneyFmt(d.value, cur) : `${d.value}%`}</td>
                    <td>{d.scope}</td>
                    <td>{d.appliedCount}{d.durationPeriods ? ` / ${d.durationPeriods} (${d.remainingPeriods} left)` : ""}</td>
                    <td>{d.revokedBy ? "revoked" : d.active ? "active" : "ended"}</td>
                    <td>{!d.revokedBy && d.active && (
                      <button type="button" className="audit-filter-reset" onClick={async () => {
                        const r = await act(billingSend(token, userId, "DELETE", `discount/${d.id}`), false)
                        if (r.ok) refresh()
                      }}>Revoke</button>
                    )}</td></tr>
                ))}</tbody>
              </table>
            </div>

            <div className="card">
              <div className="card-toolbar"><h3 className="card-toolbar-title">Account credits — a credit is NOT a discount</h3></div>
              <div className="billing-setting-row billing-wrap">
                <input className="audit-filter-input" placeholder={`Amount (${cur})`} value={credit.amount} onChange={(e) => setCredit({ ...credit, amount: e.target.value })} />
                <input className="audit-filter-input billing-grow" placeholder="Reason (required)" value={credit.reason} onChange={(e) => setCredit({ ...credit, reason: e.target.value })} />
                <button type="button" className="primary primary-inline" onClick={async () => {
                  if (!window.confirm(`Issue a credit of ${cur} ${credit.amount}? It will offset the next invoice.`)) return
                  const r = await act(billingSend(token, userId, "POST", "credit", { ownerUserId: owner, amount: Number(credit.amount), reason: credit.reason, reference: credit.reference || null }), false)
                  if (r.ok) refresh()
                }}>Issue credit</button>
              </div>
              <table><thead><tr><th>Issued</th><th>Used</th><th>Remaining</th><th>Reason</th><th>Invoices</th><th></th></tr></thead>
                <tbody>{insp.credits.map((c: AnyRow) => (
                  <tr key={c.id} className={c.revokedBy ? "billing-muted" : ""}>
                    <td className="mono">{moneyFmt(c.amount, c.currencyCode)}</td>
                    <td className="mono">{moneyFmt(c.used, c.currencyCode)}</td>
                    <td className="mono"><strong>{moneyFmt(c.remaining, c.currencyCode)}</strong></td>
                    <td>{c.reason}</td><td className="mono">{c.appliedInvoices.join(", ") || "—"}</td>
                    <td>{!c.revokedBy && c.used === 0 && (
                      <button type="button" className="audit-filter-reset" onClick={async () => {
                        const r = await act(billingSend(token, userId, "DELETE", `credit/${c.id}`), false)
                        if (r.ok) refresh()
                      }}>Revoke</button>
                    )}</td></tr>
                ))}</tbody>
              </table>
            </div>

            <div className="card">
              <div className="card-toolbar"><h3 className="card-toolbar-title">Trial &amp; free access</h3></div>
              <div className="billing-setting-row billing-wrap">
                <span className="subtle-help">Trial ends: <strong>{insp.account.trialEndUtc ? String(insp.account.trialEndUtc).slice(0, 10) : "—"}</strong> · {insp.account.status}</span>
                <button type="button" className="audit-filter-reset" onClick={async () => {
                  if (!window.confirm("End this organization's free trial now? They will owe for the current period.")) return
                  const r = await act(billingSend(token, userId, "POST", "set-trial", { ownerUserId: owner, endNow: true }), false)
                  if (r.ok) refresh()
                }}>End trial now</button>
                <input className="audit-filter-input" type="date" value={trialDate} onChange={(e) => setTrialDate(e.target.value)} title="Extend trial to this date" />
                <button type="button" className="audit-filter-reset" disabled={!trialDate} onClick={async () => {
                  const r = await act(billingSend(token, userId, "POST", "set-trial", { ownerUserId: owner, trialEndUtc: new Date(trialDate + "T00:00:00Z").toISOString() }), false)
                  if (r.ok) { setTrialDate(""); refresh() }
                }}>Extend trial</button>
              </div>
              <div className="billing-setting-row billing-wrap">
                <span className="subtle-help">Billing: {insp.account.billingExempt ? <strong className="billing-ok-line">FREE ACCESS{insp.account.billingExemptReason ? ` — ${insp.account.billingExemptReason}` : ""}</strong> : <strong>billable</strong>}</span>
                {insp.account.billingExempt ? (
                  <button type="button" className="audit-filter-reset" onClick={async () => {
                    if (!window.confirm("Remove free access? This organization will be billed again next period.")) return
                    const r = await act(billingSend(token, userId, "POST", "free-access", { ownerUserId: owner, free: false }), false)
                    if (r.ok) refresh()
                  }}>Remove free access</button>
                ) : (
                  <>
                    <input className="audit-filter-input billing-grow" placeholder="Reason (required — e.g. test account)" value={freeReason} onChange={(e) => setFreeReason(e.target.value)} />
                    <button type="button" className="primary primary-inline" disabled={!freeReason.trim()} onClick={async () => {
                      if (!window.confirm("Grant FREE ACCESS? This organization will not be billed until you remove it.")) return
                      const r = await act(billingSend(token, userId, "POST", "free-access", { ownerUserId: owner, free: true, reason: freeReason.trim() }), false)
                      if (r.ok) { setFreeReason(""); refresh() }
                    }}>Grant free access</button>
                  </>
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-toolbar"><h3 className="card-toolbar-title">Record offline payment — MoMo / cash paid outside the system</h3></div>
              <div className="billing-setting-row billing-wrap">
                <select className="audit-filter-input" value={offline.farmId} onChange={(e) => {
                  const fid = e.target.value
                  const co = insp.companies.find((c: AnyRow) => c.farmId === fid)
                  setOffline({ ...offline, farmId: fid, amount: co && co.monthlyAmount != null ? String(co.monthlyAmount) : offline.amount })
                }}>
                  <option value="">— whole organization —</option>
                  {insp.companies.map((c: AnyRow) => <option key={c.farmId} value={c.farmId}>{c.companyName}{c.monthlyAmount != null ? ` (${cur} ${c.monthlyAmount})` : ""}</option>)}
                </select>
                <input className="audit-filter-input" placeholder={`Amount (${cur}) — empty = full`} value={offline.amount} onChange={(e) => setOffline({ ...offline, amount: e.target.value })} />
                <select className="audit-filter-input" value={offline.method} onChange={(e) => setOffline({ ...offline, method: e.target.value })}>
                  <option>MoMo</option><option>Cash</option><option>Bank</option><option>Other</option>
                </select>
                <input className="audit-filter-input billing-grow" placeholder="Reference (MoMo txn id, optional)" value={offline.reference} onChange={(e) => setOffline({ ...offline, reference: e.target.value })} />
                <input className="audit-filter-input billing-grow" placeholder="Note (optional)" value={offline.note} onChange={(e) => setOffline({ ...offline, note: e.target.value })} />
                <button type="button" className="primary primary-inline" onClick={async () => {
                  const amt = offline.amount.trim() === "" ? null : Number(offline.amount)
                  if (amt != null && (!isFinite(amt) || amt <= 0)) { window.alert("Enter a valid amount, or leave empty to pay the full balance."); return }
                  const coName = offline.farmId ? (insp.companies.find((c: AnyRow) => c.farmId === offline.farmId)?.companyName ?? "selected company") : "whole organization"
                  if (!window.confirm(`Record a ${offline.method} payment${amt != null ? ` of ${cur} ${amt}` : " (full balance)"} for ${coName}? This generates the invoice if needed and marks it paid.`)) return
                  const r = await act(billingSend(token, userId, "POST", "record-payment", { ownerUserId: owner, amount: amt, method: offline.method, reference: offline.reference || null, note: offline.note || null, farmId: offline.farmId || null }), false)
                  if (r.ok) { setOffline({ amount: "", method: "MoMo", reference: "", note: "", farmId: "" }); refresh() }
                }}>Record payment &amp; mark paid</button>
              </div>
              <p className="subtle-help">Posts as a real payment (provider “manual”), not a discount. Pick a company to allocate it to that company’s share (the amount pre-fills); leave on “whole organization” to pay the consolidated bill.</p>
            </div>

            <div className="card">
              <div className="card-toolbar"><h3 className="card-toolbar-title">Invoices & payments</h3></div>
              <table><thead><tr><th>Invoice</th><th>Period</th><th>Total</th><th>Credit</th><th>Balance</th><th>Status</th><th></th></tr></thead>
                <tbody>{insp.invoices.map((i: AnyRow) => (
                  <tr key={i.id}><td className="mono" title={i.discountBreakdown ?? ""}>{i.invoiceNumber}</td>
                    <td className="mono">{String(i.periodStart).slice(0, 10)}</td>
                    <td className="mono">{moneyFmt(i.totalAmount, i.currencyCode)}</td>
                    <td className="mono">{i.creditApplied ? moneyFmt(i.creditApplied, i.currencyCode) : "—"}</td>
                    <td className="mono">{moneyFmt(i.balance, i.currencyCode)}</td>
                    <td>{i.status}</td>
                    <td><button type="button" className="audit-filter-reset" onClick={() => printInvoice(i)}>Print</button></td></tr>
                ))}</tbody>
              </table>
              <table><thead><tr><th>Payment ref</th><th>Provider</th><th>Amount</th><th>Status</th></tr></thead>
                <tbody>{insp.payments.map((p: AnyRow) => (
                  <tr key={p.id}><td className="mono">{p.externalReference ?? "—"}</td><td>{p.provider}</td>
                    <td className="mono">{moneyFmt(p.amount, p.currencyCode)}</td><td>{p.status}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </>
        )

        async function billingGetPreview(): Promise<AnyRow> {
          const res = await fetch(`${farmApiBase()}/api/PlatformBillingAdmin/discount-preview`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ userId, ...discBody() }),
          })
          if (!res.ok) throw new Error(await res.text())
          return (await res.json()) as AnyRow
        }
      })()}
    </>
  )
}

// ---------------------------------------------------------------- audit
function Audit({ token, userId }: AnyRow) {
  const [events, setEvents] = useState<AnyRow[]>([])
  useEffect(() => { void billingGet<AnyRow[]>(token, userId, "events?limit=150").then(setEvents).catch(() => {}) }, [token, userId])
  return (
    <div className="card">
      <div className="card-toolbar"><h3 className="card-toolbar-title">Billing audit trail — every commercial action, explainable</h3></div>
      <table><thead><tr><th>When (UTC)</th><th>Event</th><th>Account</th><th>Change</th><th>Actor</th><th>Ref / reason</th></tr></thead>
        <tbody>{events.map((e) => (
          <tr key={e.id}><td className="mono">{String(e.atUtc).replace("T", " ").slice(0, 16)}</td>
            <td>{e.eventType}</td><td className="mono">{e.accountId ?? "—"}</td>
            <td>{[e.oldValue, e.newValue].filter(Boolean).join(" → ") || "—"}</td>
            <td className="mono">{e.actor ?? "system"}</td>
            <td>{e.notes ?? "—"}</td></tr>
        ))}</tbody>
      </table>
    </div>
  )
}
