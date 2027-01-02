// Development board, sprints, releases, time log and change requests of a SaaS / software company
// (migration 737). Same address and same plain error messages as generic-software.ts.

import { send } from "./generic-software"
import type { HistoryLine } from "./generic-software-lifecycle"
import type { Priority, TicketStage } from "@/lib/generic/software"
import type { TaskReport } from "@/lib/generic/task-report"
import type { TaskApproval, TaskOrigin, TaskPerson } from "@/lib/generic/tasks"
import type { ChangeStage, ItemKind, ItemStage, ReleaseCheck, ReleaseStage, SheetStage } from "@/lib/generic/software-work"

export interface WorkLookups {
  sprints: { sprintId: number; name: string; stage: Sprint["stage"] }[]
  releases: { releaseId: number; productId: number; version: string; stage: ReleaseStage }[]
  projects: { projectId: number; name: string; customerId: number | null }[]
  items: { itemId: number; number: string; title: string; productId: number | null; stage: ItemStage }[]
  /** Approved or being worked on. */
  changes: { changeId: number; number: string; title: string; customerId: number; stage: ChangeStage }[]
  labels: string[]
}
export interface BoardItem {
  itemId: number; number: string; kind: ItemKind; stage: ItemStage; title: string
  productId: number | null; productName: string | null; sprintId: number | null; sprintName: string | null
  releaseId: number | null; releaseVersion: string | null; releaseStage: ReleaseStage | null; changeId: number | null; changeNumber: string | null
  priority: Priority; size: string | null; severity: string | null; staffId: number | null; staffName: string | null
  dueDate: string | null; late: boolean; labels: string[]; checksDone: number; checksTotal: number
  decision: "Planned" | "Later" | "No" | null; blockedReason: string | null; doneAt: string | null; votes: number; tickets: number
  /** 758: started by the person themselves, and what a manager said about it. */
  origin: TaskOrigin; approval: TaskApproval; sentBackNote: string | null; blockedTag: string | null
  links: { url: string; by: string | null; at: string }[]; proof: { path: string; by: string | null; at: string }[]
  /** Where the code of its software is. */
  codeUrl: string | null
  /** 760: the last report it was handed in with. */
  report: TaskReport | null
  /** 761: who works on it; the first one leads it. */
  people: TaskPerson[]
}
export interface CheckLine { text: string; done: boolean }
export interface BoardItemDetail extends BoardItem {
  description: string | null; moduleId: number | null; moduleName: string | null; checklist: CheckLine[]; files: string[]
  steps: string | null; expected: string | null; actual: string | null; versionFound: string | null; versionFixed: string | null; decisionReason: string | null
  createdBy: string | null; createdAt: string; minutes: number
  comments: { commentId: number; body: string; files: string[]; by: string | null; at: string }[]
  linked: BoardItem[]; askedBy: { customerId: number; name: string | null; note: string | null; at: string }[]
  ticketList: { ticketId: number; number: string; subject: string; stage: TicketStage; customerName: string | null }[]
  history: HistoryLine[]
}
type Brief = { itemId: number; number: string; title: string }
export interface Sprint {
  sprintId: number; name: string; goal: string | null; startDate: string; endDate: string; stage: "Planned" | "Running" | "Closed"; items: number; done: number; daysLeft: number
  result: { finished: Brief[]; carried: Brief[]; carriedTo: string | null; by: string | null } | null; closedAt: string | null
}
export interface Release {
  releaseId: number; productId: number; productName: string; version: string; plannedDate: string | null; releaseDate: string | null; stage: ReleaseStage; isCurrent: boolean; late: boolean | null
  checks: Partial<Record<ReleaseCheck, { by: string | null; on: string }>>; items: number; done: number; clients: number; clientsOn: number
}
export interface ReleaseDetail extends Release {
  notesNew: string | null; notesImproved: string | null; notesFixed: string | null; withdrawnReason: string | null; createdBy: string | null
  itemList: BoardItem[]; canAdd: (Brief & { stage: ItemStage })[]
  clientList: { customerId: number; name: string; version: string | null; phone: string | null; isOn: boolean }[]; history: HistoryLine[]
}
export interface TimeEntry {
  timeId: number; staffId: number; staffName: string | null; date: string; minutes: number; note: string | null; billable: boolean
  customerId: number | null; customerName: string | null; projectId: number | null; projectName: string | null; productId: number | null; productName: string | null
  ticketId: number | null; ticketNumber: string | null; itemId: number | null; itemNumber: string | null; changeId: number | null; changeNumber: string | null
  billedChangeId: number | null; billedChangeNumber: string | null; approved: boolean
}
export interface TimeWeek {
  /** Null when the login is not connected to a person on the Staff page. */
  staffId: number | null; staffName: string | null; weekStart: string; entries: TimeEntry[]
  sheet: { stage: SheetStage; note: string | null; by: string | null; at: string } | null
  timer: { startedAt: string; details: { note?: string | null } } | null
}
export interface TeamWeek { weekStart: string; waiting: { staffId: number; staffName: string | null; weekStart: string }[]; people: TimeWeek[] }
export interface TimeCosts {
  usual: { billRate: number | null; costRate: number | null }
  people: { staffId: number; staffName: string | null; billRate: number | null; costRate: number | null; minutes: number; billableMinutes: number; cost: number | null; worth: number | null }[]
}
export interface ChangeRequest {
  changeId: number; number: string; customerId: number; customerName: string | null; productId: number | null; productName: string | null; projectId: number | null; projectName: string | null
  title: string; stage: ChangeStage; hours: number | null; rate: number | null; price: number | null; taxPercent: number; tax: number; total: number; daysNeeded: number | null
  approvedOn: string | null; createdAt: string; items: number; done: number; balance: number | null
}
export interface ChangePart { title: string; hours: number | null }
export interface ChangeRequestDetail extends ChangeRequest {
  wants: string | null; why: string | null; parts: ChangePart[]; files: string[]; sentOn: string | null; approvedBy: string | null; declinedReason: string | null; deliveredOn: string | null; createdBy: string | null
  ticketId: number | null; ticketNumber: string | null; customerPhone: string | null; customerEmail: string | null; nextStages: ChangeStage[]
  billReversed: boolean; saleId: number | null; saleNumber: string | null; billedTotal: number | null; creditApplied: number | null; billedOn: string | null; deposits: number
  payments: { paymentId: number; kind: "Deposit" | "Payment"; amount: number; method: string | null; date: string; status: string }[]
  itemList: BoardItem[]; minutesWorked: number; pastHours: TimeEntry[]; history: HistoryLine[]
}
export interface UnbilledHours { usualRate: number | null; hours: TimeEntry[] }
export interface TicketWork { items: BoardItem[]; changes: ChangeRequest[]; open: Brief[] }
export interface ClientWork { changes: ChangeRequest[]; asked: BoardItem[]; unbilledMinutes: number }

