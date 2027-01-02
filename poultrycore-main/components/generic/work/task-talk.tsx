"use client"

// The comments under a task, the same for the person who does it and for who looks after it.

import { useState } from "react"
import { Loader2, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FileThumbs, fmtMoment } from "@/components/generic/software/software-shell"
import { Markdown, MarkdownEditor } from "@/components/generic/work/markdown"
import { Face } from "@/components/generic/work/work-ui"
import type { MyTaskDetail } from "@/lib/api/generic-tasks"

export function TaskTalk({ comments, busy, onSend }: {
  comments: MyTaskDetail["comments"]; busy: boolean
  /** Saves; false when it was refused, so the words stay. */
  onSend: (c: { body: string; files: string[] }) => Promise<boolean>
}) {
  const [body, setBody] = useState("")
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-slate-900">Comments</p>
      {comments.length > 0 && <ol className="space-y-2">{comments.map((c) => <li key={c.commentId} className="flex items-start gap-2.5"><Face name={c.by ?? "Team"} className="h-8 w-8 text-xs" /><div className="min-w-0 flex-1 space-y-1.5 rounded-xl rounded-tl-sm border border-slate-200 bg-white px-4 py-3 text-sm"><div className="flex flex-wrap gap-x-2 text-xs text-slate-600"><b>{c.by ?? "Team"}</b><span className="ml-auto">{fmtMoment(c.at)}</span></div><Markdown text={c.body} /><FileThumbs files={c.files} /></div></li>)}</ol>}
      <MarkdownEditor id="task-comment" label="Comment" rows={3} placeholder="Write a comment" value={body} onChange={setBody} />
      <Button id="task-comment-go" variant="outline" className="h-10 rounded-xl" disabled={busy || !body.trim()} onClick={async () => { if (await onSend({ body: body.trim(), files: [] })) setBody("") }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send</Button>
    </div>
  )
}
