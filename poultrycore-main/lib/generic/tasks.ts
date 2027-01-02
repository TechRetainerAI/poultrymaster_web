// Tasks of a software company with approval (migration 758): the words and rules the screens share. No fetching here.
// The database checks everything again.

import type { ItemStage } from "@/lib/generic/software-work"

export type TaskOrigin = "Assigned" | "Self"
export type TaskApproval = "Approved" | "Pending" | "Rejected"

/** What the person who is signed in may do. Every rule is false when Tasks is switched off. */
export interface TaskRights {
  tasks: boolean; self: boolean; approval: boolean; links: boolean; proof: boolean
  /** 760: a task is handed in with a report. */
  report: boolean
  isAdmin: boolean
  /** Null: the login is not connected to a person on the Staff page. */
  staffId: number | null
  /** The software this person leads. */
  leadOf: number[]
}

/** Same keys and words as fngenericsoftware_blocklabel in the database; a test compares the two. */
export const BLOCK_TAGS = [
  ["Customer", "Waiting for the customer"], ["Access", "Waiting for access"], ["Decision", "Waiting for a decision"],
  ["Colleague", "Waiting for a colleague"], ["Technical", "Technical problem"], ["Other", "Other"],
] as const

/** The owner, an admin, or the lead of the software the task is about. */
export const managesTask = (r: TaskRights | null, productId: number | null) => !!r && (r.isAdmin || (productId != null && r.leadOf.includes(productId)))
/** 761: a task may belong to a group. The first one leads it. */
export interface TaskPerson { staffId: number; name: string | null; lead: boolean }
export const worksOnTask = (t: { staffId: number | null; people?: TaskPerson[] }, staffId: number | null | undefined) =>
  staffId != null && (t.staffId === staffId || !!t.people?.some((p) => p.staffId === staffId))

/** Which sort of task it is for the person who looks at it. The colours on the board follow it. */
export type TaskSort = "solo" | "group" | "lead" | "own"
export const TASK_SORTS: Record<TaskSort, { label: string; mine: string }> = {
  solo: { label: "One person", mine: "Just me" }, group: { label: "Group", mine: "With my group" }, lead: { label: "Group I lead", mine: "I lead the group" }, own: { label: "Own idea", mine: "My own idea" },
}
export const sortOfTask = (t: { staffId: number | null; origin: TaskOrigin; people?: TaskPerson[] }, me: number | null): TaskSort =>
  (t.people?.length ?? 0) > 1 ? (me != null && t.staffId === me ? "lead" : "group") : t.origin === "Self" ? "own" : "solo"

/** Somebody else approves a lead's own task; the owner and admins may approve their own. */
export const decidesTask = (r: TaskRights | null, t: { productId: number | null; staffId: number | null; people?: TaskPerson[] }) =>
  managesTask(r, t.productId) && (r!.isAdmin || !worksOnTask(t, r!.staffId))
/** May this person bring the task to Done, or out of it? */
export const finishesTask = (r: TaskRights | null, t: { productId: number | null; staffId: number | null; people?: TaskPerson[] }) => !r?.approval || decidesTask(r, t)

interface Mine { stage: ItemStage; approval: TaskApproval; blockedReason: string | null; origin: TaskOrigin }
export const inReview = (t: Pick<Mine, "stage">) => t.stage === "Review" || t.stage === "Testing"

/** My day: what I am on, what comes next, what waits for somebody, what is behind me. */
export function groupMine<T extends Mine>(tasks: T[]) {
  const open = tasks.filter((t) => t.approval !== "Rejected")
  return {
    now: open.filter((t) => t.stage === "InProgress"),
    next: open.filter((t) => t.stage === "ToDo" || t.stage === "Backlog"),
    review: open.filter(inReview),
    finished: tasks.filter((t) => t.approval === "Rejected" || t.stage === "Done"),
  }
}

/** What a manager should look at. */
export function forManager<T extends Mine & { productId: number | null; staffId: number | null; people?: TaskPerson[] }>(tasks: T[], r: TaskRights | null) {
  const mine = tasks.filter((t) => decidesTask(r, t)), open = mine.filter((t) => t.approval !== "Rejected" && t.stage !== "Done")
  const review = r?.approval ? open.filter(inReview) : []
  return {
    review,
    ideas: open.filter((t) => t.approval === "Pending" && !review.includes(t)),
    blocked: open.filter((t) => t.blockedReason && !review.includes(t)),
    rejected: mine.filter((t) => t.approval === "Rejected"),
  }
}

/** The Team tasks page: what waits for the manager, and everybody's open tasks. */
export function teamView<T extends Mine & { itemId: number; productId: number | null; staffId: number | null; people?: TaskPerson[]; late: boolean }>(tasks: T[], r: TaskRights | null) {
  const m = forManager(tasks, r), open = tasks.filter((t) => t.approval !== "Rejected" && t.stage !== "Done")
  return {
    waiting: [...new Map([...m.review, ...m.ideas, ...m.blocked].map((t) => [t.itemId, t])).values()],
    of: (staffId: number | null) => open.filter((t) => (staffId == null ? t.staffId == null : worksOnTask(t, staffId))),
    closed: tasks.filter((t) => t.approval === "Rejected" || t.stage === "Done"),
    open: open.length, late: open.filter((t) => t.late).length, working: open.filter((t) => t.stage === "InProgress").length,
  }
}

/** "https://github.com/you/school/pull/12" -> "Pull request 12, school" */
export function linkName(url: string): string {
  let u: URL
  try { u = new URL(url) } catch { return url }
  const p = u.pathname.split("/").filter(Boolean).filter((x) => x !== "-"), repo = p[1]
  const at = (word: string) => { const n = p.indexOf(word, 2); return n > 0 ? p[n + 1] : undefined }
  const pr = at("pull") ?? at("merge_requests") ?? at("pull-requests"), commit = at("commit") ?? at("commits"), branch = p.indexOf("tree", 2)
  if (pr) return `Pull request ${pr}, ${repo}`
  if (commit) return `Commit ${commit.slice(0, 7)}, ${repo}`
  if (branch > 0 && p[branch + 1]) return `Branch ${decodeURIComponent(p.slice(branch + 1).join("/"))}, ${repo}`
  const rest = u.host.replace(/^www\./, "") + (u.pathname === "/" ? "" : u.pathname)
  return rest.length > 60 ? `${rest.slice(0, 57)}...` : rest
}
