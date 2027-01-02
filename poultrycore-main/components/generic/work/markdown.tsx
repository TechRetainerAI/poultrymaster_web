"use client"

// Reading and writing formatted text, as on GitHub: a row of buttons, Write and Preview, and pictures in the middle of the words.

import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Bold, Code, Heading2, Italic, Link2, List, ListChecks, ListOrdered, Loader2, Quote, type LucideIcon } from "lucide-react"
import { PictureButton } from "@/components/generic/software/software-shell"
import { usePastedPictures } from "@/components/generic/work/paste-pictures"
import { blocks, inline, nextLine, type Block, type Inline } from "@/lib/generic/markdown"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { cn } from "@/lib/utils"

const Words = ({ of }: { of: Inline[] }) => <>{of.map((x, n): ReactNode => {
  switch (x.t) {
    case "text": return <Fragment key={n}>{x.text}</Fragment>
    case "code": return <code key={n} className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[0.85em] text-rose-700">{x.text}</code>
    case "b": return <strong key={n} className="font-semibold text-slate-900"><Words of={x.of} /></strong>
    case "i": return <em key={n}><Words of={x.of} /></em>
    case "s": return <s key={n} className="text-slate-500"><Words of={x.of} /></s>
    case "link": return <a key={n} href={x.href} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-sky-700 underline underline-offset-2 hover:text-sky-900"><Words of={x.of} /></a>
    case "img": return (
      <a key={n} href={toReceiptViewUrl(x.src) ?? undefined} target="_blank" rel="noopener noreferrer" className="my-2 block w-fit max-w-full">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={toReceiptViewUrl(x.src) ?? ""} alt={x.alt || "Picture"} className="max-h-96 max-w-full rounded-xl border border-slate-200 shadow-sm" /></a>)
  }
})}</>

const HEADS = { 1: "text-lg font-semibold", 2: "text-base font-semibold", 3: "text-sm font-semibold" } as const

function Blocks({ of }: { of: Block[] }): ReactNode {
  return of.map((b, n) => {
    switch (b.t) {
      case "h": return <p key={n} role="heading" aria-level={b.level + 3} className={cn(HEADS[b.level], "pt-1 text-slate-900", b.level === 1 && "border-b border-slate-200 pb-1.5")}><Words of={inline(b.text)} /></p>
      case "p": return <p key={n}>{b.lines.map((l, i) => <Fragment key={i}>{i > 0 && <br />}<Words of={inline(l)} /></Fragment>)}</p>
      case "code": return <pre key={n} className="overflow-x-auto rounded-xl bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-100">{b.text}</pre>
      case "hr": return <hr key={n} className="border-slate-200" />
      case "quote": return <blockquote key={n} className="space-y-2 border-l-4 border-slate-300 pl-4 text-slate-600"><Blocks of={b.of} /></blockquote>
      case "list": {
        const ticks = b.items.every((i) => i.done !== null), List = b.ordered ? "ol" : "ul"
        return <List key={n} start={b.ordered && b.start !== 1 ? b.start : undefined} className={cn("space-y-1", ticks ? "list-none" : b.ordered ? "list-decimal pl-6 marker:text-slate-500" : "list-disc pl-5 marker:text-slate-400")}>
          {b.items.map((i, k) => <li key={k}>{i.done !== null && <input type="checkbox" checked={i.done} readOnly disabled className="mr-2 h-3.5 w-3.5 translate-y-0.5 accent-emerald-600" aria-label={i.done ? "Done" : "Not done"} />}<Words of={inline(i.text)} />{i.of.length > 0 && <div className="mt-1 space-y-1"><Blocks of={i.of} /></div>}</li>)}</List>
      }
    }
  })
}

/** Text somebody wrote, with its headings, lists and pictures. Ordinary text from before looks as it always did. */
export const Markdown = ({ text, className }: { text: string; className?: string }) => <div data-md className={cn("min-w-0 space-y-2.5 break-words text-sm leading-relaxed text-slate-700", className)}><Blocks of={blocks(text)} /></div>

