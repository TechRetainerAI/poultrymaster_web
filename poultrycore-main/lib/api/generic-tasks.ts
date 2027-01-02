// Tasks with approval (migration 758). "my-tasks" is a person's own work, on My day; the rest is the Tasks page.

import { send } from "./generic-software"
import type { BoardItem, BoardItemDetail } from "./generic-software-work"
import type { ReportDraft, TeamTaskReport } from "@/lib/generic/task-report"
import type { TaskRights } from "@/lib/generic/tasks"
import type { ItemStage } from "@/lib/generic/software-work"

/** One's own task: without the customers, tickets and linked tasks, which need their own permission. */
export type MyTaskDetail = Omit<BoardItemDetail, "askedBy" | "ticketList" | "linked">
export interface MyTasks { rights: TaskRights; products: { productId: number; name: string }[]; tasks: BoardItem[] }
export type AttachKind = "link" | "proof"
export type AttachChange = { add: string[] } | { remove: string }
export type Decision = "approve" | "accept" | "back" | "reject"

export const getMyTasks = () => send<MyTasks>("GET", "/my-tasks")
export const getTaskRights = () => send<TaskRights>("GET", "/my-tasks/rights")
export const getMyTask = (id: number) => send<MyTaskDetail>("GET", `/my-tasks/${id}`)
export const startOwnTask = (t: { what: string; why: string; result: string; productId: number | null }) => send<{ id: number }>("POST", "/my-tasks", t)
export const moveMyTask = (id: number, stage: ItemStage) => send<void>("PUT", `/my-tasks/${id}/stage`, { stage })
export const blockMyTask = (id: number, tag: string | null, reason: string | null) => send<void>("PUT", `/my-tasks/${id}/block`, { tag, reason })
export const attachToMyTask = (id: number, kind: AttachKind, change: AttachChange) => send<void>("PUT", `/my-tasks/${id}/attached/${kind}`, change)
export const tickMyTask = (id: number, line: number, done: boolean) => send<void>("PUT", `/my-tasks/${id}/tick`, { line, done })
export const commentMyTask = (id: number, c: { body: string; files: string[] }) => send<{ id: number }>("PUT", `/my-tasks/${id}/comments`, c)

/** Sends the task report and hands the task in. `done` = straight to Done, for who may do that. */
export const sendTaskReport = (id: number, r: ReportDraft & { done: boolean }) => send<void>("PUT", `/my-tasks/${id}/report`, r)

// The team's tasks (760): for the owner, admins and the lead of a software. No other permission is needed.
export interface TeamPerson { staffId: number; name: string; /** Without a login nobody sees tasks on My day. */ hasLogin: boolean; isMe: boolean }
export interface TeamProduct { productId: number; name: string; leadId: number | null; staffIds: number[] }
export interface TeamWork { rights: TaskRights; products: TeamProduct[]; people: TeamPerson[]; tasks: BoardItem[] }
export interface GivenTask { title: string; description: string; /** Who leads it. */ staffId: number; /** The others of the group. */ people: number[]; productId: number | null; dueDate: string | null; priority: string; files: string[] }
export const getTeamWork = () => send<TeamWork>("GET", "/team-tasks")
export const getTeamTask = (id: number) => send<MyTaskDetail>("GET", `/team-tasks/${id}`)
export const giveTask = (t: GivenTask) => send<{ id: number }>("POST", "/team-tasks", t)
export const changeTeamTask = (id: number, t: Partial<Pick<GivenTask, "title" | "description" | "staffId" | "dueDate" | "priority" | "people">>) => send<{ id: number }>("PUT", `/team-tasks/${id}`, t)
export const decideTeamTask = (id: number, act: Decision, d: { note?: string | null; files?: string[] } = {}) => send<void>("PUT", `/team-tasks/${id}/decision/${act}`, d)
export const commentTeamTask = (id: number, c: { body: string; files: string[] }) => send<{ id: number }>("PUT", `/team-tasks/${id}/comments`, c)
export const deleteTeamTask = (id: number) => send<void>("DELETE", `/team-tasks/${id}`)
export const getTaskReports = (days: number) => send<TeamTaskReport[]>("GET", `/team-tasks/reports?days=${days}`)

/** The task board (761): what this login may see. people: everybody for who looks after tasks, otherwise who shares a task. */
export interface TaskBoardData { rights: TaskRights; people: TeamPerson[]; tasks: BoardItem[] }
export const getTaskBoard = (days: number) => send<TaskBoardData>("GET", `/team-tasks/board?days=${days}`)
export const moveTeamTask = (id: number, stage: ItemStage) => send<void>("PUT", `/team-tasks/${id}/stage`, { stage })

export const attachToTask = (id: number, kind: AttachKind, change: AttachChange) => send<void>("PUT", `/board/${id}/attached/${kind}`, change)
export const decideTask = (id: number, act: Decision, d: { note?: string | null; files?: string[] } = {}) => send<void>("PUT", `/board/${id}/decision/${act}`, d)