type Id = { id: number }
const save = (path: string, id: number | null, body: object) => (id == null ? send<Id>("POST", path, body) : send<Id>("PUT", `${path}/${id}`, body))

export const getWorkLookups = () => send<WorkLookups>("GET", "/work-lookups")

export const getBoard = (days: number) => send<BoardItem[]>("GET", `/board?days=${days}`)
export const getBoardItem = (id: number) => send<BoardItemDetail>("GET", `/board/${id}`)
export const saveBoardItem = (id: number | null, i: object) => save("/board", id, i)
export const moveBoardItem = (id: number, stage: ItemStage) => send<void>("PUT", `/board/${id}/stage`, { stage })
export const blockBoardItem = (id: number, tag: string | null, reason: string | null) => send<void>("PUT", `/board/${id}/block`, { tag, reason })
export const tickBoardItem = (id: number, line: number, done: boolean) => send<void>("PUT", `/board/${id}/tick`, { line, done })
export const commentBoardItem = (id: number, c: { body: string; files: string[] }) => send<Id>("PUT", `/board/${id}/comments`, c)
export const linkBoardItem = (id: number, otherId: number, linked: boolean) => send<void>("PUT", `/board/${id}/links`, { otherId, linked })
export const voteBoardItem = (id: number, customerId: number, on: boolean, note?: string | null) => send<void>("PUT", `/board/${id}/votes`, { customerId, on, note })
export const deleteBoardItem = (id: number) => send<void>("DELETE", `/board/${id}`)