export function MarkdownEditor({ id, value, onChange, placeholder, rows = 6, label, disabled, pictures = true }: {
  id?: string; value: string; onChange: (v: string) => void; placeholder?: string; rows?: number
  /** Said to people who cannot see the heading above it. */
  label: string
  disabled?: boolean; pictures?: boolean
}) {
  const own = useId(), [preview, setPreview] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null), zone = useRef<HTMLDivElement>(null), now = useRef(value)
  useEffect(() => { now.current = value }, [value])
  // Grows with the words, up to a point.
  useEffect(() => { const b = box.current; if (!b || preview) return; b.style.height = "auto"; b.style.height = `${Math.min(b.scrollHeight + 2, 520)}px` }, [value, preview])

  /** Put `text` in place of from..to. The browser does it, so Ctrl+Z still works. */
  const put = (from: number, to: number, text: string, select?: [number, number]) => {
    const b = box.current
    if (!b) return
    b.focus(); b.setSelectionRange(from, to)
    if (!document.execCommand("insertText", false, text)) { onChange(b.value.slice(0, from) + text + b.value.slice(to)); requestAnimationFrame(() => select && b.setSelectionRange(...select)); return }
    if (select) b.setSelectionRange(...select)
  }
  const wrap = (mark: string, empty: string) => {
    const b = box.current!
    const { selectionStart: a, selectionEnd: z } = b, words = b.value.slice(a, z) || empty
    put(a, z, mark + words + mark, [a + mark.length, a + mark.length + words.length])
  }
  const lines = (start: (n: number) => string, mark: RegExp) => {
    const b = box.current!, a = b.value.lastIndexOf("\n", b.selectionStart - 1) + 1, e = b.value.indexOf("\n", b.selectionEnd), z = e < 0 ? b.value.length : e
    const old = b.value.slice(a, z).split("\n"), off = old.every((l) => mark.test(l))
    const text = old.map((l, n) => (off ? l.replace(mark, "") : start(n) + l.replace(/^(#{1,6} |> |[-*+] \[[ xX]\] |[-*+] |\d+[.)] )/, ""))).join("\n")
    put(a, z, text, [a + text.length, a + text.length])
  }
  const link = () => { const b = box.current!, { selectionStart: a, selectionEnd: z } = b, words = b.value.slice(a, z) || "text"; put(a, z, `[${words}](https://)`, [a + words.length + 11, a + words.length + 11]) }
  const addPictures = (paths: string[]) => {
    const text = paths.map((p) => `![Picture](${p})`).join("\n\n"), b = box.current
    if (!b || preview) { onChange(`${now.current.trimEnd()}${now.current.trim() ? "\n\n" : ""}${text}\n\n`); return }
    const at = b.selectionEnd, before = b.value.slice(0, at)
    put(at, at, `${!before.trim() || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n"}${text}\n\n`)
  }
  const pasting = usePastedPictures(zone, pictures && !disabled, addPictures)
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const k = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (k === "b" || k === "i")) { e.preventDefault(); wrap(k === "b" ? "**" : "*", k === "b" ? "bold" : "italic"); return }
    if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return
    const b = e.currentTarget, at = b.selectionStart
    if (at !== b.selectionEnd) return
    const a = b.value.lastIndexOf("\n", at - 1) + 1, next = nextLine(b.value.slice(a, at))
    if (next === null) return
    e.preventDefault()
    if (next) put(at, at, "\n" + next); else put(a, at, "")
  }
  const TOOLS: [string, LucideIcon, () => void][][] = [
    [["Heading", Heading2, () => lines(() => "## ", /^#{1,6} /)], ["Bold (Ctrl+B)", Bold, () => wrap("**", "bold")], ["Italic (Ctrl+I)", Italic, () => wrap("*", "italic")]],
    [["Bullet list", List, () => lines(() => "- ", /^[-*+] (?!\[[ xX]\] )/)], ["Numbered list", ListOrdered, () => lines((n) => `${n + 1}. `, /^\d+[.)] /)], ["Tick list", ListChecks, () => lines(() => "- [ ] ", /^[-*+] \[[ xX]\] /)]],
    [["Quote", Quote, () => lines(() => "> ", /^> /)], ["Code", Code, () => { const b = box.current!, { selectionStart: a, selectionEnd: z } = b, w = b.value.slice(a, z); if (w.includes("\n")) put(a, z, "```\n" + w + "\n```"); else wrap("`", "code") }], ["Link", Link2, link]],
  ]
  const tab = (on: boolean, text: string, go: () => void) => <button type="button" role="tab" aria-selected={on} onClick={go} className={cn("min-h-8 rounded-lg px-3 text-xs font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-emerald-500", on ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:text-slate-900")}>{text}</button>

  return (
    <div ref={zone} data-paste className="overflow-hidden rounded-xl border border-slate-300 bg-white transition focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-slate-200 bg-slate-50 px-2 py-1.5">
        <div role="tablist" aria-label={`${label}: write or preview`} className="mr-auto flex gap-0.5">{tab(!preview, "Write", () => setPreview(false))}{tab(preview, "Preview", () => setPreview(true))}</div>
        {!preview && TOOLS.map((group, g) => (
          <span key={g} className={cn("flex items-center", g > 0 && "border-l border-slate-200 pl-1")}>{group.map(([name, Icon, go]) => (
            <button key={name} type="button" title={name} aria-label={name} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={go} className="grid h-8 w-8 place-items-center rounded-lg text-slate-600 outline-none transition hover:bg-slate-200 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50"><Icon className="h-4 w-4" aria-hidden /></button>))}</span>))}
      </div>
      <textarea id={id ?? own} ref={box} aria-label={label} hidden={preview} rows={rows} maxLength={20000} disabled={disabled} value={value} placeholder={placeholder} onKeyDown={key} onChange={(e) => onChange(e.target.value)}
        className="block w-full resize-y bg-white px-4 py-3 text-base leading-relaxed text-slate-900 outline-none placeholder:text-slate-400 md:text-sm" />
      {preview && <div className="min-h-32 px-4 py-3">{value.trim() ? <Markdown text={value} /> : <p className="text-sm text-slate-500">Nothing to show yet.</p>}</div>}
      {pictures && !preview && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 bg-slate-50/60 px-2 py-1.5"><PictureButton onAdded={addPictures} />
        <span role="status" className="inline-flex items-center gap-1.5 text-xs text-slate-500">{pasting ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Adding the picture...</> : "or copy a screenshot and press Ctrl+V"}</span></div>}
    </div>
  )
}
