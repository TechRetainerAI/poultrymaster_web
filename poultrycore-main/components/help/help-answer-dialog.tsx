"use client"

import Link from "next/link"
import { useState } from "react"
import { Check, ChevronLeft, ChevronRight, ExternalLink, Link2, MessageCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import type { HelpEntry } from "@/lib/help/help-types"
import { toneFor } from "@/lib/help/poultry-help-content"
import { lookFor } from "./category-look"
import { HelpBody } from "./help-entry-card"

const KIND_WORD = { faq: "Question", fix: "Troubleshooting", term: "Glossary" } as const

/**
 * One Help Center answer in a popup: the question, the answer, buttons for
 * the pages it is about (only pages this user may open), Copy link, and
 * Previous / Next through the list it was opened from.
 */
export function HelpAnswerDialog({
  entry, list, onChange, canOpen, matched = [], onAskSupport,
}: {
  /** The answer shown, or null when closed. */
  entry: HelpEntry | null
  /** The list it was opened from, for Previous / Next. */
  list: HelpEntry[]
  onChange: (entry: HelpEntry | null) => void
  canOpen: (href: string) => boolean
  matched?: string[]
  onAskSupport: (question: string) => void
}) {
  const [copied, setCopied] = useState(false)
  const i = entry ? list.findIndex((e) => e.id === entry.id) : -1
  const prev = i > 0 ? list[i - 1] : null
  const next = i >= 0 && i < list.length - 1 ? list[i + 1] : null

  const copyLink = async () => {
    if (!entry) return
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/help#${entry.id}`)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard blocked: nothing to do */ }
  }

  const look = entry ? lookFor(entry.category) : null
  const links = (entry?.links ?? []).filter((l) => canOpen(l.href))

  return (
    <Dialog open={entry !== null} onOpenChange={(o) => { if (!o) onChange(null) }}>
      <DialogContent
        className="max-h-[88vh] w-[96vw] max-w-2xl gap-0 overflow-hidden p-0"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" && next) onChange(next)
          if (e.key === "ArrowLeft" && prev) onChange(prev)
        }}
      >
        {entry && look && (
          <div className="flex max-h-[88vh] flex-col">
            {/* Header */}
            <div className="flex items-start gap-4 border-b border-slate-100 bg-gradient-to-br from-white to-slate-50 px-6 pb-5 pt-6 pr-12">
              <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border", toneFor(entry.category).badge)}>
                <look.icon className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <div className="mb-1.5 flex flex-wrap gap-1.5">
                  <Badge variant="outline" className={`text-[10px] font-medium ${toneFor(entry.category).badge}`}>{entry.category}</Badge>
                  <Badge variant="outline" className="border-slate-200 bg-white text-[10px] font-medium text-slate-500">{KIND_WORD[entry.kind]}</Badge>
                </div>
                <DialogTitle className="text-lg font-semibold leading-snug text-slate-900">{entry.title}</DialogTitle>
                <DialogDescription className="sr-only">The answer to this question</DialogDescription>
              </div>
            </div>

            {/* Answer */}
            <div className="flex-1 overflow-y-auto px-6 py-5 text-sm leading-relaxed text-slate-700">
              <HelpBody body={entry.body} matched={matched} />
              {links.length > 0 && (
                <div className="mt-5 flex flex-wrap gap-2">
                  {links.map((l) => (
                    <Button key={l.href} asChild size="sm" className="bg-indigo-600 hover:bg-indigo-700">
                      <Link href={l.href}>{l.label} <ExternalLink className="ml-1.5 h-3.5 w-3.5" /></Link>
                    </Button>
                  ))}
                </div>
              )}
              <p className="mt-5 text-xs text-slate-500">
                Still stuck?{" "}
                <button type="button" onClick={() => { onAskSupport(entry.title); onChange(null) }} className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline">
                  <MessageCircle className="h-3.5 w-3.5" /> Ask support
                </button>
              </p>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3">
              <Button variant="ghost" size="sm" disabled={!prev} onClick={() => prev && onChange(prev)}>
                <ChevronLeft className="mr-1 h-4 w-4" /> Previous
              </Button>
              <div className="flex items-center gap-3">
                {list.length > 1 && i >= 0 && <span className="hidden text-xs text-slate-400 sm:inline">{i + 1} of {list.length}</span>}
                <button
                  type="button"
                  onClick={copyLink}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                  aria-label="Copy a link to this answer"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Link2 className="h-3.5 w-3.5" />}
                  {copied ? "Link copied" : "Copy link"}
                </button>
              </div>
              <Button variant="ghost" size="sm" disabled={!next} onClick={() => next && onChange(next)}>
                Next <ChevronRight className="ml-1 h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