export const getTicketWork = (ticketId: number) => send<TicketWork>("GET", `/tickets/${ticketId}/work`)
export const makeItemFromTicket = (ticketId: number, i: { kind: ItemKind; title: string; steps?: string; severity?: string }) => send<Id>("POST", `/tickets/${ticketId}/work`, i)
export const joinItemToTicket = (ticketId: number, itemId: number, linked: boolean) => send<void>("PUT", `/tickets/${ticketId}/work`, { itemId, linked })

export const getSprints = () => send<Sprint[]>("GET", "/sprints")
export const saveSprint = (id: number | null, s: object) => save("/sprints", id, s)
export const startSprint = (id: number) => send<void>("PUT", `/sprints/${id}/started`)
export const closeSprint = (id: number, nextId: number | null) => send<void>("PUT", `/sprints/${id}/closed`, { nextId })
export const deleteSprint = (id: number) => send<void>("DELETE", `/sprints/${id}`)

export const getReleases = () => send<Release[]>("GET", "/releases")
export const getRelease = (id: number) => send<ReleaseDetail>("GET", `/releases/${id}`)
export const saveRelease = (id: number | null, r: object) => save("/releases", id, r)
export const actOnRelease = (id: number, act: "check" | "item" | "test" | "plan" | "release" | "withdraw" | "client", data: object = {}) => send<void>("PUT", `/releases/${id}/do/${act}`, data)
export const deleteRelease = (id: number) => send<void>("DELETE", `/releases/${id}`)

export const getTimeWeek = (day: string) => send<TimeWeek>("GET", `/time?day=${day}`)
/** Connects one's own login to a person on the Staff page, or adds that person (751). */
export const connectMe = (p: { staffId: number } | { firstName: string; lastName: string }) => send<Id>("PUT", "/time/me", p)
export const saveTime = (id: number | null, t: object) => save("/time", id, t)
export const removeTime = (id: number) => send<void>("PUT", `/time/${id}/removed`)
export const runTimer = (act: "start" | "stop" | "discard", data: object = {}) => send<void>("POST", `/time/timer/${act}`, data)
export const submitWeek = (week: string) => send<void>("POST", "/time/submitted", { week })
export const getTeamWeek = (day: string) => send<TeamWeek>("GET", `/time/team?day=${day}`)
export const saveTeamTime = (staffId: number, t: object) => send<Id>("PUT", `/time/team/${staffId}/hours`, t)
export const decideWeek = (staffId: number, week: string, act: "approve" | "return", note?: string) => send<void>("PUT", `/time/team/${staffId}/do/${act}`, { week, note })
export const getTimeCosts = (from: string, to: string) => send<TimeCosts>("GET", `/time/costs?from=${from}&to=${to}`)
export const saveTimeRate = (staffId: number, r: { billRate: number | null; costRate: number | null }) => send<void>("PUT", `/time/rates/${staffId}`, r)

export const getChanges = () => send<ChangeRequest[]>("GET", "/changes")
export const getChange = (id: number) => send<ChangeRequestDetail>("GET", `/changes/${id}`)
export const saveChange = (id: number | null, c: object) => save("/changes", id, c)
export const actOnChange = (id: number, act: "estimate" | "send" | "approve" | "decline" | "start" | "deliver", data: object = {}) => send<void>("PUT", `/changes/${id}/do/${act}`, data)
export const deleteChange = (id: number) => send<void>("DELETE", `/changes/${id}`)
export const billChange = (id: number) => send<{ saleId: number | null; total: number; creditApplied: number }>("POST", `/changes/${id}/bill`)
export const payChange = (id: number, p: { amount: number; method: string; cashAccountId: number; date: string; reference: string | null }) => send<Id>("POST", `/changes/${id}/pay`, p)
export const getUnbilledHours = () => send<UnbilledHours>("GET", "/changes/unbilled")
export const getClientWork = (id: number) => send<ClientWork>("GET", `/clients/${id}/work`)
