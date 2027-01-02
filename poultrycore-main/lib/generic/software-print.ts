// The printed papers of a software company (migration 736), in the shared paper design (paper.ts):
// go-live and sign-off sheet, licence certificate, agreement. Opened with printHtml() (car-print.ts).

import type { AgreementDetail, LicenceDetail, OnboardingDetail } from "@/lib/api/generic-software-lifecycle"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { esc, kvTable, noteBlock, paperHeader, paperPage, parties } from "./paper"
import { AGREEMENT_STAGE, agreementTypeName, carriesLicence, fillAgreement, LICENCE_STAGE, limitText, ONBOARDING_STAGE, TRAINING_MODES } from "./software-lifecycle"
import { wordFor } from "./software"

const day = (d?: string | null) => (d ? fmtBusinessDate(d) : "")
/** Written out, so nobody reads 1/2/2027 the wrong way round in a contract. */
const longDay = (d: string) => fmtBusinessDate(d, { day: "numeric", month: "long", year: "numeric" })
const TAGLINE = "Software company"

export function goLiveSheetHtml(o: OnboardingDetail, business: string): string {
  const steps = o.steps.map((s) => `<tr><td><span class="box">${s.state === "Done" ? "&#10003;" : s.state === "Skipped" ? "&ndash;" : ""}</span>${esc(s.title)}${s.notes ? `<div class="muted">${esc(s.notes)}</div>` : ""}</td>
    <td>${esc(s.staffName ?? "")}</td><td>${esc(s.state === "Done" ? day(s.doneOn) : s.state === "Skipped" ? "Skipped" : s.dueDate ? `Due ${day(s.dueDate)}` : "Open")}</td></tr>`).join("")
  const trainings = o.trainings.map((t) => `<tr><td>${esc(day(t.date))}</td><td>${esc(t.topic)}<div class="muted">${esc(wordFor(TRAINING_MODES, t.mode))}</div></td><td>${esc(t.trainerName ?? "")}</td><td>${esc(t.attendees ?? "")}</td></tr>`).join("")
  const body = `${paperHeader({
    business, tagline: TAGLINE, title: "Go-live and sign-off",
    facts: [["No.", o.number], ["Started", day(o.startDate)], ["Planned go-live", day(o.targetDate)], ["Went live", day(o.goLiveDate) || "Not yet"]],
    status: { text: ONBOARDING_STAGE[o.stage].label, tone: o.stage === "Finished" ? "paid" : "info" },
  })}
    ${parties([{ label: "Customer", html: `<b>${esc(o.customerName ?? "")}</b>` }, { label: "Product", html: `<b>${esc(o.productName ?? "")}</b>${o.licence ? `<br>Licence ${esc(o.licence.number)}` : ""}` }, { label: "Looked after by", html: esc(o.managerName ?? "") }])}
    <h2>Steps</h2><table class="grid items"><tr><th>Step</th><th>Who</th><th>When</th></tr>${steps}</table>
    ${trainings ? `<h2>Training</h2><table class="grid items"><tr><th>Date</th><th>Topic</th><th>Trainer</th><th>Who attended</th></tr>${trainings}</table>` : ""}
    ${noteBlock(o.notes)}
    <p style="margin-top:22px">The customer confirms that the software was set up, that their people were trained, and that it is in use.</p>
    <div class="sign"><div>For the customer${o.signedOffBy ? `: <b>${esc(o.signedOffBy)}</b>, ${esc(day(o.signedOffOn))}` : " (name, signature, date)"}</div><div>For ${esc(business)} (name, signature, date)</div></div>`
  return paperPage(`Go-live ${o.number}`, body, { accent: "software", footer: "Keep this copy" })
}

const keyBox = (key: string) => `<p style="font-family:Consolas,monospace;font-size:22px;font-weight:700;letter-spacing:2px;text-align:center;border:1.5px dashed var(--accent);border-radius:10px;padding:14px">${esc(key)}</p>`

