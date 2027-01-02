// Onboarding, licences and agreements of a SaaS / software company (migration 736).
// Same address and same plain error messages as generic-software.ts.

import { send } from "./generic-software"
import type { AgreementAlert, AgreementStage, LicenceStage, OnboardingStage } from "@/lib/generic/software-lifecycle"

export interface HistoryLine { action: string; note: string | null; by: string | null; at: string }
export interface ChecklistStep { title: string; days: number; kind?: "GoLive" | "SignOff" | null }
/** checklistId 0 = the built-in one, which cannot be changed. */
export interface Checklist { checklistId: number; name: string; productId: number | null; productName: string | null; steps: ChecklistStep[] }

export interface Onboarding {
  onboardingId: number; number: string; customerId: number; customerName: string | null; productId: number; productName: string | null
  managerStaffId: number | null; managerName: string | null
  startDate: string; targetDate: string; goLiveDate: string | null; signedOffOn: string | null; signedOffBy: string | null
  stage: OnboardingStage; blockedReason: string | null; notes: string | null; agreementId: number | null; licenceId: number | null
  late: boolean; stepsDone: number; stepsTotal: number; stepsLate: number; nextStep: string | null
}
export type StepState = "Open" | "Done" | "Skipped"
export interface OnboardingStep {
  stepId: number; title: string; kind: "GoLive" | "SignOff" | null; staffId: number | null; staffName: string | null
  dueDate: string | null; state: StepState; doneOn: string | null; doneBy: string | null; notes: string | null; files: string[]; late: boolean
}
export interface Training { trainingId: number; date: string; topic: string; trainerStaffId: number | null; trainerName: string | null; mode: string; attendees: string | null; notes: string | null }
export interface OnboardingDetail extends Onboarding { steps: OnboardingStep[]; trainings: Training[]; agreement: Agreement | null; licence: Licence | null; history: HistoryLine[] }

export interface Licence {
  licenceId: number; number: string; customerId: number; customerName: string | null; productId: number; productName: string | null; serviceId: number | null; planName: string | null
  key: string; isTrial: boolean; startDate: string; endDate: string | null; daysLeft: number | null
  maxUsers: number | null; maxDevices: number | null; maxBranches: number | null; isBlocked: boolean; blockedReason: string | null; notes: string | null
  stage: LicenceStage; devicesInUse: number
}
export interface LicenceDevice { deviceId: number; kind: "Device" | "Address"; name: string; addedOn: string; addedBy: string | null; removedOn: string | null; removedBy: string | null }
export interface LicenceDetail extends Licence { createdBy: string | null; createdAt: string; devices: LicenceDevice[]; history: HistoryLine[] }

export interface AgreementTemplate { templateId: number; name: string; type: string; body: string; months: number | null; renews: boolean; noticeDays: number }
export interface Agreement {
  agreementId: number; number: string; type: string; title: string; isStaff: boolean
  customerId: number | null; staffId: number | null; partyName: string | null; partyContact: string | null; party: string | null
  productId: number | null; productName: string | null; startDate: string; endDate: string | null
  /** The end of the running term: later than endDate once it has renewed by itself. */
  termEnd: string | null
  value: number | null; renews: boolean; renewMonths: number | null; noticeDays: number; noticeDate: string | null
  stage: AgreementStage; signedOn: string | null; alert: AgreementAlert | null
  /** The licence (756): how much they may use, null = no limit, and the key made at signing. */
  maxUsers: number | null; maxDevices: number | null; maxBranches: number | null; licenceKey: string | null
}
export interface AgreementDetail extends Agreement {
  body: string | null; signedBody: string | null; sentOn: string | null; signedByThem: string | null; signedByUs: string | null; files: string[]; createdBy: string | null
  partyPhone: string | null; partyEmail: string | null; partyAddress: string | null; contactName: string | null; onboardingId: number | null; history: HistoryLine[]
}
export interface ClientLifecycle { onboardings: Onboarding[]; licences: Licence[]; agreements: Agreement[] }
export interface SoftwareNumbers { onboarding: string; licence: string; agreement: string }

