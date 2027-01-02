"use client"

// Opens the right window for a task (761): who looks after it gets the window with the decision, who works on it the one with the work.

import { MyTaskDialog } from "@/components/generic/work/my-task-dialog"
import { TeamTaskDialog } from "@/components/generic/work/team-task-dialog"
import type { TeamWork } from "@/lib/api/generic-tasks"
import { decidesTask, managesTask, worksOnTask, type TaskApproval, type TaskPerson, type TaskRights } from "@/lib/generic/tasks"

export interface Opened { itemId: number; productId: number | null; staffId: number | null; people: TaskPerson[]; stage: string; approval: TaskApproval }

export function OpenTask({ task, rights, team, onClose, onChanged }: { task: Opened | null; rights: TaskRights | null; /** Null for who looks after nothing. */ team: TeamWork | null; onClose: () => void; onChanged: () => void }) {
  const manages = !!task && !!team && managesTask(rights, task.productId)
  // One's own work opens as work, unless it waits for the decision of this very person.
  const asManager = manages && (!worksOnTask(task, rights?.staffId) || (decidesTask(rights, task) && (["Review", "Testing", "Done"].includes(task.stage) || task.approval !== "Approved")))
  return <>
    {team && <TeamTaskDialog id={asManager ? task.itemId : null} team={team} onClose={onClose} onChanged={onChanged} />}
    {rights && <MyTaskDialog id={task && !asManager ? task.itemId : null} rights={rights} onClose={onClose} onChanged={onChanged} />}
  </>
}
