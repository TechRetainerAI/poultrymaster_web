// Generic Employee Management, phases 1 and 3 (migrations 757, 759): /api/generic-company/{farmId}/work/...
// The main switch, work sessions and the daily report. Every rule is checked by the server; a broken rule comes back as a plain message.

import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import type { ReportMode, ReportTask } from "@/lib/generic/report"
import type { ItemStage } from "@/lib/generic/software-work"
import type { ReportAnswers, ReportDraft } from "@/lib/generic/task-report"
import type { WorkPreset, WorkSettings } from "@/lib/generic/work"

export interface WorkSession {
  sessionId: number
  /** The business day it started on, also when it ended after midnight. */
  day: string
  startedAt: string
  endedAt: string | null
  minutes: number
  /** Null = not late, or flexible hours. */
  lateMinutes: number | null
  /** Still open after 16 hours. */
  forgotten: boolean
  /** Who typed the end time in; null = ended with the button. */
  correctedBy: string | null
}
export interface MyDay {
  settings: WorkSettings
  today: string
  /** Null: this login is not connected to anybody on the Staff page. */
  staff: { staffId: number; name: string } | null
  open: WorkSession | null
  /** The last 14 days, newest first. */
  sessions: WorkSession[]
  /** Null: the daily report is off. */
  report: {
    mode: Exclude<ReportMode, "Off">
    /** The day this person is working on: after midnight still the day the running session started. */
    day: string
    active: boolean; sentAt: string | null
    /** Earlier days of this week with work and no report, newest first. */
    missing: string[]
    /** The words left on unfinished tasks in the last report. */
    left: { itemId: number; note: string; day: string }[]
  } | null
}
export interface ReportFacts { sessions: WorkSession[]; tasks: ReportTask[] }
export interface ReportCarry { itemId: number; number: string; title: string; note: string | null }
export interface OpenTask { itemId: number; number: string; title: string; stage: ItemStage; blocked: boolean }
export interface MyReport extends ReportAnswers {
  day: string; facts: ReportFacts; carry: ReportCarry[]; sentAt: string | null; changedAt: string | null
  /** 761: the company uses tasks, so code, database and app settings are asked. */
  asks: boolean
  /** The task reports of that day. */
  handedIn: (ReportAnswers & { number: string; title: string })[]
  /** The person's unfinished tasks. What is said to be finished goes to Done when the report is sent. */
  open: OpenTask[]
}
export interface TeamReports {
  mode: ReportMode; day: string
  /** 760: read by a team lead, so only the tasks of their own software and no working hours. */
  partly?: boolean
  /** 761: false = only one's own report. */
  team: boolean
  /** Worked that day and sent nothing; only filled when the report is required. */
  waiting: string[]
  reports: (Omit<MyReport, "day" | "sentAt" | "asks" | "handedIn" | "open"> & { staffId: number; name: string; sentAt: string })[]
}
export interface TeamDay {
  settings: WorkSettings
  day: string
  people: { staffId: number; name: string; role: string | null; hasLogin: boolean; open: WorkSession | null; sessions: WorkSession[] }[]
}
export type { WorkPreset, WorkSettings }

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("No company is selected")
  const endpoint = `/generic-company/${encodeURIComponent(farmId)}/work${path}`
  const r = await fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(explainHttpError(method, endpoint, r.status, await r.text().catch(() => "")))
  const txt = r.status === 204 ? "" : await r.text()
  return (txt ? JSON.parse(txt) : null) as T
}

export const getWorkSettings = () => send<WorkSettings>("GET", "/settings")
export const saveWorkSettings = (s: WorkSettings) => send<void>("PUT", "/settings", s)
export const getMyDay = () => send<MyDay>("GET", "/me")
export const startSession = () => send<{ id: number }>("POST", "/me/start", {})
/** `endedAt` is company time ("2026-12-30T17:30"); left out = now. */
export const endSession = (endedAt?: string) => send<void>("POST", "/me/end", { endedAt: endedAt ?? null })
export const getTeamDay = (day: string) => send<TeamDay>("GET", `/team?day=${day}`)
export const fixSessionEnd = (id: number, endedAt: string) => send<void>("PUT", `/team/${id}/end`, { endedAt })
export const getMyReport = (day: string) => send<MyReport | null>("GET", `/me/report?day=${day}`)
export const sendMyReport = (r: ReportDraft & { day: string; finished: number[]; carry: { itemId: number; note: string }[] }) => send<void>("PUT", "/me/report", r)
export const getTeamReports = (day: string) => send<TeamReports>("GET", `/team/reports?day=${day}`)