export function licenceCertificateHtml(l: LicenceDetail, business: string): string {
  const body = `${paperHeader({
    business, tagline: TAGLINE, title: "Licence certificate",
    facts: [["Licence no.", l.number], ["Starts", day(l.startDate)], ["Ends", l.endDate ? day(l.endDate) : "No end date"]],
    status: { text: LICENCE_STAGE[l.stage].label, tone: l.stage === "Active" ? "paid" : l.stage === "Blocked" || l.stage === "Ended" || l.stage === "EndingSoon" ? "due" : "info" },
  })}
    ${parties([{ label: "Given to", html: `<b>${esc(l.customerName ?? "")}</b>` }, { label: "Product", html: `<b>${esc(l.productName ?? "")}</b>${l.planName ? `<br>${esc(l.planName)}` : ""}` }])}
    <h2>Licence key</h2>
    ${keyBox(l.key)}
    <h2>What it allows</h2>
    ${kvTable([["Users", limitText(l.maxUsers)], ["Devices", limitText(l.maxDevices)], ["Branches", limitText(l.maxBranches)]])}
    <p style="margin-top:22px">${esc(business)} allows the customer named above to use this software within these limits and dates.</p>
    <div class="sign"><div>For ${esc(business)}</div><div>Date</div></div>`
  return paperPage(`Licence ${l.number}`, body, { accent: "software", footer: "Keep the key private" })
}

/** The words of the agreement: as signed, or the draft with the details filled in. */
export function agreementText(a: AgreementDetail, business: string, fmt: (n: number) => string): string {
  if (a.signedBody) return a.signedBody
  return fillAgreement(a.body, {
    customer: a.party, contact: a.contactName ?? a.partyContact, phone: a.partyPhone, email: a.partyEmail, address: a.partyAddress, company: business, product: a.productName,
    start: longDay(a.startDate), end: a.endDate ? longDay(a.endDate) : "no fixed date", value: a.value != null ? fmt(a.value) : null, notice: String(a.noticeDays), number: a.number,
    renewal: a.renews ? `It then renews by itself for ${a.renewMonths} month${a.renewMonths === 1 ? "" : "s"} each time.` : "It does not renew by itself.",
  })
}

export function agreementHtml(a: AgreementDetail, business: string, fmt: (n: number) => string): string {
  const signed = !!a.signedOn
  // One paper for both: what they may use, and their key once it is signed.
  const licence = !carriesLicence(a) ? "" : `<h2>Licence for ${esc(a.productName ?? "")}</h2>
    ${kvTable([["Users allowed", limitText(a.maxUsers)], ["Devices allowed", limitText(a.maxDevices)], ["Branches allowed", limitText(a.maxBranches)]])}
    ${a.licenceKey ? keyBox(a.licenceKey) : signed ? "" : `<p class="muted">The licence key is written here once both sides have signed.</p>`}`
  const body = `${paperHeader({
    business, tagline: TAGLINE, title: agreementTypeName(a.type),
    facts: [["No.", a.number], ["Starts", day(a.startDate)], ["Ends", a.endDate ? day(a.endDate) : "No end date"], ["Signed", day(a.signedOn)]],
    status: { text: AGREEMENT_STAGE[a.stage].label, tone: a.stage === "Active" ? "paid" : "info" },
  })}
    <p class="big">${esc(a.title)}</p>
    ${parties([{ label: "Between", html: `<b>${esc(business)}</b>` }, { label: "And", html: [`<b>${esc(a.party ?? "")}</b>`, esc(a.contactName ?? a.partyContact ?? ""), esc(a.partyPhone ?? ""), esc(a.partyEmail ?? ""), esc(a.partyAddress ?? "")].filter(Boolean).join("<br>") }])}
    <div style="white-space:pre-wrap;margin-top:16px;font-size:13px;line-height:1.6">${esc(agreementText(a, business, fmt)) || "<span class=\"muted\">Nothing written yet.</span>"}</div>
    ${licence}
    <div class="sign"><div>For ${esc(a.party ?? "the other side")}${signed ? `: <b>${esc(a.signedByThem)}</b>, ${esc(day(a.signedOn))}` : " (name, signature, date)"}</div>
      <div>For ${esc(business)}${signed ? `: <b>${esc(a.signedByUs)}</b>, ${esc(day(a.signedOn))}` : " (name, signature, date)"}</div></div>`
  return paperPage(`Agreement ${a.number}`, body, { accent: "software", footer: agreementTypeName(a.type) })
}