type Id = { id: number }

export const getSoftwareNumbers = () => send<SoftwareNumbers>("GET", "/settings/numbers")
export const saveSoftwareNumbers = (n: SoftwareNumbers) => send<void>("PUT", "/settings/numbers", n)
export const getClientLifecycle = (id: number) => send<ClientLifecycle>("GET", `/clients/${id}/lifecycle`)

export const getChecklists = () => send<Checklist[]>("GET", "/checklists")
export const saveChecklist = (c: object) => send<Id>("POST", "/checklists", c)
export const deleteChecklist = (id: number) => send<void>("DELETE", `/checklists/${id}`)

export const getOnboardings = () => send<Onboarding[]>("GET", "/onboardings")
export const getOnboarding = (id: number) => send<OnboardingDetail>("GET", `/onboardings/${id}`)
export const saveOnboarding = (id: number | null, o: object) => (id ? send<Id>("PUT", `/onboardings/${id}`, o) : send<Id>("POST", "/onboardings", o))
export const saveOnboardingStep = (id: number, s: object) => send<Id>("PUT", `/onboardings/${id}/steps`, s)
export const deleteOnboardingStep = (id: number, stepId: number) => send<void>("DELETE", `/onboardings/${id}/steps/${stepId}`)
export const saveTraining = (id: number, t: object) => send<Id>("PUT", `/onboardings/${id}/trainings`, t)
export const deleteTraining = (id: number, trainingId: number) => send<void>("DELETE", `/onboardings/${id}/trainings/${trainingId}`)
export const actOnOnboarding = (id: number, act: "block" | "unblock" | "golive" | "signoff" | "cancel", data: object = {}) => send<void>("PUT", `/onboardings/${id}/do/${act}`, data)

export const getLicences = () => send<Licence[]>("GET", "/licences")
export const getLicence = (id: number) => send<LicenceDetail>("GET", `/licences/${id}`)
export const saveLicence = (id: number | null, l: object) => (id ? send<Id>("PUT", `/licences/${id}`, l) : send<Id>("POST", "/licences", l))
export const actOnLicence = (id: number, act: "renew" | "block" | "unblock" | "newkey", data: object) => send<void>("PUT", `/licences/${id}/do/${act}`, data)
export const addLicenceDevice = (id: number, d: { kind: string; name: string }) => send<Id>("PUT", `/licences/${id}/devices`, d)
export const removeLicenceDevice = (id: number, deviceId: number) => send<void>("PUT", `/licences/${id}/devices/${deviceId}/removed`, {})

/** Staff agreements have their own address, because they follow the Staff permission. */
const side = (staff: boolean) => (staff ? "/staff-agreements" : "/agreements")
export const getAgreementTemplates = (staff: boolean) => send<AgreementTemplate[]>("GET", `${side(staff)}/templates`)
export const saveAgreementTemplate = (staff: boolean, t: object) => send<Id>("POST", `${side(staff)}/templates`, t)
export const deleteAgreementTemplate = (staff: boolean, id: number) => send<void>("DELETE", `${side(staff)}/templates/${id}`)
export const getAgreements = (staff: boolean) => send<Agreement[]>("GET", side(staff))
export const getAgreement = (staff: boolean, id: number) => send<AgreementDetail>("GET", `${side(staff)}/${id}`)
export const saveAgreement = (staff: boolean, id: number | null, a: object) => (id ? send<Id>("PUT", `${side(staff)}/${id}`, a) : send<Id>("POST", side(staff), a))
export const actOnAgreement = (staff: boolean, id: number, act: "send" | "draft" | "sign" | "files" | "extend" | "end" | "cancel", data: object = {}) => send<void>("PUT", `${side(staff)}/${id}/do/${act}`, data)
export const deleteAgreement = (staff: boolean, id: number) => send<void>("DELETE", `${side(staff)}/${id}`)
