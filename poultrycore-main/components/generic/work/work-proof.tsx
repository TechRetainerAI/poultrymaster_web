"use client"

// Code links and pictures of the work on one task (758). Used on My day and on the task's own page.

import { useRef, useState } from "react"
import { ExternalLink, GitBranch, Loader2, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FileThumbs, PictureButton } from "@/components/generic/software/software-shell"
import { usePastedPictures } from "@/components/generic/work/paste-pictures"
import type { AttachChange, AttachKind } from "@/lib/api/generic-tasks"
import type { BoardItem } from "@/lib/api/generic-software-work"
import { linkName, type TaskRights } from "@/lib/generic/tasks"

const web = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : null)

export function WorkProof({ task, rights, edit, attach }: {
  task: Pick<BoardItem, "links" | "proof" | "codeUrl">; rights: TaskRights | null; edit: boolean
  /** Saves and reloads; false when it was refused. */
  attach: (kind: AttachKind, change: AttachChange) => Promise<boolean>
}) {
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)
  const zone = useRef<HTMLDivElement>(null)
  const addPictures = !!rights?.proof && edit, addLinks = !!rights?.links && edit
  const pasting = usePastedPictures(zone, addPictures, (add) => void attach("proof", { add }), true)
  const addLink = async () => { if (!url.trim()) return; setBusy(true); if (await attach("link", { add: [url.trim()] })) setUrl(""); setBusy(false) }
  const code = web(task.codeUrl)
  if (!addPictures && !addLinks && task.links.length === 0 && task.proof.length === 0) return null

  return (
    <div ref={zone} data-paste className="space-y-4">
      {(addLinks || task.links.length > 0) && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600"><span className="flex-1">Code links</span>
            {code && <a className="inline-flex items-center gap-1 text-violet-700 hover:underline" href={code} target="_blank" rel="noopener noreferrer"><GitBranch className="h-3.5 w-3.5" /> Open the project code</a>}</div>
          {task.links.length > 0 && <ul className="space-y-1 text-sm">{task.links.map((l) => (
            <li key={l.url} className="flex items-center gap-1">
              <a className="inline-flex min-w-0 items-center gap-1 text-violet-700 hover:underline" href={web(l.url) ?? undefined} target="_blank" rel="noopener noreferrer" title={l.url}><ExternalLink className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{linkName(l.url)}</span></a>
              {edit && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Take off ${linkName(l.url)}`} onClick={() => attach("link", { remove: l.url })}><X className="h-3.5 w-3.5" /></Button>}
            </li>))}</ul>}
          {addLinks && <div className="flex gap-2">
            <Input id="task-link" aria-label="Code link" inputMode="url" placeholder="Link to a pull request, commit or branch" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addLink() } }} />
            <Button type="button" id="task-link-add" variant="outline" disabled={busy || !url.trim()} onClick={addLink}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add</Button></div>}
        </div>)}
      {(addPictures || task.proof.length > 0) && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-600">Pictures of the work</p>
          <FileThumbs files={task.proof.map((p) => p.path)} onRemove={edit ? (path) => void attach("proof", { remove: path }) : undefined} />
          {addPictures && <div className="flex flex-wrap items-center gap-2"><PictureButton label="Add pictures" onAdded={(add) => void attach("proof", { add })} />
            <span className="text-xs text-slate-500" role="status">{pasting ? "Adding the picture..." : "or copy a screenshot and press Ctrl+V"}</span></div>}
        </div>)}
    </div>
  )
}
